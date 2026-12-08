import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

import {
  ExternalRequestError,
  invalidExternalResponseError,
  runExternalOperation,
} from "../external-request.ts";
import { PermanentPaperProcessingError } from "../paper-processing-errors.ts";
import { getClaudeModel, isClaudeConfigured } from "./models.ts";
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
  type WrittenBrief,
  type Relevance,
} from "./schema.ts";

// A job has to fit into one 300 s invocation together with the PDF download
// and the steps that follow the read, so the read gets less than the plain
// request limit would allow.
const READ_TIMEOUT_MS = 200_000;
const SCORE_TIMEOUT_MS = 45_000;

// Thinking counts toward the limit, so both leave room well beyond the answer.
const READ_MAX_TOKENS = 24_000;
const SCORE_MAX_TOKENS = 6_000;

// Claude takes a PDF inside a request only up to 32 MB once it is encoded,
// which is 24 MB of PDF. A PDF near that size or above it is uploaded first,
// and the request points to the upload.
const INLINE_PDF_MAX_BYTES = 20 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 40_000;
const DELETE_TIMEOUT_MS = 10_000;
// An upload is deleted after its read. Should that fail, it expires after this
// long, which is the shortest time Claude allows.
const UPLOAD_LIFETIME_SECONDS = 3_600;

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

// The paper itself: its PDF, or a PDF that was uploaded to Claude before.
type PaperDocument = { pdf: Uint8Array } | { fileId: string };

type ReadPaperInput = ReadPaperDetails & PaperDocument;

type UploadOptions = {
  client?: Anthropic;
  // How long the upload lasts if nothing deletes it.
  lifetimeSeconds?: number;
};

export function needsUpload(pdf: Uint8Array) {
  return pdf.byteLength > INLINE_PDF_MAX_BYTES;
}

// Puts a PDF into Claude's file storage and returns the id to read it by.
export async function uploadPaperPdf(
  pdf: Uint8Array,
  arxivId: string,
  options: UploadOptions = {},
) {
  const client = options.client ?? getClient();

  const uploaded = await runExternalOperation(
    "anthropic",
    { timeoutMs: UPLOAD_TIMEOUT_MS },
    async (signal) => {
      try {
        return await client.files.upload(
          {
            file: await toFile(pdf, `${arxivId}.pdf`, {
              type: "application/pdf",
            }),
            expires_in_seconds:
              options.lifetimeSeconds ?? UPLOAD_LIFETIME_SECONDS,
          },
          { signal },
        );
      } catch (error) {
        throw describeClaudeFailure(error);
      }
    },
  );

  return uploaded.id;
}

// Says whether the upload is gone. It never fails: an upload that could not be
// deleted expires on its own.
export async function deleteUploadedPdf(
  fileId: string,
  options: Pick<UploadOptions, "client"> = {},
) {
  try {
    const client = options.client ?? getClient();

    await runExternalOperation(
      "anthropic",
      { timeoutMs: DELETE_TIMEOUT_MS },
      (signal) => client.files.delete(fileId, undefined, { signal }),
    );

    return true;
  } catch {
    return false;
  }
}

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
        source:
          "fileId" in input
            ? { type: "file", file_id: input.fileId }
            : {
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

function tidyBrief(
  result: AnalysisResult<WrittenBrief>,
): AnalysisResult<WrittenBrief> {
  return result.status === "completed"
    ? { ...result, output: normalizeBrief(result.output) }
    : result;
}

// First call: the PDF in, a neutral brief out. It knows nothing about the
// reader, so the result can be shown publicly.
export async function readPaperWithClaude(
  input: ReadPaperDetails & { pdf: Uint8Array },
  options: CallOptions = {},
): Promise<AnalysisResult<Brief>> {
  if (!needsUpload(input.pdf)) {
    return tidyBrief(
      await runStructuredCall(buildReadRequest(input), READ_TIMEOUT_MS, options),
    );
  }

  const { pdf, ...details } = input;
  const startedAt = Date.now();
  const fileId = await uploadPaperPdf(pdf, input.arxivId, {
    client: options.client,
  });

  try {
    return tidyBrief(
      await runStructuredCall(
        buildReadRequest({ ...details, fileId }),
        // The upload comes out of the read's time, so that the job still fits
        // into one invocation.
        READ_TIMEOUT_MS - (Date.now() - startedAt),
        options,
      ),
    );
  } finally {
    await deleteUploadedPdf(fileId, { client: options.client });
  }
}

// The same read for many papers at once through the Batches API: the request
// to put into a batch, and what to make of the message that comes back. A PDF
// that needs an upload has to be uploaded by the caller, and deleted once the
// batch has ended.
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
