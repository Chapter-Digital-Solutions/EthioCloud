import { redactSecrets } from '../common/util/redact.util';

/** Hard cost/abuse bounds applied to every provider call, whoever the caller
 *  is (Copilot, Model Router): oversized prompts fail instead of silently
 *  billing Semay's provider key, output/temperature are clamped. */
export const MAX_PROVIDER_PROMPT_CHARS = 32_000;
export const MAX_PROVIDER_OUTPUT_TOKENS = 4096;

function assertPromptWithinCap(opts: GeminiGenerateOptions): void {
  const total = (opts.prompt?.length || 0) + (opts.systemInstruction?.length || 0);
  if (total > MAX_PROVIDER_PROMPT_CHARS) {
    throw new GeminiClientError(
      `Prompt too large (${total} chars, max ${MAX_PROVIDER_PROMPT_CHARS}).`,
      400,
      'PROMPT_TOO_LARGE',
      0,
    );
  }
}

function clampGeneration(opts: GeminiGenerateOptions) {
  return {
    temperature: Math.min(2, Math.max(0, opts.temperature ?? 0.2)),
    maxOutputTokens: Math.min(
      MAX_PROVIDER_OUTPUT_TOKENS,
      Math.max(1, Math.floor(opts.maxOutputTokens ?? 1024)),
    ),
  };
}

/** Upstream error text is shown to workspace users (e.g. Copilot fallback
 *  note): redact anything secret-shaped and cap its length. */
function safeProviderMessage(message: unknown): string {
  // redactSecrets has no Google-API-key pattern; add it here since upstream
  // auth errors can echo the (Semay-owned) key back. Also strip the exact
  // configured key values, whatever their format (Cloudflare tokens have
  // no recognisable prefix).
  let out = redactSecrets(String(message || ''))
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, '***')
    .replace(/\bgsk_[A-Za-z0-9_-]{16,}\b/g, '***');
  for (const name of [
    'GEMINI_API_KEY',
    'GOOGLE_AI_API_KEY',
    'GROQ_API_KEY',
    'OPENROUTER_API_KEY',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_API_KEY',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
  ]) {
    const value = process.env[name]?.trim();
    if (value && value.length >= 8) out = out.split(value).join('***');
  }
  return out.slice(0, 300);
}

export interface GeminiGenerateOptions {
  apiKey?: string;
  model?: string;
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  timeoutMs?: number;
}

export interface GeminiGenerateResult {
  text: string;
  model: string;
  provider:
    | 'google-gemini'
    | 'groq'
    | 'openrouter'
    | 'cloudflare-workers-ai'
    | 'anthropic-claude'
    | 'openai';
  promptTokens: number;
  completionTokens: number;
  tokensUsed: number;
  latencyMs: number;
  costUsd: number;
}

export class GeminiClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly providerStatus: string,
    public readonly latencyMs: number,
  ) {
    super(message);
    this.name = 'GeminiClientError';
  }
}

export function sanitizeGeminiModel(model?: string): string {
  const candidate = (model || '').trim();
  if (/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(candidate)) {
    return candidate;
  }
  return (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
}

export function estimateGeminiCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number {
  const lower = model.toLowerCase();
  const isPro = lower.includes('pro');
  // Flash rates match the Model Router price table in platform.service.ts;
  // both are estimates for display/logging, not the provider invoice.
  const inputRatePerMillion = isPro ? 1.25 : 0.3;
  const outputRatePerMillion = isPro ? 10.0 : 2.5;
  const raw =
    (promptTokens / 1_000_000) * inputRatePerMillion +
    (completionTokens / 1_000_000) * outputRatePerMillion;
  return Math.round(raw * 1_000_000) / 1_000_000;
}

export async function generateGeminiContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  assertPromptWithinCap(opts);
  const apiKey = (
    opts.apiKey ??
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_AI_API_KEY ??
    ''
  ).trim();
  if (!apiKey) {
    throw new GeminiClientError(
      'GEMINI_API_KEY is not configured in the API environment.',
      503,
      'MISSING_API_KEY',
      0,
    );
  }

  const model = sanitizeGeminiModel(opts.model);
  const base = (
    process.env.GEMINI_BASE_URL?.trim() ||
    'https://generativelanguage.googleapis.com'
  ).replace(/\/+$/, '');
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 25_000,
  );

  try {
    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
      generationConfig: {
        ...clampGeneration(opts),
        ...(opts.responseMimeType
          ? { responseMimeType: opts.responseMimeType }
          : {}),
      },
    };
    if (opts.systemInstruction) {
      body.systemInstruction = {
        parts: [{ text: opts.systemInstruction }],
      };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const apiMsg = safeProviderMessage(
        data?.error?.message || res.statusText || `HTTP ${res.status}`,
      );
      throw new GeminiClientError(
        `Gemini API request failed (${res.status}): ${apiMsg}`,
        res.status,
        `HTTP ${res.status}`,
        latencyMs,
      );
    }

    const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();

    if (!text) {
      throw new GeminiClientError(
        'Gemini API returned an empty response.',
        502,
        'EMPTY_RESPONSE',
        latencyMs,
      );
    }

    const promptTokens = Number(data?.usageMetadata?.promptTokenCount || 0);
    const completionTokens = Number(
      data?.usageMetadata?.candidatesTokenCount || 0,
    );
    const tokensUsed = Number(
      data?.usageMetadata?.totalTokenCount || promptTokens + completionTokens,
    );

    return {
      text,
      model,
      provider: 'google-gemini',
      promptTokens,
      completionTokens,
      tokensUsed,
      latencyMs,
      costUsd: estimateGeminiCostUsd(model, promptTokens, completionTokens),
    };
  } catch (err: any) {
    if (err instanceof GeminiClientError) throw err;
    const latencyMs = Date.now() - startedAt;
    if (err?.name === 'AbortError') {
      throw new GeminiClientError(
        'Gemini API request timed out.',
        504,
        'TIMEOUT',
        latencyMs,
      );
    }
    throw new GeminiClientError(
      `Gemini API unreachable: ${safeProviderMessage(err?.message || String(err))}`,
      502,
      'NETWORK_ERROR',
      latencyMs,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateAnthropicContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  assertPromptWithinCap(opts);
  const apiKey = (opts.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new GeminiClientError(
      'ANTHROPIC_API_KEY is not configured in the API environment.',
      503,
      'MISSING_API_KEY',
      0,
    );
  }

  const candidate = (opts.model || '').trim();
  const model =
    /^claude-[a-z0-9._-]{2,70}$/i.test(candidate)
      ? candidate
      : (process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest').trim();
  const base = (
    process.env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com'
  ).replace(/\/+$/, '');
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 25_000,
  );

  try {
    const body: Record<string, unknown> = {
      model,
      max_tokens: clampGeneration(opts).maxOutputTokens,
      temperature: clampGeneration(opts).temperature,
      messages: [{ role: 'user', content: opts.prompt }],
      ...(opts.systemInstruction ? { system: opts.systemInstruction } : {}),
    };

    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const apiMsg = safeProviderMessage(
        data?.error?.message || res.statusText || `HTTP ${res.status}`,
      );
      throw new GeminiClientError(
        `Anthropic API request failed (${res.status}): ${apiMsg}`,
        res.status,
        `HTTP ${res.status}`,
        latencyMs,
      );
    }

    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    const text = blocks
      .map((b) => (b?.type === 'text' && typeof b?.text === 'string' ? b.text : ''))
      .join('')
      .trim();

    if (!text) {
      throw new GeminiClientError(
        'Anthropic API returned an empty response.',
        502,
        'EMPTY_RESPONSE',
        latencyMs,
      );
    }

    const promptTokens = Number(data?.usage?.input_tokens || 0);
    const completionTokens = Number(data?.usage?.output_tokens || 0);
    const tokensUsed = promptTokens + completionTokens;
    // Haiku rates match the Model Router price table in platform.service.ts;
    // non-haiku (only reachable outside the Copilot cheap-model allowlist)
    // uses Sonnet-class rates. Estimates for cap/logging, not the invoice.
    const isHaiku = model.toLowerCase().includes('haiku');
    const costUsd =
      Math.round(
        ((promptTokens / 1_000_000) * (isHaiku ? 0.8 : 3.0) +
          (completionTokens / 1_000_000) * (isHaiku ? 4.0 : 15.0)) *
          1_000_000,
      ) / 1_000_000;

    return {
      text,
      model,
      provider: 'anthropic-claude',
      promptTokens,
      completionTokens,
      tokensUsed,
      latencyMs,
      costUsd,
    };
  } catch (err: any) {
    if (err instanceof GeminiClientError) throw err;
    const latencyMs = Date.now() - startedAt;
    if (err?.name === 'AbortError') {
      throw new GeminiClientError(
        'Anthropic API request timed out.',
        504,
        'TIMEOUT',
        latencyMs,
      );
    }
    throw new GeminiClientError(
      `Anthropic API unreachable: ${safeProviderMessage(err?.message || String(err))}`,
      502,
      'NETWORK_ERROR',
      latencyMs,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateOpenAIContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  assertPromptWithinCap(opts);
  const apiKey = (opts.apiKey ?? process.env.OPENAI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new GeminiClientError(
      'OPENAI_API_KEY is not configured in the API environment.',
      503,
      'MISSING_API_KEY',
      0,
    );
  }

  const candidate = (opts.model || '').trim();
  const model =
    /^gpt-[a-z0-9._-]{2,70}$/i.test(candidate)
      ? candidate
      : (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
  const base = (
    process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1'
  ).replace(/\/+$/, '');
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 25_000,
  );

  try {
    const messages: Array<{ role: string; content: string }> = [];
    if (opts.systemInstruction) {
      messages.push({ role: 'system', content: opts.systemInstruction });
    }
    messages.push({ role: 'user', content: opts.prompt });
    const body: Record<string, unknown> = {
      model,
      max_tokens: clampGeneration(opts).maxOutputTokens,
      temperature: clampGeneration(opts).temperature,
      messages,
      ...(opts.responseMimeType === 'application/json'
        ? { response_format: { type: 'json_object' } }
        : {}),
    };

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const apiMsg = safeProviderMessage(
        data?.error?.message || res.statusText || `HTTP ${res.status}`,
      );
      throw new GeminiClientError(
        `OpenAI API request failed (${res.status}): ${apiMsg}`,
        res.status,
        `HTTP ${res.status}`,
        latencyMs,
      );
    }

    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) {
      throw new GeminiClientError(
        'OpenAI API returned an empty response.',
        502,
        'EMPTY_RESPONSE',
        latencyMs,
      );
    }

    const promptTokens = Number(data?.usage?.prompt_tokens || 0);
    const completionTokens = Number(data?.usage?.completion_tokens || 0);
    const tokensUsed = Number(
      data?.usage?.total_tokens || promptTokens + completionTokens,
    );
    // Mini rates match the Model Router price table in platform.service.ts;
    // estimate for cap/logging, not the provider invoice.
    const costUsd =
      Math.round(
        ((promptTokens / 1_000_000) * 0.15 +
          (completionTokens / 1_000_000) * 0.6) *
          1_000_000,
      ) / 1_000_000;

    return {
      text,
      model: typeof data?.model === 'string' && data.model ? data.model : model,
      provider: 'openai',
      promptTokens,
      completionTokens,
      tokensUsed,
      latencyMs,
      costUsd,
    };
  } catch (err: any) {
    if (err instanceof GeminiClientError) throw err;
    const latencyMs = Date.now() - startedAt;
    if (err?.name === 'AbortError') {
      throw new GeminiClientError(
        'OpenAI API request timed out.',
        504,
        'TIMEOUT',
        latencyMs,
      );
    }
    throw new GeminiClientError(
      `OpenAI API unreachable: ${safeProviderMessage(err?.message || String(err))}`,
      502,
      'NETWORK_ERROR',
      latencyMs,
    );
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Free-tier OpenAI-compatible providers (Groq, OpenRouter, Cloudflare
 * Workers AI). Same bounds as the paid clients above: prompt cap, clamped
 * generation, secret-safe errors, timeout. Cost is estimated 0 USD — these
 * run on the operator's free-tier keys, so they do not consume the daily
 * USD cap; the caller still counts an answered request toward the hourly
 * quota. Free-tier limits are the provider's, not Semay's: when a free
 * quota is exhausted the provider errors and the chain falls through.
 */
interface OpenAiCompatibleConfig {
  label: string;
  provider: GeminiGenerateResult['provider'];
  apiKey: string;
  missingKeyMessage: string;
  model: string;
  url: string;
  extraHeaders?: Record<string, string>;
}

async function generateOpenAiCompatibleContent(
  cfg: OpenAiCompatibleConfig,
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  assertPromptWithinCap(opts);
  if (!cfg.apiKey) {
    throw new GeminiClientError(cfg.missingKeyMessage, 503, 'MISSING_API_KEY', 0);
  }
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 25_000,
  );
  const messages: Array<{ role: string; content: string }> = [];
  if (opts.systemInstruction) {
    messages.push({ role: 'system', content: opts.systemInstruction });
  }
  messages.push({ role: 'user', content: opts.prompt });

  const call = async (jsonMode: boolean) => {
    const body: Record<string, unknown> = {
      model: cfg.model,
      max_tokens: clampGeneration(opts).maxOutputTokens,
      temperature: clampGeneration(opts).temperature,
      messages,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    };
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(cfg.extraHeaders || {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data: any = await res.json().catch(() => null);
    return { res, data };
  };

  try {
    const wantJson = opts.responseMimeType === 'application/json';
    let { res, data } = await call(wantJson);
    // Some free models reject response_format; retry once without it and
    // let the caller's tolerant JSON parsing handle the plain-text reply.
    if (!res.ok && wantJson && res.status === 400) {
      ({ res, data } = await call(false));
    }
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const apiMsg = safeProviderMessage(
        data?.error?.message || data?.errors?.[0]?.message ||
          res.statusText || `HTTP ${res.status}`,
      );
      throw new GeminiClientError(
        `${cfg.label} API request failed (${res.status}): ${apiMsg}`,
        res.status,
        `HTTP ${res.status}`,
        latencyMs,
      );
    }
    const rawContent = data?.choices?.[0]?.message?.content;
    const text = (
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent
              .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
              .join('')
          : ''
    ).trim();
    if (!text) {
      throw new GeminiClientError(
        `${cfg.label} API returned an empty response.`,
        502,
        'EMPTY_RESPONSE',
        latencyMs,
      );
    }
    const promptTokens = Number(data?.usage?.prompt_tokens || 0);
    const completionTokens = Number(data?.usage?.completion_tokens || 0);
    const tokensUsed = Number(
      data?.usage?.total_tokens || promptTokens + completionTokens,
    );
    return {
      text,
      model: typeof data?.model === 'string' && data.model ? data.model : cfg.model,
      provider: cfg.provider,
      promptTokens,
      completionTokens,
      tokensUsed,
      latencyMs,
      costUsd: 0,
    };
  } catch (err: any) {
    if (err instanceof GeminiClientError) throw err;
    const latencyMs = Date.now() - startedAt;
    if (err?.name === 'AbortError') {
      throw new GeminiClientError(
        `${cfg.label} API request timed out.`,
        504,
        'TIMEOUT',
        latencyMs,
      );
    }
    throw new GeminiClientError(
      `${cfg.label} API unreachable: ${safeProviderMessage(err?.message || String(err))}`,
      502,
      'NETWORK_ERROR',
      latencyMs,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateGroqContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  const base = (
    process.env.GROQ_BASE_URL?.trim() || 'https://api.groq.com/openai/v1'
  ).replace(/\/+$/, '');
  return generateOpenAiCompatibleContent(
    {
      label: 'Groq',
      provider: 'groq',
      apiKey: (opts.apiKey ?? process.env.GROQ_API_KEY ?? '').trim(),
      missingKeyMessage:
        'GROQ_API_KEY is not configured in the API environment.',
      model: (opts.model || process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim(),
      url: `${base}/chat/completions`,
    },
    opts,
  );
}

export async function generateOpenRouterContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  const base = (
    process.env.OPENROUTER_BASE_URL?.trim() || 'https://openrouter.ai/api/v1'
  ).replace(/\/+$/, '');
  return generateOpenAiCompatibleContent(
    {
      label: 'OpenRouter',
      provider: 'openrouter',
      apiKey: (opts.apiKey ?? process.env.OPENROUTER_API_KEY ?? '').trim(),
      missingKeyMessage:
        'OPENROUTER_API_KEY is not configured in the API environment.',
      model: (
        opts.model || process.env.OPENROUTER_MODEL || 'openrouter/free'
      ).trim(),
      url: `${base}/chat/completions`,
      extraHeaders: {
        'HTTP-Referer':
          process.env.OPENROUTER_HTTP_REFERER?.trim() || 'https://semay.app',
        'X-Title': 'Semay Copilot',
      },
    },
    opts,
  );
}

/** Cloudflare account IDs are 32 hex chars; anything else is rejected
 *  before it can reach a URL (no path injection / SSRF via env). */
export const CLOUDFLARE_ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;

export async function generateCloudflareContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  if (!CLOUDFLARE_ACCOUNT_ID_PATTERN.test(accountId)) {
    throw new GeminiClientError(
      'CLOUDFLARE_ACCOUNT_ID is missing or not a valid Cloudflare account ID.',
      503,
      'INVALID_CONFIG',
      0,
    );
  }
  return generateOpenAiCompatibleContent(
    {
      label: 'Cloudflare Workers AI',
      provider: 'cloudflare-workers-ai',
      apiKey: (
        opts.apiKey ??
        process.env.CLOUDFLARE_API_TOKEN ??
        process.env.CLOUDFLARE_API_KEY ??
        ''
      ).trim(),
      missingKeyMessage:
        'CLOUDFLARE_API_TOKEN is not configured in the API environment.',
      model: (
        opts.model ||
        process.env.CLOUDFLARE_AI_MODEL ||
        '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
      ).trim(),
      url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`,
    },
    opts,
  );
}
