import {
  CLOUDFLARE_ACCOUNT_ID_PATTERN,
  GeminiClientError,
  generateAnthropicContent,
  generateCloudflareContent,
  generateGeminiContent,
  generateGroqContent,
  generateOpenAIContent,
  generateOpenRouterContent,
  type GeminiGenerateOptions,
  type GeminiGenerateResult,
} from './gemini-client.util';

/**
 * Copilot AI provider chain: free tiers first (Gemini, Groq, OpenRouter,
 * Cloudflare Workers AI), then paid Anthropic Claude and OpenAI
 * (Tsedenia's chosen order, 2026-12-31). Shared by Copilot chat and
 * Deploy Doctor diagnose so both degrade the same way.
 *
 * Bounds that hold across the whole chain (enforced by the caller in
 * platform.service.ts before this is invoked, and here):
 * - only providers with an operator key configured are tried;
 * - only cheap/free-tier models may run on the Copilot path (Gemini flash,
 *   Groq free models, OpenRouter :free models only, Cloudflare @cf/ models,
 *   Claude haiku, OpenAI mini/nano) — an operator env var cannot select a
 *   flagship or paid model here, even though the Model Router allows its
 *   configured model;
 * - prompt/output caps and secret-safe error text come from the provider
 *   clients in gemini-client.util.ts;
 * - a provider error, timeout, or empty response moves to the next
 *   provider; if every usable provider fails, CopilotChainError is thrown
 *   and the caller falls back to its honest heuristic/data answer.
 */

export type CopilotAiProviderId =
  | 'google-gemini'
  | 'groq'
  | 'openrouter'
  | 'cloudflare-workers-ai'
  | 'anthropic-claude'
  | 'openai';

export interface CopilotProviderAttempt {
  provider: CopilotAiProviderId;
  model: string;
  /** SKIPPED_NO_KEY | MODEL_NOT_ALLOWED | provider status (HTTP 500, TIMEOUT, EMPTY_RESPONSE, ...) */
  status: string;
  /** Secret-safe, length-capped reason. Never contains a provider key. */
  error: string;
  latencyMs: number;
}

export interface CopilotChainResult extends GeminiGenerateResult {
  /** True when a provider other than the first usable one answered. */
  fallbackUsed: boolean;
  /** Providers considered before the one that answered, in order. */
  attempts: CopilotProviderAttempt[];
}

export class CopilotChainError extends Error {
  constructor(
    message: string,
    public readonly attempts: CopilotProviderAttempt[],
  ) {
    super(message);
    this.name = 'CopilotChainError';
  }
}

interface CopilotProviderConfig {
  id: CopilotAiProviderId;
  label: string;
  keyEnv: string[];
  modelEnv: string;
  defaultModel: string;
  cheapModel: RegExp;
  generate: (opts: GeminiGenerateOptions) => Promise<GeminiGenerateResult>;
  /** Extra required config beyond a key (e.g. Cloudflare account ID).
   *  Returns a secret-safe error string when present-but-invalid, or
   *  'missing' when absent (provider counts as not configured). */
  extraConfigError?: () => string | 'missing' | null;
  notConfiguredError?: string;
}

const PROVIDERS: Record<CopilotAiProviderId, CopilotProviderConfig> = {
  'google-gemini': {
    id: 'google-gemini',
    label: 'Google Gemini',
    keyEnv: ['GEMINI_API_KEY', 'GOOGLE_AI_API_KEY'],
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.5-flash',
    cheapModel: /^gemini-[a-z0-9._-]*flash[a-z0-9._-]*$/i,
    generate: generateGeminiContent,
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    keyEnv: ['GROQ_API_KEY'],
    modelEnv: 'GROQ_MODEL',
    defaultModel: 'openai/gpt-oss-20b',
    // Groq free-plan models only; anything else is skipped, never billed.
    cheapModel:
      /^(openai\/gpt-oss-(20b|120b)|llama-3\.1-8b-instant|llama-3\.3-70b-versatile|qwen\/qwen3-32b|meta-llama\/llama-4-scout[a-z0-9._-]*)$/i,
    generate: generateGroqContent,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    keyEnv: ['OPENROUTER_API_KEY'],
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'openrouter/free',
    // :free models (or the free router) only — Copilot can never spend
    // OpenRouter credits on a paid model.
    cheapModel: /^(openrouter\/free|[a-z0-9][a-z0-9._/-]*:free)$/i,
    generate: generateOpenRouterContent,
  },
  'cloudflare-workers-ai': {
    id: 'cloudflare-workers-ai',
    label: 'Cloudflare Workers AI',
    keyEnv: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY'],
    modelEnv: 'CLOUDFLARE_AI_MODEL',
    defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    cheapModel: /^@cf\/[a-z0-9][a-z0-9._/-]*$/i,
    generate: generateCloudflareContent,
    extraConfigError: () => {
      const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
      if (!accountId) return 'missing';
      return CLOUDFLARE_ACCOUNT_ID_PATTERN.test(accountId)
        ? null
        : 'CLOUDFLARE_ACCOUNT_ID is not a valid Cloudflare account ID, so this provider was skipped.';
    },
    notConfiguredError:
      'Cloudflare Workers AI needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on this Semay instance.',
  },
  'anthropic-claude': {
    id: 'anthropic-claude',
    label: 'Anthropic Claude',
    keyEnv: ['ANTHROPIC_API_KEY'],
    modelEnv: 'ANTHROPIC_MODEL',
    defaultModel: 'claude-3-5-haiku-latest',
    cheapModel: /^claude-[a-z0-9._-]*haiku[a-z0-9._-]*$/i,
    generate: generateAnthropicContent,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    keyEnv: ['OPENAI_API_KEY'],
    modelEnv: 'OPENAI_MODEL',
    defaultModel: 'gpt-4o-mini',
    cheapModel: /^gpt-(4o-mini|4\.1-mini|4\.1-nano|5-mini|5-nano)[a-z0-9._-]*$/i,
    generate: generateOpenAIContent,
  },
};

export const COPILOT_PROVIDER_LABELS: Record<CopilotAiProviderId, string> =
  Object.fromEntries(
    Object.values(PROVIDERS).map((p) => [p.id, p.label]),
  ) as Record<CopilotAiProviderId, string>;

const ALIASES: Record<string, CopilotAiProviderId> = {
  gemini: 'google-gemini',
  google: 'google-gemini',
  'google-gemini': 'google-gemini',
  groq: 'groq',
  openrouter: 'openrouter',
  'open-router': 'openrouter',
  cloudflare: 'cloudflare-workers-ai',
  'cloudflare-workers-ai': 'cloudflare-workers-ai',
  'workers-ai': 'cloudflare-workers-ai',
  cf: 'cloudflare-workers-ai',
  claude: 'anthropic-claude',
  anthropic: 'anthropic-claude',
  'anthropic-claude': 'anthropic-claude',
  openai: 'openai',
  gpt: 'openai',
};

export const DEFAULT_COPILOT_PROVIDER_ORDER: CopilotAiProviderId[] = [
  'google-gemini',
  'groq',
  'openrouter',
  'cloudflare-workers-ai',
  'anthropic-claude',
  'openai',
];

/**
 * Order from COPILOT_AI_PROVIDERS (e.g. "gemini,groq,openrouter,cloudflare,claude,openai"). Unknown
 * tokens are dropped and duplicates removed. If the operator set the
 * variable but nothing in it is a known provider, the chain is empty
 * (fail closed: no AI call) rather than silently using providers the
 * operator did not name.
 */
export function parseCopilotProviderOrder(
  raw: string | undefined = process.env.COPILOT_AI_PROVIDERS,
): CopilotAiProviderId[] {
  if (raw === undefined || raw.trim() === '') {
    return [...DEFAULT_COPILOT_PROVIDER_ORDER];
  }
  const order: CopilotAiProviderId[] = [];
  for (const token of raw.split(/[,\s]+/)) {
    const id = ALIASES[token.trim().toLowerCase()];
    if (id && !order.includes(id)) order.push(id);
  }
  return order;
}

export interface CopilotProviderState {
  id: CopilotAiProviderId;
  label: string;
  configured: boolean;
  model: string;
  modelAllowed: boolean;
  usable: boolean;
  /** Present-but-invalid extra config (e.g. bad Cloudflare account ID). */
  configError: string | null;
  notConfiguredError?: string;
}

/** Providers in chain order with key/model state. Never exposes key values. */
export function copilotProviderState(
  order: CopilotAiProviderId[] = parseCopilotProviderOrder(),
): CopilotProviderState[] {
  return order.map((id) => {
    const cfg = PROVIDERS[id];
    const hasKey = cfg.keyEnv.some((k) => Boolean(process.env[k]?.trim()));
    const extra = cfg.extraConfigError ? cfg.extraConfigError() : null;
    const configured = hasKey && extra !== 'missing';
    const configError = extra && extra !== 'missing' ? extra : null;
    const model = process.env[cfg.modelEnv]?.trim() || cfg.defaultModel;
    const modelAllowed = cfg.cheapModel.test(model);
    return {
      id,
      label: cfg.label,
      configured,
      model,
      modelAllowed,
      usable: configured && modelAllowed && !configError,
      configError,
      notConfiguredError: cfg.notConfiguredError,
    };
  });
}

/**
 * Try each usable provider in order. Resolves with the first real answer;
 * throws CopilotChainError (with every attempt) when none answers, so the
 * caller can fall back honestly instead of faking AI.
 */
export async function generateCopilotContent(
  opts: GeminiGenerateOptions,
): Promise<CopilotChainResult> {
  const state = copilotProviderState();
  const firstUsable = state.find((p) => p.usable)?.id;
  const attempts: CopilotProviderAttempt[] = [];

  for (const provider of state) {
    if (!provider.configured) {
      attempts.push({
        provider: provider.id,
        model: provider.model,
        status: 'SKIPPED_NO_KEY',
        error:
          provider.notConfiguredError ||
          `${provider.label} has no API key configured on this Semay instance.`,
        latencyMs: 0,
      });
      continue;
    }
    if (provider.configError) {
      attempts.push({
        provider: provider.id,
        model: provider.model,
        status: 'INVALID_CONFIG',
        error: provider.configError,
        latencyMs: 0,
      });
      continue;
    }
    if (!provider.modelAllowed) {
      attempts.push({
        provider: provider.id,
        model: provider.model,
        status: 'MODEL_NOT_ALLOWED',
        error:
          `Model '${provider.model}' is not a cheap-tier/free model; Copilot ` +
          'only runs flash, Groq free, OpenRouter :free, Cloudflare @cf/, ' +
          'haiku, or mini/nano models, so this provider was skipped.',
        latencyMs: 0,
      });
      continue;
    }
    try {
      const result = await PROVIDERS[provider.id].generate({
        ...opts,
        model: provider.model,
      });
      return {
        ...result,
        fallbackUsed: provider.id !== firstUsable,
        attempts,
      };
    } catch (err: any) {
      // A deterministic caller error (oversized prompt) would fail on every
      // provider identically; surface it instead of burning the chain.
      if (
        err instanceof GeminiClientError &&
        err.providerStatus === 'PROMPT_TOO_LARGE'
      ) {
        throw err;
      }
      attempts.push({
        provider: provider.id,
        model: provider.model,
        status:
          err instanceof GeminiClientError ? err.providerStatus : 'ERROR',
        error:
          err instanceof GeminiClientError
            ? err.message
            : 'AI provider unavailable.',
        latencyMs: err instanceof GeminiClientError ? err.latencyMs : 0,
      });
    }
  }

  const tried = attempts.filter((a) => a.status !== 'SKIPPED_NO_KEY');
  throw new CopilotChainError(
    tried.length === 0
      ? 'No AI provider is configured on this Semay instance.'
      : `All configured AI providers failed (${tried
          .map((a) => `${a.provider}: ${a.status}`)
          .join('; ')}).`,
    attempts,
  );
}
