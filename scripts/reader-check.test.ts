import { expect, test } from "bun:test";
import { readArgs, runCheck } from "./reader-check.ts";

const REGION = { kind: "text", text: "2+2=4", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const KEY = "placeholder-never-printed";

test("the arguments: a model is needed; the rest have plain defaults", () => {
  expect(readArgs([])).toEqual({ error: "name the model: --model <OpenRouter model id>" });
  expect(readArgs(["--model", "a/b", "--think", "--fallback", "c/d"])).toEqual({ model: "a/b", picture: null, think: true, fallbacks: ["c/d"], want: "auto", maxUsd: 0.05 });
  expect(readArgs(["--model", "a/b", "--want", "image"])).toEqual({ error: "--want is one of auto, text, latex, lean, graph" });
});

test("one line per call with outcome, finish, tokens, thinking and cost; never the key, the answer or the thinking", async () => {
  const lines: string[] = [];
  const fetch = (async (_u: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { reasoning?: { enabled: boolean } };
    const reply = body.reasoning?.enabled === true
      ? { model: "a/b", choices: [{ finish_reason: "length", message: { content: null, reasoning: "secret thinking" } }], usage: { prompt_tokens: 1, completion_tokens: 4000, completion_tokens_details: { reasoning_tokens: 4000 }, cost: 0.0019 } }
      : { model: "a/b", provider: "Wafer", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(REGION) } }], usage: { prompt_tokens: 1, completion_tokens: 221, completion_tokens_details: { reasoning_tokens: 0 }, cost: 0.00016 } };
    return new Response(JSON.stringify(reply), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const code = await runCheck(["--model", "a/b", "--think"], { env: (n) => (n === "OPENROUTER_API_KEY" ? KEY : undefined), fetch, readFile: async () => new Uint8Array(), print: (l) => lines.push(l), now: () => 0 });
  expect(code).toBe(0);
  expect(lines[1]).toBe("1. | out-of-room | finish length | thinking on, max 4000 | a/b | 1 in, 4000 out, 4000 thinking | $0.001900 | 0 ms | — Ran out of room: it used all 4000 tokens and wrote no answer (thinking on).");
  expect(lines[2]).toContain("2. | ok | finish stop | thinking off, max 4000 | a/b via Wafer");
  expect(lines.at(-1)).toBe("2 calls, cost $0.002060");
  const all = lines.join("\n");
  expect(all).not.toContain(KEY);
  expect(all).not.toContain("secret thinking");
  expect(all).not.toContain("2+2=4\"");
});
