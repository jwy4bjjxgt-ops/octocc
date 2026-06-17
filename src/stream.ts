import type { OpenAIChunk } from "./types";

const thinkIndex = -1;
const textIndex = 0;

function sd(evt: string) {
  console.error(`[SSE] ${evt}`);
}
function sc(chunk: string) {
  if (chunk.length < 200) console.error(`[SSE] CHUNK: ${chunk}`);
}

export function createAnthropicSSEStream(
  upstreamStream: ReadableStream<Uint8Array>
): ReadableStream<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let messageId = "";
  let model = "";
  let sentMessageStart = false;
  let eventCount = 0;
  let chunkCount = 0;
  let textContentBlockOpen = false;
  let thinkingContentBlockOpen = false;
  let toolUseContentBlockOpen = false;
  let currentToolUseIndex = -1;

  return new ReadableStream<string>({
    async start(controller) {
      const reader = upstreamStream.getReader();
      sd("stream started, reading");

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            sd("upstream stream done");
            if (thinkingContentBlockOpen) {
              controller.enqueue(formatSSE("content_block_stop", { index: thinkIndex }));
              thinkingContentBlockOpen = false;
            }
            if (textContentBlockOpen) {
              controller.enqueue(formatSSE("content_block_stop", { index: textIndex }));
              textContentBlockOpen = false;
            }
            if (toolUseContentBlockOpen) {
              controller.enqueue(formatSSE("content_block_stop", { index: currentToolUseIndex }));
              toolUseContentBlockOpen = false;
            }
            controller.enqueue(formatSSE("message_stop", {}));
            controller.close();
            return;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line === "") continue;
            chunkCount++;
            if (chunkCount <= 3 || chunkCount % 50 === 0) {
              sc(`${line.slice(0, 120)}${line.length > 120 ? "..." : ""}`);
            }
            if (!line.startsWith("data: ")) continue;

            const dataStr = line.slice(6).trim();
            if (dataStr === "[DONE]") {
              if (thinkingContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", { index: thinkIndex }));
                thinkingContentBlockOpen = false;
              }
              if (textContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", { index: textIndex }));
                textContentBlockOpen = false;
              }
              if (toolUseContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", { index: currentToolUseIndex }));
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
              sd(`message_start event (id=${messageId})`);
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

            // Translate reasoning_content to Anthropic thinking blocks
            if (delta.reasoning_content != null && delta.reasoning_content !== "") {
              if (!thinkingContentBlockOpen) {
                thinkingContentBlockOpen = true;
                controller.enqueue(
                  formatSSE("content_block_start", {
                    index: thinkIndex,
                    content_block: { type: "thinking", thinking: "", signature: "dummy" }, // upstream is not Anthropic — no real signature available
                  })
                );
              }
              controller.enqueue(
                formatSSE("content_block_delta", {
                  index: thinkIndex,
                  delta: { type: "thinking_delta", thinking: delta.reasoning_content },
                })
              );
            }

            // Handle actual text content (skip null/empty)
            if (delta.content != null && delta.content !== "") {
              if (!textContentBlockOpen) {
                textContentBlockOpen = true;
                controller.enqueue(
                  formatSSE("content_block_start", {
                    index: textIndex,
                    content_block: { type: "text", text: "" },
                  })
                );
              }
              controller.enqueue(
                formatSSE("content_block_delta", {
                  index: textIndex,
                  delta: { type: "text_delta", text: delta.content },
                })
              );
            }

            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                if (tc.id) {
                  if (toolUseContentBlockOpen) {
                    controller.enqueue(formatSSE("content_block_stop", { index: currentToolUseIndex }));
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
              if (thinkingContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", { index: thinkIndex }));
                thinkingContentBlockOpen = false;
              }
              if (textContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", { index: textIndex }));
                textContentBlockOpen = false;
              }
              if (toolUseContentBlockOpen) {
                controller.enqueue(formatSSE("content_block_stop", { index: currentToolUseIndex }));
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
        controller.close();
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
  return `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;
}
