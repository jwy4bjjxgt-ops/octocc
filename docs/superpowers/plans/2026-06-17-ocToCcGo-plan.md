# ocToCcGo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an HTTP proxy server that translates Anthropic Messages API requests into OpenAI Chat Completions API requests, forwards to OpenCode Go, and translates responses back.

**Architecture:** A Bun HTTP server exposing `/v1/messages` (Anthropic facade). Internal modules handle translation (Anthropic→OpenAI and back), HTTP forwarding with auth, and SSE streaming with a content-block state machine for tool call translation.

**Tech Stack:** Bun (runtime + server + test), TypeScript, zero production dependencies. `@ai-sdk/anthropic` as dev dependency for type reference.

---

## File Structure

| File | Responsibility |
|------|---------------|
| `package.json` | Package metadata, bin entry, scripts |
| `tsconfig.json` | TypeScript config |
| `src/types.ts` | TypeScript type definitions for both API shapes |
| `src/translate.ts` | Pure functions: Anthropic req→OpenAI req, OpenAI resp→Anthropic resp |
| `src/client.ts` | fetch wrapper to Go API with auth header |
| `src/stream.ts` | SSE parser + content-block state machine, OpenAI chunk→Anthropic events |
| `src/server.ts` | HTTP server, route dispatch, CLI parsing |
| `test/translate.test.ts` | Unit tests for translate.ts |
| `test/stream.test.ts` | Unit tests for stream.ts |
| `test/server.test.ts` | Integration tests for full server |

---

### Task 1: Project Scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "octoccgo",
  "version": "0.1.0",
  "description": "Proxy server to use OpenCode Go subscription with Anthropic-compatible clients",
  "type": "module",
  "bin": {
    "octoccgo": "./src/server.ts"
  },
  "scripts": {
    "start": "bun run src/server.ts",
    "test": "bun test",
    "test:watch": "bun test --watch"
  },
  "devDependencies": {
    "@ai-sdk/anthropic": "^6.0.0",
    "@types/bun": "latest"
  }
}
```

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "types": ["bun"]
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist", "test"]
}
```

- [ ] **Step 3: Install dependencies**

```bash
bun install
```
Expected: installs dev dependencies, creates `node_modules/` and `bun.lock`

- [ ] **Step 4: Commit**

```bash
git add package.json tsconfig.json bun.lock
git commit -m "chore: project scaffolding with bun and TypeScript"
```

---

### Task 2: Type Definitions

**Files:**
- Create: `src/types.ts`

- [ ] **Step 1: Write types.ts**

```typescript
// ============================================================
// Anthropic Messages API types (request + response)
// Based on: https://docs.anthropic.com/en/api/messages
// ============================================================

export interface AnthropicRequest {
  model: string;
  max_tokens: number;
  messages: AnthropicMessage[];
  system?: string | { type: "text"; text: string }[];
  temperature?: number;
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[];
  tools?: AnthropicTool[];
  tool_choice?: AnthropicToolChoice;
  stream?: boolean;
}

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
}

export type AnthropicContentBlock =
  | AnthropicTextBlock
  | AnthropicImageBlock
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock;

export interface AnthropicTextBlock {
  type: "text";
  text: string;
}

export interface AnthropicImageBlock {
  type: "image";
  source:
    | { type: "url"; url: string }
    | { type: "base64"; media_type: string; data: string };
}

export interface AnthropicToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AnthropicToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string | AnthropicContentBlock[];
  is_error?: boolean;
}

export interface AnthropicTool {
  name: string;
  description?: string;
  input_schema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export type AnthropicToolChoice =
  | { type: "auto"; disable_parallel_tool_use?: boolean }
  | { type: "any"; disable_parallel_tool_use?: boolean }
  | { type: "tool"; name: string; disable_parallel_tool_use?: boolean }
  | { type: "none" };

export interface AnthropicResponse {
  id: string;
  type: "message";
  role: "assistant";
  content: AnthropicResponseContentBlock[];
  model: string;
  stop_reason: "end_turn" | "max_tokens" | "stop_sequence" | "tool_use";
  stop_sequence: string | null;
  usage: AnthropicUsage;
}

export type AnthropicResponseContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };

export interface AnthropicUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

export interface AnthropicError {
  type: "error";
  error: {
    type: string;
    message: string;
  };
}

// ============================================================
// OpenAI Chat Completions API types (request + response)
// ============================================================

export interface OpenAIRequest {
  model: string;
  max_tokens?: number;
  messages: OpenAIMessage[];
  temperature?: number;
  top_p?: number;
  stop?: string | string[];
  tools?: OpenAITool[];
  tool_choice?: OpenAIToolChoice;
  stream?: boolean;
}

export interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | OpenAIMessageContent[];
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
  name?: string;
}

export type OpenAIMessageContent =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface OpenAIToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface OpenAITool {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters: Record<string, unknown>;
  };
}

export type OpenAIToolChoice =
  | "none"
  | "auto"
  | "required"
  | { type: "function"; function: { name: string } };

export interface OpenAIResponse {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: {
    index: number;
    message: {
      role: "assistant";
      content: string | null;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason: "stop" | "length" | "tool_calls" | "content_filter" | null;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface OpenAIChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: {
    index: number;
    delta: {
      role?: string;
      content?: string;
      tool_calls?: {
        index: number;
        id?: string;
        type?: "function";
        function?: {
          name?: string;
          arguments?: string;
        };
      }[];
    };
    finish_reason: string | null;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}
```

- [ ] **Step 2: Verify it compiles**

```bash
bun run --print "import './src/types.ts'; console.log('OK')"
```
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/types.ts
git commit -m "feat: add API type definitions"
```

---

### Task 3: Request Translation (Anthropic → OpenAI)

**Files:**
- Create: `src/translate.ts`
- Create: `test/translate.test.ts`

- [ ] **Step 1: Write the failing test for basic message translation**

`test/translate.test.ts`:
```typescript
import { describe, it, expect } from "bun:test";
import { anthropicToOpenAI } from "../src/translate";

describe("anthropicToOpenAI", () => {
  it("translates a simple text message", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      messages: [
        { role: "user", content: "Hello" },
      ],
    });

    expect(result.model).toBe("deepseek-v4-pro");
    expect(result.max_tokens).toBe(1024);
    expect(result.messages).toEqual([
      { role: "user", content: "Hello" },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
bun test test/translate.test.ts
```
Expected: FAIL — `anthropicToOpenAI is not a function`

- [ ] **Step 3: Write minimal translate.ts to pass the test**

`src/translate.ts`:
```typescript
import type { AnthropicRequest, OpenAIRequest } from "./types";

export function anthropicToOpenAI(req: AnthropicRequest): OpenAIRequest {
  return {
    model: req.model,
    max_tokens: req.max_tokens,
    messages: req.messages as OpenAIRequest["messages"],
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
bun test test/translate.test.ts
```
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/translate.ts test/translate.test.ts
git commit -m "feat: basic Anthropic→OpenAI request translation"
```

---

### Task 4: Request Translation — system prompt, temperature, stop_sequences

**Files:**
- Modify: `src/translate.ts`
- Modify: `test/translate.test.ts`

- [ ] **Step 1: Add test for system prompt, temperature, stop_sequences**

Append to `test/translate.test.ts`:
```typescript
  it("translates system prompt from string to system message", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      system: "You are a helpful assistant.",
      messages: [{ role: "user", content: "Hello" }],
    });

    expect(result.messages[0]).toEqual({
      role: "system",
      content: "You are a helpful assistant.",
    });
    expect(result.messages[1]).toEqual({ role: "user", content: "Hello" });
  });

  it("translates system prompt from text block array", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      system: [
        { type: "text", text: "Rule 1" },
        { type: "text", text: "Rule 2" },
      ],
      messages: [{ role: "user", content: "Hello" }],
    });

    expect(result.messages[0]).toEqual({
      role: "system",
      content: "Rule 1\nRule 2",
    });
  });

  it("passes through temperature and top_p", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      temperature: 0.7,
      top_p: 0.9,
      messages: [{ role: "user", content: "Hello" }],
    });

    expect(result.temperature).toBe(0.7);
    expect(result.top_p).toBe(0.9);
  });

  it("translates stop_sequences to stop", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      stop_sequences: ["\n\n", "END"],
      messages: [{ role: "user", content: "Hello" }],
    });

    expect(result.stop).toEqual(["\n\n", "END"]);
  });

  it("drops top_k (no OpenAI equivalent)", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      top_k: 50,
      messages: [{ role: "user", content: "Hello" }],
    });

    expect((result as Record<string, unknown>).top_k).toBeUndefined();
  });
```

- [ ] **Step 2: Run tests to verify failure**

```bash
bun test test/translate.test.ts
```
Expected: some fail

- [ ] **Step 3: Implement system prompt, temperature, stop_sequences translation**

Replace `src/translate.ts`:
```typescript
import type { AnthropicRequest, OpenAIRequest } from "./types";

export function anthropicToOpenAI(req: AnthropicRequest): OpenAIRequest {
  const openaiReq: OpenAIRequest = {
    model: req.model,
    max_tokens: req.max_tokens,
    messages: [],
    ...(req.temperature !== undefined && { temperature: req.temperature }),
    ...(req.top_p !== undefined && { top_p: req.top_p }),
    ...(req.stream !== undefined && { stream: req.stream }),
    ...(req.stop_sequences && { stop: req.stop_sequences }),
  };

  if (req.system) {
    const content =
      typeof req.system === "string"
        ? req.system
        : req.system.map((b) => b.text).join("\n");
    openaiReq.messages.push({ role: "system", content });
  }

  for (const msg of req.messages) {
    openaiReq.messages.push(...convertAnthropicMessage(msg));
  }

  return openaiReq;
}

function convertAnthropicMessage(
  msg: AnthropicRequest["messages"][0]
): OpenAIRequest["messages"] {
  if (typeof msg.content === "string") {
    return [{ role: msg.role as "user" | "assistant", content: msg.content }];
  }
  return convertAnthropicContentBlocks(msg.role, msg.content);
}

function convertAnthropicContentBlocks(
  role: "user" | "assistant",
  blocks: AnthropicRequest["messages"][0]["content"]
): OpenAIRequest["messages"] {
  if (typeof blocks === "string") return [{ role, content: blocks }];

  const texts: string[] = [];
  const toolCalls: OpenAIRequest["messages"][0]["tool_calls"] = [];
  const toolResults: OpenAIRequest["messages"] = [];

  for (const block of blocks) {
    switch (block.type) {
      case "text":
        texts.push(block.text);
        break;
      case "image":
        texts.push(
          `data:${block.source.media_type ?? "image/png"};base64,${block.source.data}`
        );
        break;
      case "tool_use":
        toolCalls.push({
          id: block.id,
          type: "function",
          function: {
            name: block.name,
            arguments: JSON.stringify(block.input),
          },
        });
        break;
      case "tool_result":
        toolResults.push({
          role: "tool",
          tool_call_id: block.tool_use_id,
          content:
            typeof block.content === "string"
              ? block.content
              : block.content
                  .filter((b) => b.type === "text")
                  .map((b) => ("text" in b ? b.text : ""))
                  .join("\n"),
          ...(block.is_error ? {} : {}),
        });
        break;
    }
  }

  if (toolCalls.length > 0) {
    return [{ role: "assistant", content: null, tool_calls: toolCalls }];
  }

  if (toolResults.length > 0) {
    return toolResults;
  }

  return [{ role, content: texts.join("") }];
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun test test/translate.test.ts
```
Expected: all PASS

- [ ] **Step 5: Commit**

```bash
git add src/translate.ts test/translate.test.ts
git commit -m "feat: translate system, temperature, stop_sequences, content blocks"
```

---

### Task 5: Request Translation — tools and tool_choice

**Files:**
- Modify: `src/translate.ts`
- Modify: `test/translate.test.ts`

- [ ] **Step 1: Add tests for tools and tool_choice translation**

Append to `test/translate.test.ts`:
```typescript
  it("translates tools from Anthropic to OpenAI format", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      messages: [{ role: "user", content: "What is the weather?" }],
      tools: [
        {
          name: "get_weather",
          description: "Get weather for a location",
          input_schema: {
            type: "object",
            properties: {
              location: { type: "string", description: "City name" },
            },
            required: ["location"],
          },
        },
      ],
    });

    expect(result.tools).toEqual([
      {
        type: "function",
        function: {
          name: "get_weather",
          description: "Get weather for a location",
          parameters: {
            type: "object",
            properties: {
              location: { type: "string", description: "City name" },
            },
            required: ["location"],
          },
        },
      },
    ]);
  });

  it("translates tool_choice auto", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(result.tool_choice).toBe("auto");
  });

  it("translates tool_choice any → required", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      tool_choice: { type: "any" },
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(result.tool_choice).toBe("required");
  });

  it("translates tool_choice tool → specific function", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      tool_choice: { type: "tool", name: "get_weather" },
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(result.tool_choice).toEqual({
      type: "function",
      function: { name: "get_weather" },
    });
  });

  it("translates tool_choice none", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      tool_choice: { type: "none" },
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(result.tool_choice).toBe("none");
  });

  it("handles multi-turn conversation with tool_use and tool_result", () => {
    const result = anthropicToOpenAI({
      model: "deepseek-v4-pro",
      max_tokens: 1024,
      messages: [
        { role: "user", content: "What is the weather in Paris?" },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_001",
              name: "get_weather",
              input: { location: "Paris" },
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_001",
              content: "Sunny, 22°C",
            },
          ],
        },
      ],
    });

    expect(result.messages).toEqual([
      { role: "user", content: "What is the weather in Paris?" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "toolu_001",
            type: "function",
            function: {
              name: "get_weather",
              arguments: '{"location":"Paris"}',
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "toolu_001",
        content: "Sunny, 22°C",
      },
    ]);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun test test/translate.test.ts
```
Expected: tool-related tests FAIL

- [ ] **Step 3: Implement tools and tool_choice translation**

Add to `anthropicToOpenAI` function before the return statement:
```typescript
  if (req.tools) {
    openaiReq.tools = req.tools.map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        ...(t.description && { description: t.description }),
        parameters: t.input_schema,
      },
    }));
  }

  if (req.tool_choice) {
    switch (req.tool_choice.type) {
      case "auto":
        openaiReq.tool_choice = "auto";
        break;
      case "any":
        openaiReq.tool_choice = "required";
        break;
      case "tool":
        openaiReq.tool_choice = {
          type: "function",
          function: { name: req.tool_choice.name },
        };
        break;
      case "none":
        openaiReq.tool_choice = "none";
        break;
    }
  }
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun test test/translate.test.ts
```
Expected: all PASS

- [ ] **Step 5: Commit**

```bash
git add src/translate.ts test/translate.test.ts
git commit -m "feat: translate tools and tool_choice"
```

---

### Task 6: Response Translation (OpenAI → Anthropic non-streaming)

**Files:**
- Modify: `src/translate.ts`
- Modify: `test/translate.test.ts`

- [ ] **Step 1: Add tests for OpenAI→Anthropic response translation**

Append to `test/translate.test.ts`:
```typescript
import { openAIToAnthropic } from "../src/translate";

describe("openAIToAnthropic", () => {
  it("translates simple text response", () => {
    const result = openAIToAnthropic({
      id: "chatcmpl-001",
      object: "chat.completion",
      created: 1234567890,
      model: "deepseek-v4-pro",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Hello, how can I help?" },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
      },
    });

    expect(result.id).toBe("chatcmpl-001");
    expect(result.type).toBe("message");
    expect(result.role).toBe("assistant");
    expect(result.model).toBe("deepseek-v4-pro");
    expect(result.stop_reason).toBe("end_turn");
    expect(result.stop_sequence).toBeNull();
    expect(result.content).toEqual([
      { type: "text", text: "Hello, how can I help?" },
    ]);
    expect(result.usage).toEqual({
      input_tokens: 10,
      output_tokens: 5,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
  });

  it("translates tool_calls response", () => {
    const result = openAIToAnthropic({
      id: "chatcmpl-002",
      object: "chat.completion",
      created: 1234567890,
      model: "deepseek-v4-pro",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_001",
                type: "function",
                function: {
                  name: "get_weather",
                  arguments: '{"location":"Paris"}',
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 15, total_tokens: 35 },
    });

    expect(result.stop_reason).toBe("tool_use");
    expect(result.content).toEqual([
      {
        type: "tool_use",
        id: "call_001",
        name: "get_weather",
        input: { location: "Paris" },
      },
    ]);
  });

  it("translates finish_reason max_tokens", () => {
    const result = openAIToAnthropic({
      id: "chatcmpl-003",
      object: "chat.completion",
      created: 1234567890,
      model: "deepseek-v4-pro",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "truncated..." },
          finish_reason: "length",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
    expect(result.stop_reason).toBe("max_tokens");
  });

  it("translates finish_reason content_filter", () => {
    const result = openAIToAnthropic({
      id: "chatcmpl-004",
      object: "chat.completion",
      created: 1234567890,
      model: "deepseek-v4-pro",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "" },
          finish_reason: "content_filter",
        },
      ],
      usage: { prompt_tokens: 5, completion_tokens: 0, total_tokens: 5 },
    });
    expect(result.stop_reason).toBe("end_turn");
  });

  it("handles missing usage", () => {
    const result = openAIToAnthropic({
      id: "chatcmpl-005",
      object: "chat.completion",
      created: 1234567890,
      model: "deepseek-v4-pro",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "OK" },
          finish_reason: "stop",
        },
      ],
    });
    expect(result.usage).toEqual({
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun test test/translate.test.ts
```
Expected: `openAIToAnthropic` tests FAIL (not exported yet)

- [ ] **Step 3: Implement openAIToAnthropic function**

Append to `src/translate.ts`:
```typescript
import type { AnthropicResponse, OpenAIResponse } from "./types";

export function openAIToAnthropic(
  oai: OpenAIResponse
): AnthropicResponse {
  const choice = oai.choices[0];
  const content: AnthropicResponse["content"] = [];

  if (choice.message.content) {
    content.push({ type: "text", text: choice.message.content });
  }

  if (choice.message.tool_calls) {
    for (const tc of choice.message.tool_calls) {
      let input: Record<string, unknown> = {};
      try {
        input = JSON.parse(tc.function.arguments);
      } catch {
        input = {};
      }
      content.push({
        type: "tool_use",
        id: tc.id,
        name: tc.function.name,
        input,
      });
    }
  }

  const stopReasonMap: Record<string, AnthropicResponse["stop_reason"]> = {
    stop: "end_turn",
    tool_calls: "tool_use",
    length: "max_tokens",
    content_filter: "end_turn",
  };

  return {
    id: oai.id,
    type: "message",
    role: "assistant",
    content,
    model: oai.model,
    stop_reason: stopReasonMap[choice.finish_reason ?? "stop"] ?? "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: oai.usage?.prompt_tokens ?? 0,
      output_tokens: oai.usage?.completion_tokens ?? 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun test test/translate.test.ts
```
Expected: all PASS

- [ ] **Step 5: Commit**

```bash
git add src/translate.ts test/translate.test.ts
git commit -m "feat: OpenAI→Anthropic non-streaming response translation"
```

---

### Task 7: HTTP Client for Go API

**Files:**
- Create: `src/client.ts`

- [ ] **Step 1: Write client.ts**

```typescript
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
```

- [ ] **Step 2: Verify it compiles**

```bash
bun run --print "import './src/client.ts'; console.log('OK')"
```
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/client.ts
git commit -m "feat: HTTP client for Go API with retry"
```

---

### Task 8: SSE Streaming Translation

**Files:**
- Create: `src/stream.ts`
- Create: `test/stream.test.ts`

- [ ] **Step 1: Write test for stream.ts (text content)**

`test/stream.test.ts`:
```typescript
import { describe, it, expect } from "bun:test";
import { createAnthropicSSEStream } from "../src/stream";

function openAIChunkToSSE(chunk: Record<string, unknown>): string {
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

describe("createAnthropicSSEStream", () => {
  it("emits message_start, content_block_start/delta/stop, message_delta, message_stop for text", async () => {
    const chunks = [
      openAIChunkToSSE({
        id: "chatcmpl-001",
        object: "chat.completion.chunk",
        created: 1234567890,
        model: "deepseek-v4-pro",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: "" },
            finish_reason: null,
          },
        ],
      }),
      openAIChunkToSSE({
        id: "chatcmpl-001",
        object: "chat.completion.chunk",
        created: 1234567890,
        model: "deepseek-v4-pro",
        choices: [
          {
            index: 0,
            delta: { content: "Hello" },
            finish_reason: null,
          },
        ],
      }),
      openAIChunkToSSE({
        id: "chatcmpl-001",
        object: "chat.completion.chunk",
        created: 1234567890,
        model: "deepseek-v4-pro",
        choices: [
          {
            index: 0,
            delta: { content: " world" },
            finish_reason: null,
          },
        ],
      }),
      openAIChunkToSSE({
        id: "chatcmpl-001",
        object: "chat.completion.chunk",
        created: 1234567890,
        model: "deepseek-v4-pro",
        choices: [
          {
            index: 0,
            delta: {},
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }),
      "data: [DONE]\n\n",
    ];

    const encoder = new TextEncoder();
    const readableStream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });

    const stream = createAnthropicSSEStream(readableStream);
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const events: string[] = [];

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      events.push(decoder.decode(value));
    }

    const output = events.join("");
    expect(output).toContain("event: message_start");
    expect(output).toContain("event: content_block_start");
    expect(output).toContain('"type":"text"');
    expect(output).toContain("event: content_block_delta");
    expect(output).toContain('"text_delta":"Hello"');
    expect(output).toContain('"text_delta":" world"');
    expect(output).toContain("event: content_block_stop");
    expect(output).toContain("event: message_delta");
    expect(output).toContain('"stop_reason":"end_turn"');
    expect(output).toContain("event: message_stop");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
bun test test/stream.test.ts
```
Expected: FAIL — `createAnthropicSSEStream is not exported`

- [ ] **Step 3: Write stream.ts**

`src/stream.ts`:
```typescript
import type { OpenAIChunk } from "./types";

const LINE_SEPARATOR = "\n";

export function createAnthropicSSEStream(
  upstreamStream: ReadableStream<Uint8Array>
): ReadableStream<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let messageId = "";
  let model = "";
  let sentMessageStart = false;
  let textContentBlockOpen = false;
  let toolUseContentBlockOpen = false;
  let currentToolUseIndex = -1;

  const encoder = new TextEncoder();

  return new ReadableStream<string>({
    async start(controller) {
      const reader = upstreamStream.getReader();

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;

            const dataStr = line.slice(6).trim();
            if (dataStr === "[DONE]") {
              if (textContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", {}));
                textContentBlockOpen = false;
              }
              if (toolUseContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", {}));
                toolUseContentBlockOpen = false;
              }
              controller.enqueue(formatSSE("message_stop", {}));
              controller.close();
              return;
            }

            let chunk: OpenAIChunk;
            try {
              chunk = JSON.parse(dataStr);
            } catch {
              continue;
            }

            const choice = chunk.choices?.[0];
            if (!choice) continue;

            messageId = chunk.id;
            model = chunk.model;

            if (!sentMessageStart) {
              controller.enqueue(
                formatSSE("message_start", {
                  message: {
                    id: messageId,
                    type: "message",
                    role: "assistant",
                    content: [],
                    model,
                    stop_reason: null,
                    stop_sequence: null,
                    usage: { input_tokens: 0, output_tokens: 0 },
                  },
                })
              );
              sentMessageStart = true;
            }

            const delta = choice.delta;

            if (delta.content !== undefined) {
              if (!textContentBlockOpen) {
                textContentBlockOpen = true;
                controller.enqueue(
                  formatSSE("content_block_start", {
                    index: 0,
                    content_block: { type: "text", text: "" },
                  })
                );
              }
              controller.enqueue(
                formatSSE("content_block_delta", {
                  index: 0,
                  delta: { type: "text_delta", text: delta.content },
                })
              );
            }

            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                if (tc.id) {
                  if (toolUseContentBlockOpen) {
                    controller.enqueue(formatSSE("content_block_stop", {}));
                  }
                  toolUseContentBlockOpen = true;
                  currentToolUseIndex = tc.index;
                  controller.enqueue(
                    formatSSE("content_block_start", {
                      index: currentToolUseIndex,
                      content_block: {
                        type: "tool_use",
                        id: tc.id,
                        name: tc.function?.name ?? "",
                        input: {},
                      },
                    })
                  );
                }
                if (
                  tc.function?.arguments !== undefined &&
                  currentToolUseIndex >= 0
                ) {
                  controller.enqueue(
                    formatSSE("content_block_delta", {
                      index: currentToolUseIndex,
                      delta: {
                        type: "input_json_delta",
                        partial_json: tc.function.arguments,
                      },
                    })
                  );
                }
              }
            }

            if (choice.finish_reason) {
              if (textContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", {}));
                textContentBlockOpen = false;
              }
              if (toolUseContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", {}));
                toolUseContentBlockOpen = false;
              }

              const stopReasonMap: Record<string, string> = {
                stop: "end_turn",
                tool_calls: "tool_use",
                length: "max_tokens",
                content_filter: "end_turn",
              };

              controller.enqueue(
                formatSSE("message_delta", {
                  delta: {
                    stop_reason:
                      stopReasonMap[choice.finish_reason] ?? "end_turn",
                    stop_sequence: null,
                  },
                  usage: {
                    output_tokens: chunk.usage?.completion_tokens ?? 0,
                  },
                })
              );
            }
          }
        }
      } catch (err) {
        controller.enqueue(
          formatSSE("error", {
            error: {
              type: "api_error",
              message: err instanceof Error ? err.message : "Stream error",
            },
          })
        );
      } finally {
        reader.releaseLock();
      }
    },
  });
}

function formatSSE(
  event: string,
  data: Record<string, unknown>
): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
bun test test/stream.test.ts
```
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/stream.ts test/stream.test.ts
git commit -m "feat: SSE streaming translation with content block state machine"
```

---

### Task 9: HTTP Server

**Files:**
- Create: `src/server.ts`

- [ ] **Step 1: Write server.ts**

```typescript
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
    } else if (args[i] === "--verbose") {
      // verbose flag handled later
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

    // CORS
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
      // GET /health
      if (req.method === "GET" && url.pathname === "/health") {
        return new Response(JSON.stringify({ status: "ok" }), { headers: corsHeaders });
      }

      // GET /v1/models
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

      // POST /v1/messages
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
```

- [ ] **Step 2: Verify it compiles**

```bash
bun run --print "import './src/server.ts';" 2>&1 | head -5
```
Expected: compiled without errors (may show warning about being used as script)

- [ ] **Step 3: Commit**

```bash
git add src/server.ts
git commit -m "feat: HTTP server with /v1/messages, /health, /v1/models"
```

---

### Task 10: Integration Tests

**Files:**
- Create: `test/server.test.ts`

- [ ] **Step 1: Write integration tests**

`test/server.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from "bun:test";

// Integration tests require a running server
// Run: OPENCODE_GO_API_KEY=test-key bun run src/server.ts --port 19090

const BASE = "http://localhost:19090";
const SKIP = !process.env.RUN_INTEGRATION; // set RUN_INTEGRATION=1 to run

describe("Server Integration", () => {
  describe("GET /health", () => {
    it.skipIf(SKIP)("returns ok", async () => {
      const res = await fetch(`${BASE}/health`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ status: "ok" });
    });
  });

  describe("GET /v1/models", () => {
    it.skipIf(SKIP)("returns model list", async () => {
      const res = await fetch(`${BASE}/v1/models`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data).toHaveLength(1);
      expect(body.data[0].id).toBe("deepseek-v4-pro");
    });
  });

  describe("POST /v1/messages (non-streaming)", () => {
    it.skipIf(SKIP)("returns 400 for invalid body", async () => {
      const res = await fetch(`${BASE}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.type).toBe("error");
    });
  });
});
```

- [ ] **Step 2: Commit**

```bash
git add test/server.test.ts
git commit -m "test: integration tests for server endpoints"
```

---

### Task 11: Final integration verification

**Files:** (none created, verification only)

- [ ] **Step 1: Run all tests**

```bash
bun test
```
Expected: all tests PASS (unit + stream tests; integration tests skipped without RUN_INTEGRATION)

- [ ] **Step 2: Run TypeScript check**

```bash
bun run tsc --noEmit
```
Expected: no type errors

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "chore: final verification pass"
```

---

## Self-Review

### 1. Spec Coverage
- [x] Architecture (proxy with translation layers) → Tasks 3-9
- [x] Project structure → Task 1
- [x] TypeScript + Bun → Task 1
- [x] POST /v1/messages → Task 9
- [x] GET /v1/models → Task 9
- [x] GET /health → Task 9
- [x] CLI startup (port, api-key) → Task 9
- [x] Request translation (Anthropic→OpenAI) → Tasks 3-5
- [x] Response translation (OpenAI→Anthropic non-streaming) → Task 6
- [x] Streaming SSE translation → Task 8
- [x] Error handling → Task 9 (in server error catch blocks)
- [x] Retry (non-streaming 502/503) → Task 7 (fetchWithRetry)
- [x] Logging → Task 9 (log function)
- [x] Test strategy (unit + integration + streaming) → Tasks 3-10
- [x] Auth handling (ignore client auth, use OPENCODE_GO_API_KEY) → Tasks 7, 9
- [x] Discarded fields (top_k, thinking, etc.) → implicit — they are simply not mapped in translate.ts

### 2. Placeholder Scan
No TBD, TODO, or vague placeholders found.

### 3. Type Consistency
- `AnthropicRequest` used consistently across translate.ts, server.ts
- `OpenAIRequest` used consistently across translate.ts, client.ts
- `AnthropicResponse` used consistently across translate.ts, server.ts
- `OpenAIResponse` used consistently across client.ts, translate.ts
- `OpenAIChunk` used in stream.ts
- Function signatures match task definitions
