import { describe, expect, test } from "bun:test";
import type { LoggedEntry } from "./conflicts.ts";
import type { Entry, Json } from "./entry.ts";
import { readChange } from "./kinds.ts";
import { coveredInk, foldChanges, foldNeat, foldTurns } from "./agent.ts";
import { roughTriangle, strokeJson } from "./agent-fixture.ts";
import { act, type AgentLog, type AgentModel, quickActions, redoTurn, runTurn, selectionRefs, setNeatShow, undoTurn, viewFromEntries } from "./agent-engine.ts";

/** A log in memory that checks every entry as the server does. */
function memoryLog(): AgentLog & { entries: LoggedEntry[] } {
  const entries: LoggedEntry[] = [];
  return {
    entries,
    async ofPage(page) {
      return entries.filter((e) => (e.entry.payload as { page?: unknown }).page === page);
    },
    async append(list) {
      for (const e of list) {
        readChange(e.kind as never, e.payload as Json);
        const n = entries.length + 1;
        entries.push({ at: n, entry: { id: "e" + n, device: "mac-page", seq: n, time: 1000 + n, kind: e.kind, payload: e.payload as Json } as Entry });
      }
    },
  };
}

async function seed(log: AgentLog): Promise<void> {
  await log.append([
    { kind: "stroke.add", payload: { v: 1, page: "p1", stroke: strokeJson("tri", roughTriangle(100, 100)) as never } },
    { kind: "stroke.add", payload: { v: 1, page: "p1", stroke: strokeJson("w1", [[600, 100], [610, 120], [620, 100]]) as never } },
    { kind: "canvas.region.set", payload: { v: 1, page: "p1", region: { id: "r1", rect: { x: 590, y: 90, w: 50, h: 50 }, strokeIds: ["w1"] } } },
  ]);
}

describe("the engine", () => {
  test("tidy by rule on a rough triangle: a neat layer covers the ink, undo takes it away, redo lays it again under a fresh id", async () => {
    const log = memoryLog();
    await seed(log);
    const out = await runTurn(log, null, { page: "p1", request: "Tidy this", quick: "tidy", turn: "tq1", selection: { strokes: ["tri"] } });
    expect(out.ok).toBe(true);
    expect(out.model).toBe("rule");
    expect(out.say[0]).toContain("by rule");
    const neat = foldNeat(log.entries, "p1");
    expect(neat).toHaveLength(1);
    expect(neat[0]!.by).toBe("rule");
    expect(neat[0]!.shapes.map((s) => s.k)).toEqual(["polyline"]);
    expect([...coveredInk(neat)]).toEqual(["tri"]);
    // The ink is never hidden: it is still a visible stroke.
    expect(viewFromEntries(log.entries, "p1").strokes.map((s) => s.id)).toContain("tri");
    // Every entry of the turn carries its group.
    const groups = log.entries.slice(3).map((e) => (e.entry.payload as { meta?: { group?: string } }).meta?.group);
    expect(new Set(groups)).toEqual(new Set(["turn-tq1"]));
    expect(foldChanges(log.entries, "p1").at(-1)!.text).toBe("you tidied the triangle (by rule)");

    const back = await undoTurn(log, "p1", "tq1");
    expect(back.ok).toBe(true);
    expect(foldNeat(log.entries, "p1")).toHaveLength(0);
    expect(foldTurns(log.entries, "p1")[0]!.state).toBe("undone");
    expect((await undoTurn(log, "p1", "tq1")).ok).toBe(false);

    const again = await redoTurn(log, "p1", "tq1", "tq2");
    expect(again.ok).toBe(true);
    const neat2 = foldNeat(log.entries, "p1");
    expect(neat2).toHaveLength(1);
    expect(neat2[0]!.id).not.toBe(neat[0]!.id);
    expect(foldTurns(log.entries, "p1").find((t) => t.turn === "tq2")!.redoOf).toBe("tq1");
    expect((await redoTurn(log, "p1", "tq2", "tq3")).ok).toBe(false);
    // Done again once: the same undone turn is not done a second time.
    expect((await redoTurn(log, "p1", "tq1", "tq4")).problems[0]!.reason).toContain("done again already");
  });

  test("the neat layer's one tap shows the ink, and the neat drawing again", async () => {
    const log = memoryLog();
    await seed(log);
    await runTurn(log, null, { page: "p1", request: "Tidy", quick: "tidy", turn: "tn1", selection: { strokes: ["tri"] } });
    const id = foldNeat(log.entries, "p1")[0]!.id;
    expect(await setNeatShow(log, "p1", id, "ink")).toBe(true);
    expect(foldNeat(log.entries, "p1")[0]!.show).toBe("ink");
    expect([...coveredInk(foldNeat(log.entries, "p1"))]).toEqual([]);
    expect(await setNeatShow(log, "p1", "nope", "ink")).toBe(false);
    expect(foldChanges(log.entries, "p1").at(-1)!.text).toBe("you showed their ink under a neat drawing");
  });

  test("a section dragged by hand is one turn: its ink copied, the originals hidden, undone in one step", async () => {
    const log = memoryLog();
    await seed(log);
    const out = await act(log, { page: "p1", actions: [{ do: "move", items: ["section:r1"], dx: 120, dy: 0 }], model: "you", turn: "td1" });
    expect(out.ok).toBe(true);
    const v = viewFromEntries(log.entries, "p1");
    expect(v.regions[0]!.rect.x).toBe(710);
    expect(v.strokes.map((s) => s.id)).not.toContain("w1");
    expect(foldChanges(log.entries, "p1").at(-1)!.text).toBe("you moved section 1 to the right");
    await undoTurn(log, "p1", "td1");
    const w = viewFromEntries(log.entries, "p1");
    expect(w.regions[0]!.rect.x).toBe(590);
    expect(w.strokes.map((s) => s.id)).toContain("w1");
  });

  test("a model turn: the change history is in its message; an invalid reply is repaired once; the cost is summed", async () => {
    const log = memoryLog();
    await seed(log);
    await act(log, { page: "p1", actions: [{ do: "move", items: ["section:r1"], dx: 120, dy: 0 }], model: "you", turn: "td2" });
    const seen: string[] = [];
    let call = 0;
    const model: AgentModel = {
      id: "fake",
      async complete(r) {
        call += 1;
        seen.push(r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n---\n"));
        // The first reply names a section that is not there: the reader refuses it and asks once more.
        const text = call === 1 ? '{"actions":[{"do":"move","items":["section:nope"],"dx":-120,"dy":0}' : '{"actions":[{"do":"move","items":["section:r1"],"dx":-120,"dy":0},{"do":"say","text":"Put back."}]}';
        return { text, usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.001 }, model: "fake-1" };
      },
    };
    const out = await runTurn(log, model, { page: "p1", request: "put it back", turn: "tm1" });
    expect(out.ok).toBe(true);
    expect(out.calls).toBe(2);
    expect(out.cost).toEqual({ usd: 0.002, inputTokens: 200, outputTokens: 40 });
    expect(out.say).toEqual(["Put back."]);
    expect(seen[0]).toContain("you moved section 1 right 120 [section:r1]");
    expect(seen[1]).toContain("could not be used");
    expect(viewFromEntries(log.entries, "p1").regions[0]!.rect.x).toBe(590);
    const turn = foldTurns(log.entries, "p1").at(-1)!;
    expect([turn.model, turn.cost?.usd, turn.request]).toEqual(["fake-1", 0.002, "put it back"]);
  });

  test("a model that cannot answer in the contract twice: nothing is written", async () => {
    const log = memoryLog();
    await seed(log);
    const before = log.entries.length;
    const model: AgentModel = { async complete() { return { text: "I would rather chat.", usage: { inputTokens: 5, outputTokens: 5 }, model: "fake" }; } };
    const out = await runTurn(log, model, { page: "p1", request: "tidy", turn: "tm2" });
    expect(out.ok).toBe(false);
    expect(out.calls).toBe(2);
    expect(out.cost?.usd).toBeUndefined();
    expect(log.entries.length).toBe(before);
  });

  test("ask comes back as the turn's question", async () => {
    const log = memoryLog();
    await seed(log);
    const model: AgentModel = { async complete() { return { text: '{"actions":[{"do":"ask","question":"Tidy the drawing or line up the sections?"},{"do":"say","text":"Which first?"}]}', usage: { inputTokens: 1, outputTokens: 1 }, model: "fake" }; } };
    const out = await runTurn(log, model, { page: "p1", request: "make it nicer", turn: "tk1" });
    expect(out.ask).toBe("Tidy the drawing or line up the sections?");
    expect(foldTurns(log.entries, "p1")[0]!.ask).toBe(out.ask!);
  });

  test("quick asks by rule: line up, a section round a selection, and words when there is nothing", async () => {
    const log = memoryLog();
    await seed(log);
    const view = viewFromEntries(log.entries, "p1");
    const refs = selectionRefs(view, { strokes: ["tri", "w1"] });
    expect(refs.some((r) => r.startsWith("group:"))).toBe(true);
    expect(refs).toContain("section:r1");
    expect(quickActions(view, "line-up", { strokes: ["tri", "w1"] })[0]).toMatchObject({ do: "align", how: "top" });
    expect(quickActions(view, "section", { strokes: ["tri"] })[0]).toMatchObject({ do: "makeSection" });
    expect(quickActions(view, "section", undefined)[0]).toMatchObject({ do: "say" });
    const out = await runTurn(log, null, { page: "p1", request: "Make this a section", quick: "section", turn: "ts1", selection: { strokes: ["tri"] } });
    expect(out.ok).toBe(true);
    expect(out.model).toBe("you");
    expect(viewFromEntries(log.entries, "p1").regions).toHaveLength(2);
    const none = await runTurn(log, null, { page: "p1", request: "hello", turn: "tx1" });
    expect(none.ok).toBe(false);
    expect(none.problems[0]!.reason).toContain("no model");
  });
});
