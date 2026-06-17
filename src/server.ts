import { anthropicToOpenAI, openAIToAnthropic } from "./translate";
import { GoAPIClient, UpstreamError } from "./client";
import { createAnthropicSSEStream } from "./stream";
import type { AnthropicRequest, AnthropicError } from "./types";

const MODEL_MAP: Record<string, string> = {
  "claude-sonnet-4-20250514": "deepseek-v4-pro",
  "claude-sonnet-4-5-20250929": "deepseek-v4-pro",
  "claude-sonnet-4-0": "deepseek-v4-pro",
  "claude-sonnet-4-5": "deepseek-v4-pro",
  "claude-sonnet-4-6": "deepseek-v4-pro",
  "claude-haiku-4-5": "deepseek-v4-pro",
  "claude-haiku-4-5-20251001": "deepseek-v4-pro",
  "claude-opus-4-20250514": "deepseek-v4-pro",
  "claude-opus-4-0": "deepseek-v4-pro",
  "claude-opus-4-1": "deepseek-v4-pro",
  "claude-opus-4-1-20250805": "deepseek-v4-pro",
  "claude-opus-4-5": "deepseek-v4-pro",
  "claude-opus-4-5-20251101": "deepseek-v4-pro",
  "claude-opus-4-6": "deepseek-v4-pro",
  "claude-opus-4-7": "deepseek-v4-pro",
  "claude-opus-4-8": "deepseek-v4-pro",
  "claude-3-haiku-20240307": "deepseek-v4-pro",
  "claude-fable-5": "deepseek-v4-pro",
  "deepseek-v4-pro": "deepseek-v4-pro",
  "deepseek-v4-flash": "deepseek-v4-flash",
};

const ALLOWED_MODELS = Object.keys(MODEL_MAP);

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
      ts: new Date().toISOString(),
      method,
      model,
      status,
      duration_ms: Math.round(duration),
    })
  );
}

function dbg(label: string, data: unknown) {
  const line = typeof data === "string" ? data : JSON.stringify(data).slice(0, 500);
  console.error(`[DBG] ${label}: ${line}`);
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

    dbg("REQ", `${req.method} ${url.pathname}${url.search}`);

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

      if (req.method === "GET" && url.pathname === "/api/config/health") {
        return new Response(JSON.stringify({ status: "ok" }), { headers: corsHeaders });
      }

      if (req.method === "HEAD" && (url.pathname === "/" || url.pathname === "/health")) {
        return new Response(null, { status: 200, headers: corsHeaders });
      }

      if (req.method === "GET" && url.pathname === "/") {
        return new Response(JSON.stringify({ status: "ok" }), { headers: corsHeaders });
      }

      if (req.method === "GET" && url.pathname === "/v1/models") {
        return new Response(
          JSON.stringify({
            data: ALLOWED_MODELS.map((id) => ({
              id,
              display_name: id,
              created_at: "2025-01-01T00:00:00Z",
            })),
          }),
          { headers: corsHeaders }
        );
      }

      if (req.method === "GET" && url.pathname.startsWith("/v1/models/")) {
        const modelId = url.pathname.split("/v1/models/")[1];
        if (MODEL_MAP[modelId]) {
          return new Response(
            JSON.stringify({ id: modelId, display_name: modelId, created_at: "2025-01-01T00:00:00Z" }),
            { headers: corsHeaders }
          );
        }
        return new Response(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "Model not found" } }), { status: 404, headers: corsHeaders });
      }

      if (req.method === "POST" && url.pathname === "/v1/messages/count_tokens") {
        try {
          const body = await req.json();
          const inputText = JSON.stringify(body.messages || []);
          const tokenEstimate = Math.ceil(inputText.length / 4);
          return new Response(JSON.stringify({ input_tokens: tokenEstimate }), { headers: corsHeaders });
        } catch {
          return errorResponse("invalid_request_error", "Invalid body", 400);
        }
      }

      if (req.method === "POST" && url.pathname === "/v1/messages") {
        const body: AnthropicRequest = await req.json();

        dbg("MSG_REQ", { model: body.model, stream: body.stream, max_tokens: body.max_tokens, msgCount: body.messages?.length });

        if (!body.messages || !Array.isArray(body.messages)) {
          return errorResponse("invalid_request_error", "messages is required", 400);
        }

        const backendModel = MODEL_MAP[body.model];
        if (!backendModel) {
          dbg("MSG_ERR", `unknown model: ${body.model}`);
          return errorResponse("invalid_request_error", `Unknown model: ${body.model}`, 400);
        }
        body.model = backendModel;

        dbg("MSG_MAP", `${body.model} -> ${backendModel}`);

        const openaiReq = anthropicToOpenAI(body);
        const isStreaming = body.stream === true;

        dbg("MSG_OAI", { model: openaiReq.model, stream: openaiReq.stream, msgCount: openaiReq.messages.length });

        if (isStreaming) {
          dbg("STREAM_START", `streaming for model ${body.model}`);
          const upstreamStream = await client.chatCompletionsStream(openaiReq);
          dbg("STREAM_UP", "got upstream stream");
          const anthropicStream = createAnthropicSSEStream(upstreamStream);
          dbg("STREAM_RES", "returning SSE response");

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

      dbg("REQ_404", `${req.method} ${url.pathname}`);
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
      console.error("Unhandled error:", err);
      return errorResponse("api_error", err instanceof Error ? err.message : "Internal error", 500);
    }
  },
});

console.error(`ocToCcGo server running on http://localhost:${port}`);
