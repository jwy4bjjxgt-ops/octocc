# ocToCcGo Design Spec

**Date**: 2026-06-17  
**Topic**: OpenCode Go → Anthropic API Proxy Server

## Overview

A lightweight HTTP proxy server that translates Anthropic Messages API requests into OpenAI Chat Completions API requests, forwards them to the OpenCode Go API, and translates responses back. This allows Claude Code (and other Anthropic API clients) to consume OpenCode Go subscription models.

**Target model**: `deepseek-v4-pro`

## Architecture

```
Claude Code (Anthropic API client)
         │
         │ POST /v1/messages (Anthropic format)
         ▼
┌─────────────────────┐
│   ocToCcGo Server   │
│   HTTP :9090        │
│                     │
│  POST /v1/messages  │   Non-streaming + streaming (SSE)
│  GET  /v1/models    │   Model list
│  GET  /health       │   Health check
│                     │
│  ┌───────────────┐  │
│  │ translate.ts  │  │   Request/response format translation
│  │ client.ts     │  │   HTTP proxy to Go API
│  │ stream.ts     │  │   SSE chunk-by-chunk translation
│  └───────────────┘  │
└─────────┬───────────┘
          │ POST /v1/chat/completions (OpenAI format)
          ▼
┌─────────────────────┐
│  OpenCode Go API    │
│  opencode.ai/zen/go │
└─────────────────────┘
```

## Project Structure

```
ocToCcGo/
├── package.json
├── README.md
├── tsconfig.json
├── src/
│   ├── server.ts          # HTTP server entry, route registration
│   ├── translate.ts       # Anthropic <-> OpenAI format translation
│   ├── client.ts          # HTTP client for Go API forwarding
│   ├── stream.ts          # SSE streaming translation handler
│   └── types.ts           # TypeScript type definitions
├── test/
│   ├── translate.test.ts  # Translation logic unit tests
│   ├── server.test.ts     # Integration tests
│   └── stream.test.ts     # Streaming translation tests
└── dist/                  # Build output
```

## Technology Stack

- **Runtime**: Bun (native TypeScript, fast startup)
- **HTTP**: Built-in `Bun.serve()`, zero external dependencies
- **Types**: `@ai-sdk/anthropic` and `@ai-sdk/openai-compatible` as dev dependencies for type reference
- **Testing**: `bun test`

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/v1/messages` | Anthropic Messages API, supports `stream: true/false` |
| `GET` | `/v1/models` | Returns available models (deepseek-v4-pro) |
| `GET` | `/health` | Health check |

## Startup

```bash
# Environment variable
export OPENCODE_GO_API_KEY="sk-..."
npx octoccgo --port 9090

# CLI argument (takes precedence)
npx octoccgo --port 9090 --api-key "sk-..."
```

## Module Responsibilities

- **server.ts**: Create HTTP server, route dispatch, CORS headers, CLI argument parsing
- **translate.ts**: Pure functions — Anthropic request body → OpenAI request body, OpenAI response → Anthropic response
- **client.ts**: Encapsulates `fetch` calls to Go API, adds `Authorization: Bearer <key>` header
- **stream.ts**: SSE line-by-line parsing, OpenAI chunk → Anthropic SSE events, state machine for tool call translation
- **types.ts**: TypeScript types for Anthropic and OpenAI request/response shapes

## Request Translation (Anthropic → OpenAI)

| Anthropic Field | OpenAI Field |
|---|---|
| `model: "deepseek-v4-pro"` | `model: "deepseek-v4-pro"` |
| `max_tokens` | `max_tokens` |
| `system: string` or `[{type:"text", text}]` | `messages: [{role:"system", content}]` |
| `messages[].content: string` | `messages[].content: string` |
| `messages[].content: [{type:"text", text}]` | `messages[].content: text` |
| `messages[].content: [{type:"image", source:{type:"url", url}}]` | `messages[].content: [{type:"image_url", image_url:{url}}]` |
| `messages[].content: [{type:"image", source:{type:"base64", media_type, data}}]` | `messages[].content: [{type:"image_url", image_url:{url:"data:<mime>;base64,<data>"}}]` |
| `messages[].content: [{type:"tool_use", id, name, input}]` | `messages[].tool_calls: [{id, type:"function", function:{name, arguments:JSON.stringify(input)}}]` |
| `messages[].content: [{type:"tool_result", tool_use_id, content}]` | `messages: [{role:"tool", content, tool_call_id}]` |
| `temperature` | `temperature` |
| `top_p` | `top_p` |
| `top_k` | *(discarded, no OpenAI equivalent)* |
| `stop_sequences: string[]` | `stop: string[]` |
| `tools: [{name, description, input_schema}]` | `tools: [{type:"function", function:{name, description, parameters:input_schema}}]` |
| `tool_choice: {type:"auto"}` | `tool_choice: "auto"` |
| `tool_choice: {type:"any"}` | `tool_choice: "required"` |
| `tool_choice: {type:"tool", name}` | `tool_choice: {type:"function", function:{name}}` |
| `tool_choice: {type:"none"}` | `tool_choice: "none"` |
| `stream: true` | `stream: true` |

## Response Translation (OpenAI → Anthropic)

### Non-streaming

| OpenAI Field | Anthropic Field |
|---|---|
| `choices[0].message.content` | `content: [{type:"text", text}]` |
| `choices[0].message.tool_calls: [{id, function:{name,arguments}}]` | `content: [{type:"tool_use", id, name, input:JSON.parse(arguments)}]` |
| `choices[0].finish_reason: "stop"` | `stop_reason: "end_turn"` |
| `choices[0].finish_reason: "tool_calls"` | `stop_reason: "tool_use"` |
| `choices[0].finish_reason: "length"` | `stop_reason: "max_tokens"` |
| `choices[0].finish_reason: "content_filter"` | `stop_reason: "end_turn"` |
| `model` | `model` |
| `id` | `id` |
| `usage.prompt_tokens` | `usage.input_tokens` |
| `usage.completion_tokens` | `usage.output_tokens` |

### Streaming (SSE)

OpenAI SSE chunk format: `data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}\n\n`

| OpenAI Chunk | Anthropic SSE Event |
|---|---|
| First chunk with `delta.role === "assistant"` | `event: message_start` |
| `delta.content` text increment | `event: content_block_start` (type:text) → `event: content_block_delta` (text_delta) → `event: content_block_stop` on completion |
| `delta.tool_calls[0].id` first appearance | `event: content_block_start` (type:tool_use, with id/name) |
| `delta.tool_calls[0].function.arguments` increment | `event: content_block_delta` (input_json_delta) |
| Tool call arguments complete | `event: content_block_stop` |
| `finish_reason` not null | `event: message_delta` (with stop_reason + usage) |
| `[DONE]` | `event: message_stop` |

## Error Handling

| Scenario | Handling |
|---|---|
| Go API returns 4xx/5xx | Pass through HTTP status, return Anthropic error JSON: `{type:"error", error:{type:"api_error", message}}` |
| Go API timeout (30s) | Return 504 with timeout error |
| Upstream stream interrupted | Send Anthropic SSE `error` event, close connection |
| Invalid request body format | Return 400, `invalid_request_error` |
| Missing API key | Exit on startup with error; return 401 for requests |

### Retry

- Non-streaming requests: retry once for 502/503
- Streaming requests: no retry (cannot replay)

### Logging

- JSON format logs to stderr: timestamp, method, model, status code, duration
- `--verbose` flag prints request/response body summaries

## Test Strategy

| Level | Content | Tool |
|---|---|---|
| Unit | `translate.test.ts` — Pure function tests for format translation | `bun test` |
| Integration | `server.test.ts` — Start server, send real HTTP requests with mocked Go API, verify end-to-end | `bun test` |
| Streaming | Verify SSE chunk → Anthropic event translation (including tool call increments) | `bun test` + `ReadableStream` |

### Test Cases

- Plain text request/response translation
- System prompt translation
- Multi-turn conversation (user + assistant + tool_result)
- Tool definition translation (input_schema → parameters)
- tool_choice modes (auto/any/tool/none)
- Streaming text chunk translation
- Streaming tool call incremental translation
- finish_reason value mapping
- Go API error response → error format
- Non-streaming tool_calls translation

## Auth Handling

The proxy **ignores** the client's auth header (whether `x-api-key` or `Authorization`). When forwarding to OpenCode Go API, it always uses `OPENCODE_GO_API_KEY` via `Authorization: Bearer <key>`. The proxy accepts the `anthropic-version` header but does not forward it. The Go API endpoint is `https://opencode.ai/zen/go/v1/chat/completions`.

## Client Configuration

Claude Code users point to the proxy by setting the Anthropic base URL:

```bash
export ANTHROPIC_BASE_URL="http://localhost:9090/v1"
# Note: API key value can be anything (proxy ignores it), but must be set
export ANTHROPIC_API_KEY="any-value"
```

## Discarded Anthropic Fields

The following Anthropic request fields have no OpenAI equivalent and are silently dropped:

- `top_k` — OpenAI does not support this parameter
- `thinking` — DeepSeek V4 Pro does not use Anthropic thinking blocks
- `inference_geo` — Not applicable
- `output_config` — Not applicable
- `metadata.user_id` — Not forwarded
- `cache_control` — Not applicable (Go API may handle its own caching)
- `service_tier` — Not applicable
- `container` — Not applicable

## Content Block Types Not Translated

The following Anthropic content block types are not translated in v1 (will cause a 400 error):
- `document` — not supported by OpenAI Chat API
- `thinking` / `redacted_thinking` — Anthropic-specific, not relevant for non-Anthropic models
- `search_result` / `server_tool_use` / `web_search_tool_result` / `web_fetch_tool_result` — provider-specific
- `code_execution_tool_result` / `bash_code_execution_tool_result` / `text_editor_code_execution_tool_result` — provider-specific
- `container_upload` — provider-specific
- `mid_conv_system` — not supported by OpenAI Chat API

## Constraints

- Zero production dependencies
- Bun runtime required
- Only targets deepseek-v4-pro initially
- Port 9090 by default
- API key via `OPENCODE_GO_API_KEY` env var or `--api-key` CLI argument
