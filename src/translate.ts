import type { AnthropicRequest, OpenAIRequest } from "./types";

export function anthropicToOpenAI(req: AnthropicRequest): OpenAIRequest {
  return {
    model: req.model,
    max_tokens: req.max_tokens,
    messages: req.messages as OpenAIRequest["messages"],
  };
}
