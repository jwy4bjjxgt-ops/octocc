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
