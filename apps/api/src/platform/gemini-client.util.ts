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
  provider: 'google-gemini' | 'anthropic-claude';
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
  const inputRatePerMillion = isPro ? 1.25 : 0.15;
  const outputRatePerMillion = isPro ? 10.0 : 0.6;
  const raw =
    (promptTokens / 1_000_000) * inputRatePerMillion +
    (completionTokens / 1_000_000) * outputRatePerMillion;
  return Math.round(raw * 1_000_000) / 1_000_000;
}

export async function generateGeminiContent(
  opts: GeminiGenerateOptions,
): Promise<GeminiGenerateResult> {
  const apiKey = (opts.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new GeminiClientError(
      'GEMINI_API_KEY is not configured in the API environment.',
      503,
      'MISSING_API_KEY',
      0,
    );
  }

  const model = sanitizeGeminiModel(opts.model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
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
        temperature: opts.temperature ?? 0.2,
        maxOutputTokens: opts.maxOutputTokens ?? 1024,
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
      const apiMsg =
        data?.error?.message || res.statusText || `HTTP ${res.status}`;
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
      `Gemini API unreachable: ${err?.message || String(err)}`,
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
      : (process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest').trim();
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 25_000,
  );

  try {
    const body: Record<string, unknown> = {
      model,
      max_tokens: opts.maxOutputTokens ?? 1024,
      temperature: opts.temperature ?? 0.2,
      messages: [{ role: 'user', content: opts.prompt }],
      ...(opts.systemInstruction ? { system: opts.systemInstruction } : {}),
    };

    const res = await fetch('https://api.anthropic.com/v1/messages', {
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
      const apiMsg =
        data?.error?.message || res.statusText || `HTTP ${res.status}`;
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
    const costUsd =
      Math.round(
        ((promptTokens / 1_000_000) * 3.0 +
          (completionTokens / 1_000_000) * 15.0) *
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
      `Anthropic API unreachable: ${err?.message || String(err)}`,
      502,
      'NETWORK_ERROR',
      latencyMs,
    );
  } finally {
    clearTimeout(timeout);
  }
}
