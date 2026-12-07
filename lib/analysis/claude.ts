import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

import {
  ExternalRequestError,
  invalidExternalResponseError,
  runExternalOperation,
} from "../external-request.ts";
import { PermanentPaperProcessingError } from "../paper-processing-errors.ts";
import {
  READ_PROMPT_VERSION,
  READ_SYSTEM_PROMPT,
  SCORE_PROMPT_VERSION,
  SCORE_SYSTEM_PROMPT,
  buildReadInstruction,
  buildScoreInput,
  type ShortlistPaper,
} from "./prompts.ts";
import {
  BriefSchema,
  RelevanceSchema,
  normalizeBrief,
  normalizeRelevance,
  type Brief,
  type Relevance,
} from "./schema.ts";

const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

// A job has to fit into one 300 s invocation together with the PDF download
// and the steps that follow the read, so the read gets less than the plain
// request limit would allow.
const READ_TIMEOUT_MS = 200_000;
const SCORE_TIMEOUT_MS = 45_000;

// Thinking counts toward the limit, so both leave room well beyond the answer.
const READ_MAX_TOKENS = 24_000;
const SCORE_MAX_TOKENS = 6_000;

// US dollars per million tokens. Used for the cost shown next to a run; the
// invoice is what counts.
const PRICES_PER_MILLION_TOKENS: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export type AnalysisUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
};

// Everything worth recording about one model call, whatever its outcome.
export type AnalysisRun = {
  model: string;
  promptVersion: string;
  promptText: string;
  // Not known for an answer that came back through a batch.
  latencyMs: number | null;
  stopReason: string | null;
  usage: AnalysisUsage;
};

export type AnalysisResult<Output> = { run: AnalysisRun } & (
  | { status: "completed"; output: Output }
  | { status: "refused"; category: string | null; explanation: string | null }
);

type CallOptions = {
  client?: Anthropic;
  model?: string;
  timeoutMs?: number;
};

export function getClaudeModel() {
  return process.env.CLAUDE_MODEL ?? DEFAULT_CLAUDE_MODEL;
}

export function isClaudeConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export function estimateCostUsd(model: string, usage: AnalysisUsage) {
  const prices = PRICES_PER_MILLION_TOKENS[model];

  if (!prices) {
    return null;
  }

  return (
    (usage.inputTokens * prices.input +
      usage.outputTokens * prices.output +
      usage.cacheReadInputTokens * prices.cacheRead +
      usage.cacheCreationInputTokens * prices.cacheWrite) /
    1_000_000
  );
}

let sharedClient: Anthropic | null = null;

function getClient() {
  if (!isClaudeConfigured()) {
    // Retrying cannot supply a missing key.
    throw new PermanentPaperProcessingError(
      "Claude is not configured. Add ANTHROPIC_API_KEY.",
    );
  }

  // The job queue decides about further attempts, so the client makes none.
  sharedClient ??= new Anthropic({ maxRetries: 0 });

  return sharedClient;
}

function getApiErrorDetail(error: InstanceType<typeof Anthropic.APIError>) {
  const body = error.error as
    | { error?: { type?: unknown; message?: unknown } }
    | undefined;

  return {
    type: typeof body?.error?.type === "string" ? body.error.type : null,
    message:
      typeof body?.error?.message === "string"
        ? body.error.message.slice(0, 300)
        : null,
  };
}

// Turns whatever the SDK throws into an error that says whether another
// attempt can help.
function describeClaudeFailure(error: unknown) {
  if (error instanceof ExternalRequestError) {
    return error;
  }

  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ExternalRequestError({
      service: "anthropic",
      code: "UPSTREAM_TIMEOUT",
      message: "Claude request timed out.",
      retryable: true,
    });
  }

  if (
    error instanceof Anthropic.APIConnectionError ||
    error instanceof Anthropic.APIUserAbortError
  ) {
    return new ExternalRequestError({
      service: "anthropic",
      code: "UPSTREAM_NETWORK_ERROR",
      message: "Claude could not be reached.",
      retryable: true,
    });
  }

  if (error instanceof Anthropic.APIError) {
    const detail = getApiErrorDetail(error);
    const status = typeof error.status === "number" ? error.status : null;

    if (status === 401 || status === 403) {
      return new ExternalRequestError({
        service: "anthropic",
        code: "UPSTREAM_CLIENT_ERROR",
        message: `Claude rejected the API key (HTTP ${status}).`,
        retryable: false,
        status,
      });
    }

    // An error that arrives in the middle of a stream carries no status, only
    // a type.
    const retryable =
      status === null
        ? detail.type !== "invalid_request_error"
        : status === 408 || status === 409 || status === 429 || status >= 500;

    return new ExternalRequestError({
      service: "anthropic",
      code: retryable ? "UPSTREAM_SERVER_ERROR" : "UPSTREAM_CLIENT_ERROR",
      message: retryable
        ? `Claude is temporarily unavailable (${status ? `HTTP ${status}` : (detail.type ?? "stream error")}).`
        : `Claude rejected the request${status ? ` (HTTP ${status})` : ""}${detail.message ? `: ${detail.message}` : "."}`,
      retryable,
      ...(status === null ? {} : { status }),
    });
  }

  return invalidExternalResponseError(
    "anthropic",
    "Claude returned an answer that could not be used.",
  );
}

// What a call is recorded under and how its answer is read.
type CallMeta<Schema extends z.ZodType> = {
  schema: Schema;
  promptVersion: string;
  promptText: string;
};

type CallRequest<Schema extends z.ZodType> = CallMeta<Schema> & {
  system: string;
  content: Anthropic.ContentBlockParam[];
  effort: "low" | "medium" | "high";
  maxTokens: number;
};

function buildParams<Schema extends z.ZodType>(
  request: CallRequest<Schema>,
  model: string,
): Anthropic.MessageCreateParamsNonStreaming {
  // Only the schema is sent, without the helper's parser. The answer is parsed
  // in interpretMessage, after the stop reason has been checked: a refusal
  // does not follow the schema, and must not look like a broken answer.
  const { type, schema } = zodOutputFormat(request.schema);

  return {
    model,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: [{ role: "user", content: request.content }],
    output_config: { effort: request.effort, format: { type, schema } },
  };
}

function interpretMessage<Schema extends z.ZodType>(
  meta: CallMeta<Schema>,
  message: Anthropic.Message,
  latencyMs: number | null,
): AnalysisResult<z.infer<Schema>> {
  const run: AnalysisRun = {
    model: message.model,
    promptVersion: meta.promptVersion,
    promptText: meta.promptText,
    latencyMs,
    stopReason: message.stop_reason,
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
      cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
    },
  };

  if (message.stop_reason === "refusal") {
    return {
      status: "refused",
      category: message.stop_details?.category ?? null,
      explanation: message.stop_details?.explanation ?? null,
      run,
    };
  }

  if (message.stop_reason === "model_context_window_exceeded") {
    throw new PermanentPaperProcessingError(
      "The paper is too long for the model to read in one piece.",
    );
  }

  if (message.stop_reason === "max_tokens") {
    throw invalidExternalResponseError(
      "anthropic",
      "Claude ran out of room before it finished the answer.",
    );
  }

  const text = message.content.find((block) => block.type === "text")?.text;

  if (!text) {
    throw invalidExternalResponseError(
      "anthropic",
      "Claude returned an empty answer.",
    );
  }

  let output: z.infer<Schema>;

  try {
    output = zodOutputFormat(meta.schema).parse(text);
  } catch {
    throw invalidExternalResponseError(
      "anthropic",
      "Claude returned an answer in an unexpected shape.",
    );
  }

  return { status: "completed", output, run };
}

async function runStructuredCall<Schema extends z.ZodType>(
  request: CallRequest<Schema>,
  timeoutMs: number,
  options: CallOptions,
): Promise<AnalysisResult<z.infer<Schema>>> {
  const client = options.client ?? getClient();
  const params = buildParams(request, options.model ?? getClaudeModel());
  const startedAt = Date.now();

  const message = await runExternalOperation(
    "anthropic",
    { timeoutMs: options.timeoutMs ?? timeoutMs },
    async (signal) => {
      try {
        // Streamed so that a long read does not sit on a silent connection.
        return await client.messages.stream(params, { signal }).finalMessage();
      } catch (error) {
        throw describeClaudeFailure(error);
      }
    },
  );

  return interpretMessage(request, message, Date.now() - startedAt);
}

type ReadPaperDetails = {
  arxivId: string;
  title?: string | null;
  authors?: readonly string[] | null;
  knownTags?: readonly string[];
};

type ReadPaperInput = ReadPaperDetails & { pdf: Uint8Array };

function describeRead(input: ReadPaperDetails) {
  const instruction = buildReadInstruction(input);

  return {
    instruction,
    meta: {
      schema: BriefSchema,
      promptVersion: READ_PROMPT_VERSION,
      promptText: `${READ_SYSTEM_PROMPT}\n\n---\n\n${instruction}`,
    },
  };
}

function buildReadRequest(input: ReadPaperInput): CallRequest<typeof BriefSchema> {
  const { instruction, meta } = describeRead(input);

  return {
    ...meta,
    system: READ_SYSTEM_PROMPT,
    content: [
      {
        type: "document",
        source: {
          type: "base64",
          media_type: "application/pdf",
          data: Buffer.from(input.pdf).toString("base64"),
        },
      },
      { type: "text", text: instruction },
    ],
    effort: "high",
    maxTokens: READ_MAX_TOKENS,
  };
}

function tidyBrief(result: AnalysisResult<Brief>): AnalysisResult<Brief> {
  return result.status === "completed"
    ? { ...result, output: normalizeBrief(result.output) }
    : result;
}

// First call: the PDF in, a neutral brief out. It knows nothing about the
// reader, so the result can be shown publicly.
export async function readPaperWithClaude(
  input: ReadPaperInput,
  options: CallOptions = {},
): Promise<AnalysisResult<Brief>> {
  return tidyBrief(
    await runStructuredCall(buildReadRequest(input), READ_TIMEOUT_MS, options),
  );
}

// The same read for many papers at once through the Batches API: the request
// to put into a batch, and what to make of the message that comes back.
export function buildReadBatchParams(
  input: ReadPaperInput,
  model = getClaudeModel(),
) {
  return buildParams(buildReadRequest(input), model);
}

export function readResultFromBatchMessage(
  input: ReadPaperDetails,
  message: Anthropic.Message,
): AnalysisResult<Brief> {
  return tidyBrief(interpretMessage(describeRead(input).meta, message, null));
}

type ScorePaperInput = {
  profile: string;
  paper: {
    arxivId: string;
    title: string | null;
    authors: readonly string[];
    brief: Brief;
  };
  shortlist: readonly ShortlistPaper[];
};

// Second call: the reader's profile and the brief in, private relevance out.
// Cheap, and repeatable whenever the profile changes.
export async function scorePaperWithClaude(
  input: ScorePaperInput,
  options: CallOptions = {},
): Promise<AnalysisResult<Relevance>> {
  const result = await runStructuredCall(
    {
      schema: RelevanceSchema,
      system: SCORE_SYSTEM_PROMPT,
      content: [{ type: "text", text: buildScoreInput(input) }],
      effort: "low",
      maxTokens: SCORE_MAX_TOKENS,
      promptVersion: SCORE_PROMPT_VERSION,
      // The input holds the profile, which is stored once and not per run.
      promptText: SCORE_SYSTEM_PROMPT,
    },
    SCORE_TIMEOUT_MS,
    options,
  );

  return result.status === "completed"
    ? {
        ...result,
        output: normalizeRelevance(
          result.output,
          input.shortlist.map((paper) => paper.arxivId),
        ),
      }
    : result;
}
