import { describe, it, expect, beforeAll, afterAll } from "bun:test";

// Integration tests require a running server
// Run: OPENCODE_GO_API_KEY=test-key bun run src/server.ts --port 19090
// Then: RUN_INTEGRATION=1 bun test test/server.test.ts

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
