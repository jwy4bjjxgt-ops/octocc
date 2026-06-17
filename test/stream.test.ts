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
    const events: string[] = [];

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      events.push(value);
    }

    const output = events.join("");
    expect(output).toContain("event: message_start");
    expect(output).toContain("event: content_block_start");
    expect(output).toContain('"type":"text"');
    expect(output).toContain("event: content_block_delta");
    expect(output).toContain('"type":"text_delta"');
    expect(output).toContain('"text":"Hello"');
    expect(output).toContain('"text":" world"');
    expect(output).toContain("event: content_block_stop");
    expect(output).toContain("event: message_delta");
    expect(output).toContain('"stop_reason":"end_turn"');
    expect(output).toContain("event: message_stop");
  });
});
