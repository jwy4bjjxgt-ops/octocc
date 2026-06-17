import type { OpenAIRequest, OpenAIResponse } from "./types";

const GO_API_BASE = "https://opencode.ai/zen/go/v1";
const DEFAULT_TIMEOUT_MS = 120_000;

export interface ClientOptions {
  timeoutMs?: number;
  maxRetries?: number;
}

export class GoAPIClient {
  private apiKey: string;
  private timeoutMs: number;
  private maxRetries: number;

  constructor(apiKey: string, opts: ClientOptions = {}) {
    this.apiKey = apiKey;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? 1;
  }

  async chatCompletions(body: OpenAIRequest, apiKeyOverride?: string): Promise<OpenAIResponse> {
    const key = apiKeyOverride || this.apiKey;
    const res = await this.fetchWithTimeout(
      `${GO_API_BASE}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(body),
      },
      this.timeoutMs,
      this.maxRetries
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new UpstreamError(res.status, errText);
    }

    return (await res.json()) as OpenAIResponse;
  }

  async chatCompletionsStream(
    body: OpenAIRequest,
    apiKeyOverride?: string
  ): Promise<ReadableStream<Uint8Array>> {
    const key = apiKeyOverride || this.apiKey;
    const res = await this.fetchWithTimeout(
      `${GO_API_BASE}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ ...body, stream: true }),
      },
      this.timeoutMs,
      this.maxRetries
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new UpstreamError(res.status, errText);
    }

    if (!res.body) {
      throw new Error("No response body");
    }

    return res.body;
  }

  /** Check if upstream API is reachable. Returns latency in ms, or throws. */
  async healthCheck(apiKeyOverride?: string): Promise<number> {
    const key = apiKeyOverride || this.apiKey;
    const start = Date.now();
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(`${GO_API_BASE}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: controller.signal,
      });
      if (!res.ok) throw new UpstreamError(res.status, await res.text().catch(() => "unknown"));
      return Date.now() - start;
    } finally {
      clearTimeout(t);
    }
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    retries: number
  ): Promise<Response> {
    let lastErr: Error | null = null;

    for (let i = 0; i <= retries; i++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) return res;
        // 4xx errors (except 429) should not retry
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          return res;
        }
        // 5xx or 429 — retry if retries remain
        if (i < retries) {
          const delay = Math.min(1000 * 2 ** i, 10_000);
          await sleep(delay);
        }
        return res;
      } catch (err) {
        clearTimeout(timer);
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (err instanceof DOMException && err.name === "AbortError") {
          lastErr = new Error(`Request timed out after ${timeoutMs}ms`);
        }
        if (i < retries) {
          const delay = Math.min(1000 * 2 ** i, 10_000);
          await sleep(delay);
        }
      }
    }

    throw lastErr ?? new Error("unreachable");
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class UpstreamError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "UpstreamError";
  }
}
