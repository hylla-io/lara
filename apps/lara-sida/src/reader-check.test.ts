import { describe, expect, test } from "bun:test";
import { thinkWords } from "lara-delat";
import { deviceReadCheck } from "./device-check.ts";
import { deviceModel, type DeviceHost } from "./device-models.ts";
import { DEFAULT_CAP_TOKENS, DEFAULT_READ_MODEL, KV_CONNECTION, KV_USAGE } from "./device-settings.ts";
import { choiceOf, type JobView, parseModels, readLocal, thinkChoice, withLocal } from "./models-data.ts";
import { checkWords, parseCheck, stepLine } from "./reader-check-data.ts";

const REGION = { kind: "text", text: "2+2=4", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const outOfRoom = { model: "m", choices: [{ finish_reason: "length", message: { content: null } }], usage: { prompt_tokens: 900, completion_tokens: 4000, completion_tokens_details: { reasoning_tokens: 4000 }, cost: 0.0019 } };
const good = { model: "deepseek/deepseek-v4.1-flash", provider: "Wafer", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(REGION) } }], usage: { prompt_tokens: 900, completion_tokens: 221, completion_tokens_details: { reasoning_tokens: 0 }, cost: 0.00016 } };

/** A fake ro host with one connection to a fake OpenRouter; nothing leaves the test. */
function fakeHost(answer: (body: Record<string, unknown>) => unknown) {
  const kv = new Map<string, unknown>([[KV_CONNECTION, "openrouter"]]);
  const sent: Record<string, unknown>[] = [];
  const host: DeviceHost = {
    kv: { get: async (k) => kv.get(k) ?? null, set: async (k, v) => void kv.set(k, v) },
    connections: {
      list: async () => [{ name: "openrouter", host: "openrouter.ai" }],
      cancel: async () => true,
      request: async (r) => {
        const body = JSON.parse(r.body ?? "{}") as Record<string, unknown>;
        sent.push(body);
        return { status: 200, body: JSON.stringify(answer(body)), headers: { "content-type": "application/json" } };
      },
    },
  };
  const events = { addEventListener: () => undefined, removeEventListener: () => undefined };
  return { host, kv, sent, events };
}

describe("the reader with the Mac off", () => {
  test("asks with thinking off, Lära's providers in order and no other, and counts an out-of-room call's tokens", async () => {
    const f = fakeHost((b) => (b.max_tokens === 8000 ? good : outOfRoom));
    const model = deviceModel("read", { host: f.host, events: f.events, connection: "openrouter", settings: { connection: "openrouter", readModel: DEFAULT_READ_MODEL, tutorModel: DEFAULT_READ_MODEL, capTokens: DEFAULT_CAP_TOKENS }, sleep: async () => undefined });
    const r = await model.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "x" }] }], maxOutputTokens: 4000, json: { schema: { type: "object" }, name: "region" } });
    expect(f.sent.map((b) => [(b.reasoning as { enabled: boolean }).enabled, b.max_tokens])).toEqual([[false, 4000], [false, 8000]]);
    expect(f.sent[0]!.provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
    expect(r.usage.costUsd).toBeCloseTo(0.00206, 10);
    // 900 + 4000 for the call out of room, 900 + 221 for the answer.
    expect((f.kv.get(KV_USAGE) as { tokens: number }).tokens).toBe(6021);
  });

  test("Test on the device: each call as a step, the outcome and the cost", async () => {
    const f = fakeHost((b) => (b.max_tokens === 8000 ? good : outOfRoom));
    const view = await deviceReadCheck(f.host, f.events);
    if (typeof view === "string") throw new Error(view);
    expect(view.ok).toBe(true);
    expect(view.steps.map((s, i) => stepLine(s, i + 1))).toEqual([
      // The call that failed is named by the model asked; the answer by the model that wrote it.
      "1. Qwen 3.8 27B · under 1 s · 4000 tokens, 4000 thinking · $0.0019 · Ran out of room: it used all 4000 tokens and wrote no answer (thinking off).",
      "2. DeepSeek V4.1 Flash via Wafer · under 1 s · 221 tokens, 0 thinking · $0.0002 · Answered (thinking off).",
    ]);
    // One line, never at odds with itself: the attempt that ran out of room waits in the closed list.
    expect(checkWords(view)).toBe("Works: read the test picture in under 1 s, under a cent.");
    expect(checkWords({ ok: false, words: "The reader answered, but its answer could not be understood. Your ink is safe. Try again.", steps: [], costUsd: 0 })).toBe("Could not read it: the reader answered, but its answer could not be understood. Try again.");
    expect(checkWords({ ok: false, words: "", steps: [], costUsd: null })).toBe("Could not read it: no reason was given. Try again.");
  });

  test("with no connection chosen, Test says so and sends nothing", async () => {
    const f = fakeHost(() => good);
    f.kv.delete(KV_CONNECTION);
    expect(await deviceReadCheck(f.host, f.events)).toBe("Choose a connection first; nothing was tested.");
    expect(f.sent).toHaveLength(0);
  });
});

describe("the check's answer, read defensively", () => {
  test("a step's missing numbers are left out, never made up", () => {
    const v = parseCheck({ ok: false, words: "w", steps: [{ model: "vendor/x-1", outcome: "unreachable", words: "The service could not be reached." }] })!;
    expect(stepLine(v.steps[0]!, 1)).toBe("1. X 1 · cost not reported · The service could not be reached.");
    expect(parseCheck({ ok: "yes" })).toBeNull();
  });
});

const READ: JobView = parseModels({
  jobs: [{ job: "read", title: "Reading your handwriting", routes: [], route: "openrouter", where: "w", model: "a/b", price: {}, sends: "s", providers: ["wafer"], fallbacks: [], allowedProviders: ["wafer"], spend: null, think: { on: false, words: null }, editable: true }],
})[0]!;

describe("Let it think in the page's data", () => {
  test("the price line takes the thinking words as a sentence of its own, only when on", async () => {
    const { withThinkWords } = await import("./models-think-view.ts");
    expect(withThinkWords("Price not known", { think: { on: true, words: "Thinking is on: slower." } })).toBe("Price not known. Thinking is on: slower.");
    expect(withThinkWords("Price: $1.", { think: { on: true, words: "W." } })).toBe("Price: $1. W.");
    expect(withThinkWords("Price not known", { think: { on: false, words: null } })).toBe("Price not known");
  });

  test("read from the server; kept with every change of the row; its own change keeps the rest", () => {
    expect(READ.think).toEqual({ on: false, words: null });
    expect(choiceOf(READ)).toMatchObject({ route: "openrouter", model: "a/b", think: false });
    expect(thinkChoice(READ, true)).toEqual({ route: "openrouter", model: "a/b", fallbacks: [], providers: ["wafer"], think: true });
    expect(thinkChoice({ ...READ, job: "fix", route: "catalog" }, true)).toEqual({ think: true });
  });

  test("a choice kept on this device: its think shows, with the words when on; Claude Code shows no switch", () => {
    const local = readLocal(JSON.stringify({ read: { route: "openrouter", model: "a/b", think: true } })).read;
    expect(withLocal(READ, local).think).toEqual({ on: true, words: thinkWords() });
    expect(withLocal(READ, { route: "claude-code", model: "haiku" }).think).toBeNull();
  });
});
