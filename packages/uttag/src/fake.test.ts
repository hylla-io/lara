import { expect, test } from "bun:test";
import { isModelError, ModelError } from "./errors.ts";
import { fakeModel } from "./fake.ts";

test("fakeModel answers in order, records requests and fails past the script", async () => {
  const model = fakeModel([
    { text: "one" },
    new ModelError({ kind: "aborted", message: "x" }),
    (request) => ({ text: String(request.tag), usage: { inputTokens: 1, outputTokens: 1 }, model: "f" }),
  ]);
  const ask = (tag: string) => model.complete({ tag, messages: [] });
  expect(await ask("a")).toEqual({ text: "one", usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" });
  expect(isModelError(await ask("b").catch((e: unknown) => e), "aborted")).toBe(true);
  expect((await ask("c")).text).toBe("c");
  await expect(ask("d")).rejects.toThrow("no scripted step for call 4");
  expect(model.requests.map((r) => r.tag)).toEqual(["a", "b", "c", "d"]);
});
