import { anthropicToOpenAI, openAIToAnthropic } from "./translate";
import { GoAPIClient, UpstreamError } from "./client";
import { createAnthropicSSEStream } from "./stream";
import type { AnthropicRequest, AnthropicError } from "./types";

function parseArgs(): { port: number; apiKey: string } {
  const args = Bun.argv.slice(2);
  let port = 9090;
  let apiKey = process.env.OPENCODE_GO_API_KEY ?? "";

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1]) {
      port = parseInt(args[i + 1], 10);
      i++;
    } else if (args[i] === "--api-key" && args[i + 1]) {
      apiKey = args[i + 1];
      i++;
    }
  }

  return { port, apiKey };
}

function log(method: string, model: string, status: number, duration: number) {
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      method,
      model,
      status,
      duration_ms: Math.round(duration),
    })
  );
}

function errorResponse(type: string, message: string, status: number): Response {
  const body: AnthropicError = {
    type: "error",
    error: { type, message },
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const { port, apiKey } = parseArgs();

if (!apiKey) {
  console.error("Error: OPENCODE_GO_API_KEY environment variable or --api-key argument is required");
  process.exit(1);
}

const client = new GoAPIClient(apiKey);

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const start = Date.now();

    if (req.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, x-api-key, anthropic-version",
        },
      });
    }

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Content-Type": "application/json",
    };

    try {
      if (req.method === "GET" && url.pathname === "/health") {
        return new Response(JSON.stringify({ status: "ok" }), { headers: corsHeaders });
      }

      if (req.method === "GET" && url.pathname === "/v1/models") {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "deepseek-v4-pro",
                display_name: "DeepSeek V4 Pro (via OpenCode Go)",
                created_at: "2025-01-01T00:00:00Z",
              },
            ],
          }),
          { headers: corsHeaders }
        );
      }

      if (req.method === "POST" && url.pathname === "/v1/messages") {
        const body: AnthropicRequest = await req.json();

        if (!body.messages || !Array.isArray(body.messages)) {
          return errorResponse("invalid_request_error", "messages is required", 400);
        }

        const openaiReq = anthropicToOpenAI(body);
        const isStreaming = body.stream === true;

        if (isStreaming) {
          const upstreamStream = await client.chatCompletionsStream(openaiReq);
          const anthropicStream = createAnthropicSSEStream(upstreamStream);

          return new Response(anthropicStream as unknown as ReadableStream<Uint8Array>, {
            headers: {
              ...corsHeaders,
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
            },
          });
        }

        const oaiResp = await client.chatCompletions(openaiReq);
        const anthropicResp = openAIToAnthropic(oaiResp);
        log("POST", body.model, 200, Date.now() - start);

        return new Response(JSON.stringify(anthropicResp), { headers: corsHeaders });
      }

      return new Response("Not Found", { status: 404 });
    } catch (err) {
      const duration = Date.now() - start;

      if (err instanceof UpstreamError) {
        log("POST", "-", err.status, duration);
        return errorResponse("api_error", err.message, err.status);
      }

      if (err instanceof SyntaxError) {
        return errorResponse("invalid_request_error", "Invalid JSON body", 400);
      }

      log("POST", "-", 500, duration);
      return errorResponse("api_error", err instanceof Error ? err.message : "Internal error", 500);
    }
  },
});

console.error(`ocToCcGo server running on http://localhost:${port}`);
