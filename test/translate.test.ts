import { describe, it, expect } from "bun:test";
import { anthropicToOpenAI, openAIToAnthropic } from "../src/translate";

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
});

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
