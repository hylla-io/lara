import { expect, test } from "bun:test";
import { foldNeat, foldTurns, type Json, type LoggedEntry, readChange } from "lara-delat";
import { roughTriangle, strokeJson } from "../../lara-delat/src/agent-fixture.ts";
import { DEFAULT_CAP_TOKENS, KV_USAGE } from "./device-settings.ts";
import { failed } from "./agent-client.ts";
import { allowedOnly, deviceAgentChoice, deviceAgentClient, deviceAgentModel } from "./device-agent.ts";

test("with the Mac off, the agent uses the person's synced OpenRouter choice for it, else the device's tutor model", () => {
  const order = ["wafer", "sail-research", "together"];
  expect(deviceAgentChoice(undefined, "vendor/tutor")).toEqual({ model: "vendor/tutor", providers: order });
  expect(deviceAgentChoice({ agent: { route: "same-as-tutor" } }, "vendor/tutor")).toEqual({ model: "vendor/tutor", providers: order });
  expect(deviceAgentChoice({ agent: { route: "claude-code", model: "opus" } }, "vendor/tutor")).toEqual({ model: "vendor/tutor", providers: order });
  expect(deviceAgentChoice({ agent: { route: "openrouter", model: "vendor/agent", providers: ["together"] } }, "vendor/tutor")).toEqual({ model: "vendor/agent", providers: ["together"] });
  // A provider outside Lära's list is never used, even when it came by sync.
  expect(deviceAgentChoice({ agent: { route: "openrouter", model: "vendor/agent", providers: ["deepinfra"] } }, "vendor/tutor")).toEqual({ model: "vendor/agent", providers: order });
});

/** The host's log in memory, checked as sync checks it. */
function fakeBoard() {
  const list: LoggedEntry[] = [];
  return {
    list,
    seen: "c9" as string | null,
    entries: () => list,
    async append(kind: string, payload: Json) {
      readChange(kind as never, payload);
      const n = list.length + 1;
      list.push({ at: n, entry: { id: "d" + n, device: "ipad", seq: n, time: 5000 + n, kind, payload } });
    },
  };
}

/** appletHost with one connection that answers like an OpenAI-compatible endpoint, and its kv. */
function fakeHost(answers: { content: string; provider?: string; cost?: number }[]) {
  const kv = new Map<string, unknown>();
  const sent: Record<string, unknown>[] = [];
  return {
    sent,
    kv,
    host: {
      kv: { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: never) => void kv.set(k, v) },
      connections: {
        async request(r: { body?: string }) {
          sent.push(JSON.parse(r.body ?? "{}") as Record<string, unknown>);
          const a = answers.shift();
          if (a === undefined) return { status: 500, body: "{}" };
          return { status: 200, body: JSON.stringify({ id: "x", model: "qwen/qwen3.8-27b", provider: a.provider ?? "together", choices: [{ index: 0, message: { role: "assistant", content: a.content }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960, ...(a.cost !== undefined ? { cost: a.cost } : {}) } }) };
        },
        async cancel() {
          return null;
        },
      },
    },
  };
}

const events = { addEventListener() {}, removeEventListener() {} };
const settings = { connection: "openrouter", readModel: "qwen/qwen3.8-27b", tutorModel: "qwen/qwen3.8-27b", capTokens: DEFAULT_CAP_TOKENS };

async function seeded() {
  const board = fakeBoard();
  await board.append("stroke.add", { v: 1, page: "p1", stroke: strokeJson("tri", roughTriangle(100, 100)) });
  await board.append("stroke.add", { v: 1, page: "p1", stroke: strokeJson("w1", [[600, 100], [610, 120], [620, 100]]) });
  await board.append("canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 590, y: 90, w: 50, h: 50 }, strokeIds: ["w1"] } });
  return board;
}

test("a turn on the device: the connection's model, one repair round, Lära's providers only, the cost reported, the cap counted", async () => {
  const board = await seeded();
  const fake = fakeHost([
    { content: "Sure! I will tidy it.", cost: 0.0002 },
    { content: '{"actions":[{"do":"move","items":["section:r1"],"dx":40,"dy":0},{"do":"say","text":"Moved it."}]}', cost: 0.0004 },
  ]);
  const model = deviceAgentModel({ host: fake.host as never, events, connection: "openrouter", settings: settings as never });
  const agent = deviceAgentClient({ board, model, who: "qwen3.8-27b" });
  const out = await agent.turn({ page: "p1", request: "move it right a bit" });
  expect(failed(out)).toBe(false);
  if (failed(out)) return;
  expect(out).toMatchObject({ ok: true, say: ["Moved it."], costKind: "reported" });
  expect(out.cost?.usd).toBeCloseTo(0.0006, 10);
  expect(fake.sent).toHaveLength(2);
  expect(fake.sent[0]!.provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
  expect((fake.kv.get(KV_USAGE) as { tokens: number }).tokens).toBe(1920);
  // Written to the device's log with its group and the cursor it has seen; it syncs to the Mac as any entry.
  const last = board.list.at(-1)!.entry;
  expect(last.kind).toBe("agent.turn");
  expect((last.payload as { meta: unknown }).meta).toEqual({ group: "turn-" + out.turn, seen: "c9" });
  const state = await agent.state("p1");
  expect(failed(state) ? null : state.changes.at(-1)!.text).toBe("agent moved section 1 to the right");
  expect(agent.device).toBe("qwen3.8-27b");
});

test("undo, redo and tidy by rule on the device, with no connection", async () => {
  const board = await seeded();
  const agent = deviceAgentClient({ board, model: null, who: "none" });
  expect(agent.device).toBeNull();
  const plain = await agent.turn({ page: "p1", request: "hello" });
  expect(failed(plain) && plain.error).toContain("by rule");
  const tidy = await agent.turn({ page: "p1", request: "Tidy this", quick: "tidy", selection: { strokes: ["tri"] } });
  expect(failed(tidy) ? null : tidy.model).toBe("rule");
  expect(foldNeat(board.list, "p1")).toHaveLength(1);
  const turn = failed(tidy) ? "" : tidy.turn!;
  expect(await agent.undo("p1", turn)).toEqual({ ok: true, problems: [] });
  expect(foldNeat(board.list, "p1")).toHaveLength(0);
  const again = await agent.redo("p1", turn);
  expect(failed(again) ? null : again.ok).toBe(true);
  expect(foldTurns(board.list, "p1").map((t) => t.state)).toEqual(["undone", "applied"]);
  const id = foldNeat(board.list, "p1")[0]!.id;
  expect(await agent.neat("p1", id, "ink")).toBe(true);
  const moved = await agent.act("p1", [{ do: "move", items: ["section:r1"], dx: 0, dy: 30 }]);
  expect(failed(moved) ? null : moved.model).toBe("you");
});

test("an answer from a provider Lära does not use is refused", async () => {
  const fake = fakeHost([{ content: '{"actions":[{"do":"say","text":"hi"}]}', provider: "somewhere-else" }]);
  const model = deviceAgentModel({ host: fake.host as never, events, connection: "openrouter", settings: settings as never });
  const board = await seeded();
  const out = await deviceAgentClient({ board, model, who: "x" }).turn({ page: "p1", request: "hi" });
  expect(failed(out) && out.error).toContain("does not use");
  const ok = allowedOnly({ async complete() { return { text: "", usage: { inputTokens: 0, outputTokens: 0 }, model: "m", provider: "Together" }; } });
  expect((await ok.complete({ messages: [] })).provider).toBe("Together");
});

test("a reply naming an allowed provider as a person reads it (\"Sail Research\") is kept; a look-alike is refused", async () => {
  const said = (provider: string) => allowedOnly({ async complete() { return { text: "", usage: { inputTokens: 0, outputTokens: 0 }, model: "m", provider }; } });
  for (const name of ["Wafer", "Sail Research", "sail-research", "TOGETHER"]) expect((await said(name).complete({ messages: [] })).provider).toBe(name);
  for (const name of ["Sail", "DeepInfra", "Togetherish"]) expect(await said(name).complete({ messages: [] }).then(() => "kept", () => "refused")).toBe("refused");
});
