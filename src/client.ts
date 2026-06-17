import type { OpenAIRequest, OpenAIResponse } from "./types";

const GO_API_BASE = "https://opencode.ai/zen/go/v1";

export class GoAPIClient {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async chatCompletions(body: OpenAIRequest): Promise<OpenAIResponse> {
    const res = await this.fetchWithRetry(
      `${GO_API_BASE}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
      },
      1
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new UpstreamError(res.status, errText);
    }

    return (await res.json()) as OpenAIResponse;
  }

  async chatCompletionsStream(
    body: OpenAIRequest
  ): Promise<ReadableStream<Uint8Array>> {
    const res = await fetch(`${GO_API_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ ...body, stream: true }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new UpstreamError(res.status, errText);
    }

    if (!res.body) {
      throw new Error("No response body");
    }

    return res.body;
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    retries: number
  ): Promise<Response> {
    for (let i = 0; i <= retries; i++) {
      const res = await fetch(url, init);
      if (res.ok || res.status < 500 || i === retries) return res;
    }
    throw new Error("unreachable");
  }
}

export class UpstreamError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "UpstreamError";
  }
}
