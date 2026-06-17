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
