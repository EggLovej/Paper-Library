import { formatModelName } from "../model-names.ts";

// The models that can read a paper. Every one of them writes the same brief,
// so two analyses of one paper can be compared.

export type AnalysisProvider = "claude" | "gemini";

export type AnalysisModel = {
  id: string;
  label: string;
  provider: AnalysisProvider;
  // Whether the key for this model's provider is set.
  available: boolean;
  // The model that reads new papers.
  isDefault: boolean;
};

type Environment = Record<string, string | undefined>;

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

// The models on offer besides the ones the environment names. A model its
// provider has retired must leave this list: Google answers some retired
// names with a different, cheaper model without saying so, and rejects others.
const OFFERED_MODELS = [DEFAULT_CLAUDE_MODEL, DEFAULT_GEMINI_MODEL];

export function getProviderOfModel(modelId: string): AnalysisProvider | null {
  if (modelId.startsWith("claude-")) {
    return "claude";
  }

  if (modelId.startsWith("gemini-")) {
    return "gemini";
  }

  return null;
}

export function getClaudeModel(env: Environment = process.env) {
  return env.CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL;
}

export function getGeminiModel(env: Environment = process.env) {
  return env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
}

export function isClaudeConfigured(env: Environment = process.env) {
  return Boolean(env.ANTHROPIC_API_KEY);
}

export function getGeminiApiKey(env: Environment = process.env) {
  return (
    env.GEMINI_API_KEY ||
    env.GOOGLE_API_KEY ||
    env.GOOGLE_GENERATIVE_AI_API_KEY ||
    null
  );
}

// Claude reads new papers unless ANALYSIS_PROVIDER says gemini.
export function getDefaultAnalysisModel(env: Environment = process.env) {
  return env.ANALYSIS_PROVIDER === "gemini"
    ? getGeminiModel(env)
    : getClaudeModel(env);
}

export function listAnalysisModels(
  env: Environment = process.env,
): AnalysisModel[] {
  const defaultModel = getDefaultAnalysisModel(env);
  const available: Record<AnalysisProvider, boolean> = {
    claude: isClaudeConfigured(env),
    gemini: Boolean(getGeminiApiKey(env)),
  };
  // The models set through the environment come first; a model named there
  // that this list does not know is offered as well.
  const ids = [
    ...new Set([getClaudeModel(env), getGeminiModel(env), ...OFFERED_MODELS]),
  ];

  return ids.flatMap((id) => {
    const provider = getProviderOfModel(id);

    return provider
      ? [
          {
            id,
            label: formatModelName(id),
            provider,
            available: available[provider],
            isDefault: id === defaultModel,
          },
        ]
      : [];
  });
}

// The model to use for a request that names one, or null when it is not on
// offer.
export function findAnalysisModel(
  modelId: string,
  env: Environment = process.env,
) {
  return listAnalysisModels(env).find((model) => model.id === modelId) ?? null;
}
