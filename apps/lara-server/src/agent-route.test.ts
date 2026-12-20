import { expect, test } from "bun:test";
import { roughTriangle, strokeJson } from "../../lara-delat/src/agent-fixture.ts";
import type { AgentModel } from "lara-delat";
import { AGENT_OFF, API_AGENT_ACT, API_AGENT_NEAT, API_AGENT_REDO, API_AGENT_TURN, API_AGENT_UNDO, createAgentRoute } from "./agent-route.ts";
import { openChangeLog } from "./changelog.ts";
import { createCanvasStore } from "./canvas.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

type Reply = string | (() => never);

/** A model that gives canned replies in order and keeps what it was sent. */
function fakeModel(replies: Reply[]): AgentModel & { sent: string[] } {
  const sent: string[] = [];
  return {
    id: "fake-agent",
    sent,
    async complete(r) {
      sent.push(r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n---\n"));
      const next = replies.shift();
      if (next === undefined) throw new Error("no more replies");
      if (typeof next === "function") return next();
      return { text: next, usage: { inputTokens: 1000, outputTokens: 100, costUsd: 0.004 }, model: "fake-agent-1" };
    },
  };
}

async function setup(model: AgentModel | null) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  let clock = 1000;
  const now = () => clock++;
  const newId = counterIds();
  let turns = 0;
  const notes: string[] = [];
  const route = createAgentRoute({ log, model, who: model === null ? null : "Fake, on the Mac", costKind: "list-price-subscription", now, newId, newTurn: () => "t" + ++turns, note: (l) => notes.push(l) });
  const strokes = createStrokeStore({ log, now, newId });
  const canvas = createCanvasStore({ log, now, newId });
  await strokes.add("p1", JSON.stringify(strokeJson("tri", roughTriangle(100, 100))));
  await strokes.add("p1", JSON.stringify(strokeJson("w1", [[600, 100], [610, 120], [620, 100]])));
  await canvas.setRegion("p1", { id: "r1", rect: { x: 590, y: 90, w: 50, h: 50 }, strokeIds: ["w1"] });
  const post = async (path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const res = (await route.post(path, JSON.stringify(body)))!;
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const get = async (page = "p1"): Promise<Record<string, unknown>> => (await (await route.get("/api/agent", new URLSearchParams({ page })))!.json()) as Record<string, unknown>;
  return { log, route, post, get, notes };
}

test("a model turn: the page and its history go in, an invalid reply is repaired once, the turn and its cost come back", async () => {
  const model = fakeModel([
    '{"actions":[{"do":"tidy","target":"group:nope","shapes":[],"labels":[]}]}',
    '{"actions":[{"do":"move","items":["section:r1"],"dx":0,"dy":60},{"do":"say","text":"Moved $F$ down."}]}',
  ]);
  const s = await setup(model);
  const moved = await s.post(API_AGENT_ACT, { page: "p1", actions: [{ do: "move", items: ["section:r1"], dx: 120, dy: 0 }] });
  expect(moved.body).toMatchObject({ ok: true, model: "you", calls: 0 });
  const out = await s.post(API_AGENT_TURN, { page: "p1", request: "put it back lower", visible: { x: 0, y: 0, w: 1000, h: 800 } });
  expect(out.status).toBe(200);
  expect(out.body).toMatchObject({ ok: true, turn: "t2", say: ["Moved $F$ down."], model: "fake-agent-1", calls: 2, cost: { usd: 0.008, inputTokens: 2000, outputTokens: 200 }, costKind: "list-price-subscription" });
  expect(model.sent[0]).toContain("you moved section 1 right 120 [section:r1]");
  expect(model.sent[1]).toContain("could not be used");
  const state = await s.get();
  expect(state).toMatchObject({ on: true, who: "Fake, on the Mac", costKind: "list-price-subscription" });
  expect(String(state.sends)).toContain("no picture");
  const turns = state.turns as { turn: string; by: string; request?: string; cost?: { usd: number } }[];
  expect(turns.map((t) => [t.turn, t.by])).toEqual([["t1", "you"], ["t2", "agent"]]);
  expect(turns[1]!.cost!.usd).toBe(0.008);
  const changes = (state.changes as { text: string }[]).map((c) => c.text);
  expect(changes.slice(-2)).toEqual(["you moved section 1 to the right", "agent moved section 1 down"]);
});

test("undo and redo of a turn by rule: tidy with no model lays a neat layer; undo removes it; redo lays it again", async () => {
  const s = await setup(null);
  const off = await s.post(API_AGENT_TURN, { page: "p1", request: "hello" });
  expect(off.body).toEqual({ ok: false, on: false, reason: AGENT_OFF });
  const tidy = await s.post(API_AGENT_TURN, { page: "p1", request: "Tidy this", quick: "tidy", selection: { strokes: ["tri"] } });
  expect(tidy.body).toMatchObject({ ok: true, turn: "t1", model: "rule", calls: 0 });
  expect(((await s.get()).neat as unknown[]).length).toBe(1);
  const neatId = ((await s.get()).neat as { id: string }[])[0]!.id;
  expect((await s.post(API_AGENT_NEAT, { page: "p1", neat: neatId, show: "ink" })).body).toEqual({ ok: true });
  expect(((await s.get()).neat as { show: string }[])[0]!.show).toBe("ink");
  expect((await s.post(API_AGENT_NEAT, { page: "p1", neat: "nope", show: "ink" })).status).toBe(404);
  expect((await s.post(API_AGENT_UNDO, { page: "p1", turn: "t1" })).body).toMatchObject({ ok: true });
  const after = await s.get();
  expect((after.neat as unknown[]).length).toBe(0);
  expect((after.turns as { redoable: boolean }[])[0]!.redoable).toBe(true);
  const again = await s.post(API_AGENT_REDO, { page: "p1", turn: "t1" });
  expect(again.body).toMatchObject({ ok: true, turn: "t2", model: "rule" });
  expect(((await s.get()).neat as unknown[]).length).toBe(1);
  expect((await s.post(API_AGENT_REDO, { page: "p1", turn: "t1" })).body).toMatchObject({ ok: false });
});

test("refusals: bad bodies, the person's turn moves and resizes only, a model at its daily cap", async () => {
  const capped = fakeModel([
    () => {
      throw Object.assign(new Error("the agent has made its calls for today"), { kind: "refused-by-limits" });
    },
  ]);
  const s = await setup(capped);
  expect((await s.post(API_AGENT_TURN, { page: "P 1", request: "x" })).status).toBe(400);
  expect((await s.post(API_AGENT_TURN, { page: "p1", request: "" })).status).toBe(400);
  expect((await s.post(API_AGENT_TURN, { page: "p1", request: "x", quick: "dance" })).status).toBe(400);
  expect((await s.post(API_AGENT_TURN, { page: "p1", request: "x", visible: { x: 0 } })).status).toBe(400);
  expect((await s.post(API_AGENT_ACT, { page: "p1", actions: [{ do: "newPage" }] })).status).toBe(400);
  expect((await s.post(API_AGENT_UNDO, { page: "p1", turn: "Bad" })).status).toBe(400);
  expect((await s.post(API_AGENT_NEAT, { page: "p1", neat: "n1", show: "half" })).status).toBe(400);
  const res = await s.post(API_AGENT_TURN, { page: "p1", request: "tidy please" });
  expect(res.status).toBe(429);
  expect(s.notes.join("\n")).toContain("the agent failed");
  expect(await s.route.post("/api/agent/other", "{}")).toBeNull();
});

test("the person's own delete and duplicate of a section go through /act as one turn each; the model's reply may not hold them", async () => {
  const s = await setup(fakeModel(['{"actions":[{"do":"remove","items":["section:r1"]}]}', '{"actions":[{"do":"remove","items":["section:r1"]}]}']));
  const copied = await s.post(API_AGENT_ACT, { page: "p1", actions: [{ do: "duplicate", items: ["section:r1"], dx: 24, dy: 24 }] });
  expect(copied.body).toMatchObject({ ok: true, model: "you" });
  const removed = await s.post(API_AGENT_ACT, { page: "p1", actions: [{ do: "remove", items: ["section:r1"] }] });
  expect(removed.body).toMatchObject({ ok: true, model: "you" });
  const changes = ((await s.get()).changes as { text: string }[]).map((c) => c.text);
  // Named as the page is now: the section is gone, so the history says "a section".
  expect(changes.slice(-2)).toEqual(["you duplicated a section", "you deleted a section"]);
  // The model asking to delete is not a reply that reads: nothing is done.
  const asked = await s.post(API_AGENT_TURN, { page: "p1", request: "delete it", visible: { x: 0, y: 0, w: 1000, h: 800 } });
  expect(asked.body).toMatchObject({ ok: false });
});
