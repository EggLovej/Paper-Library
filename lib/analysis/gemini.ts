import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

import {
  invalidExternalResponseError,
  runExternalOperation,
} from "../external-request.ts";
import { PermanentPaperProcessingError } from "../paper-processing-errors.ts";
import type { AnalysisResult, AnalysisRun } from "./claude.ts";
import { getGeminiApiKey, getGeminiModel } from "./models.ts";
import {
  READ_PROMPT_VERSION,
  READ_SYSTEM_PROMPT,
  buildReadInstruction,
} from "./prompts.ts";
import {
  BriefSchema,
  normalizeBrief,
  type Brief,
  type WrittenBrief,
} from "./schema.ts";

// As long as Claude's read gets, which is the most that still fits into one
// 300 s invocation with the PDF download and the steps after the read. Gemini
// 3.8 Flash was measured at 110 to 165 s for a paper.
const GEMINI_TIMEOUT_MS = 200_000;

// Finish reasons that mean the model would not write about this paper. Asking
// again gets the same answer.
const DECLINED_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
]);

type GeminiClient = Pick<GoogleGenAI, "models">;

type CallOptions = {
  client?: GeminiClient;
  model?: string;
  timeoutMs?: number;
};

type ReadPaperInput = {
  pdf: Uint8Array;
  arxivId: string;
  title?: string | null;
  authors?: readonly string[] | null;
  knownTags?: readonly string[];
};

function getClient(): GeminiClient {
  const apiKey = getGeminiApiKey();

  if (!apiKey) {
    // Retrying cannot supply a missing key.
    throw new PermanentPaperProcessingError(
      "Gemini is not configured. Add GEMINI_API_KEY.",
    );
  }

  return new GoogleGenAI({ apiKey });
}

// The brief's schema as plain JSON Schema, without the marker of the schema
// dialect, which the API has no use for.
function getBriefJsonSchema() {
  const schema: Record<string, unknown> = { ...z.toJSONSchema(BriefSchema) };

  delete schema.$schema;

  return schema;
}

function parseBrief(text: string | undefined): WrittenBrief {
  if (!text) {
    throw invalidExternalResponseError(
      "gemini",
      "Gemini returned an empty answer.",
    );
  }

  let value: unknown;

  try {
    value = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/```$/, ""),
    );
  } catch {
    throw invalidExternalResponseError(
      "gemini",
      "Gemini returned an answer that is not JSON.",
    );
  }

  const parsed = BriefSchema.safeParse(value);

  if (!parsed.success) {
    throw invalidExternalResponseError(
      "gemini",
      "Gemini returned an answer in an unexpected shape.",
    );
  }

  return parsed.data;
}

// The same read as Claude's, by a Gemini model: the PDF in, a neutral brief
// out, from the same instructions and into the same format.
export async function readPaperWithGemini(
  input: ReadPaperInput,
  options: CallOptions = {},
): Promise<AnalysisResult<Brief>> {
  const client = options.client ?? getClient();
  const model = options.model ?? getGeminiModel();
  const instruction = buildReadInstruction(input);
  const startedAt = Date.now();

  const response = await runExternalOperation(
    "gemini",
    { timeoutMs: options.timeoutMs ?? GEMINI_TIMEOUT_MS },
    (signal) =>
      client.models.generateContent({
        model,
        contents: [
          {
            inlineData: {
              data: Buffer.from(input.pdf).toString("base64"),
              mimeType: "application/pdf",
            },
          },
          { text: instruction },
        ],
        config: {
          abortSignal: signal,
          systemInstruction: READ_SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseJsonSchema: getBriefJsonSchema(),
        },
      }),
  );

  const candidate = response.candidates?.[0];
  const finishReason = candidate?.finishReason ?? null;
  const blockReason = response.promptFeedback?.blockReason ?? null;
  const usage = response.usageMetadata;
  const run: AnalysisRun = {
    model: response.modelVersion ?? model,
    promptVersion: READ_PROMPT_VERSION,
    promptText: `${READ_SYSTEM_PROMPT}\n\n---\n\n${instruction}`,
    latencyMs: Date.now() - startedAt,
    stopReason: blockReason ?? finishReason,
    usage: {
      inputTokens: usage?.promptTokenCount ?? 0,
      // Thinking is billed as output.
      outputTokens:
        (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
      cacheReadInputTokens: usage?.cachedContentTokenCount ?? 0,
      cacheCreationInputTokens: 0,
    },
  };

  if (blockReason) {
    return {
      status: "refused",
      category: blockReason,
      explanation: response.promptFeedback?.blockReasonMessage ?? null,
      run,
    };
  }

  if (finishReason && DECLINED_FINISH_REASONS.has(finishReason)) {
    return { status: "refused", category: finishReason, explanation: null, run };
  }

  if (finishReason === "MAX_TOKENS") {
    throw invalidExternalResponseError(
      "gemini",
      "Gemini ran out of room before it finished the answer.",
    );
  }

  return {
    status: "completed",
    output: normalizeBrief(parseBrief(response.text)),
    run,
  };
}
