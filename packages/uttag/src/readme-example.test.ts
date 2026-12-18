import { expect, test } from "bun:test";
import { type Model, ModelError } from "./index.ts";

const echo: Model = {
  id: "echo",
  async complete(request) {
    if (request.signal?.aborted) throw new ModelError({ kind: "aborted", message: "aborted" });
    const last = request.messages.at(-1)?.parts.find((p) => p.type === "text");
    const text = last?.type === "text" ? last.text : "";
    return { text, usage: { inputTokens: 0, outputTokens: 0 }, model: "echo" };
  },
};

test("the README's ten-line Model works", async () => {
  const res = await echo.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
  expect(res.text).toBe("hi");
});
