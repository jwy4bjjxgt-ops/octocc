import type { AnthropicRequest, AnthropicResponse, OpenAIRequest, OpenAIResponse } from "./types";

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
        texts.push("[image: " + (block.source.type === "base64"
          ? `data:${block.source.media_type};base64,${block.source.data}`
          : block.source.url) + "]");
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

export function openAIToAnthropic(
  oai: OpenAIResponse
): AnthropicResponse {
  const choice = oai.choices[0];
  const content: AnthropicResponse["content"] = [];

  // Translate reasoning_content to thinking block (some providers return it at message level)
  if (choice.message.reasoning_content) {
    content.push({
      type: "thinking",
      thinking: choice.message.reasoning_content,
      signature: "dummy",
    });
  }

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
