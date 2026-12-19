// The plan counts what the run would really ask: a dry run of the run over its call logs. Fake models only.
import { describe, expect, test } from "bun:test";
import { type Ledger, memoryLedger, type Model, ModelError, type Request } from "uttag";
import { runCli } from "../cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { readCalls } from "../calls.ts";
import { memoryStore } from "../state.ts";
import { courseFolder, fakeSavant, fakeSonnet } from "./course.test-support.ts";
import { splitAttempt } from "./pieces.ts";

function deps(models: () => { savant: Model; sonnet: Model }) {
  const files = courseFolder("lib");
  const lines: string[] = [];
  const ledgers = new Map<string, Ledger>();
  const store = memoryStore();
  const d: CliDeps = {
    readText: async (p) => files.get(p) ?? Promise.reject(new Error("no file " + p)),
    writeText: async (p, t) => void files.set(p, t),
    print: (l) => lines.push(l),
    makeModel: () => {
      throw new Error("not used");
    },
    store,
    ledger: (path) => ledgers.get(path) ?? (ledgers.set(path, memoryLedger()), ledgers.get(path)!),
    now: () => 0,
    sleep: async () => {},
    fetch: async () => ({ status: 200, text: async () => "" }),
    makeCourseModels: () => models(),
  };
  return { d, lines, store };
}

const prices = ["--savant-usd-in", "2", "--savant-usd-cached-in", "0.2", "--savant-usd-out", "8", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"];
const task = (r: Request): string => {
  const p = r.messages[0]!.parts[0]!;
  return p.type === "text" ? p.text : "";
};
/** The fake Sonnet, refusing the pieces of one chapter when refuse() says so, and counting the join's calls. */
function sonnetWith(o: { refuse?: (t: string) => boolean; failJoin?: boolean } = {}) {
  const inner = fakeSonnet();
  const joins: Request[] = [];
  const model: Model & { requests: Request[] } = {
    id: "fake-sonnet", requests: inner.requests,
    async complete(r) {
      const t = task(r);
      if (t.startsWith("Pair p1")) {
        // As the run's call cap stops a call before it is sent (run 10: "maxCalls 3853 reached").
        if (o.failJoin === true) throw new ModelError({ kind: "refused-by-limits", message: "maxCalls reached" });
        joins.push(r);
      }
      if (o.refuse?.(t) === true) return { text: "not an answer", usage: { inputTokens: 10, outputTokens: 5 }, model: "fake-sonnet" };
      const a = await inner.complete(r);
      if (!t.includes("This call covers only part")) return a;
      // A careful answer to a part: only the pieces of its sections.
      const listed = new Set([...(/set each piece's section to one of them:\n((?:- .+\n?)+)/u.exec(t)?.[1] ?? "").matchAll(/^- (.+)$/gmu)].map((m) => m[1]!.trim()));
      const v = a.json as { concepts: { title: string; section: string | null }[]; links: { from: string; to: string }[]; problems: { section: string | null }[] };
      const concepts = v.concepts.filter((c) => c.section !== null && listed.has(c.section));
      const titles = new Set(concepts.map((c) => c.title));
      const part = { ...v, concepts, links: v.links.filter((l) => titles.has(l.to)), problems: v.problems.filter((p) => p.section !== null && listed.has(p.section)) };
      return { ...a, text: JSON.stringify(part), json: part };
    },
  };
  return { model, joins };
}
const angles = (t: string): boolean => t.startsWith("Task: turn the reader's notes") && t.includes('the chapter "Chapter 1. Angles"');
const planLine = (out: string, stage: string): string => out.split("\n").find((l) => l.startsWith("  " + stage.padEnd(4) + " sonnet")) ?? "";
const callsOf = (line: string): number => Number(/: (\d+) calls? \(at most (\d+)\)/u.exec(line)?.[1] ?? NaN);

describe("the plan counts what the run would ask", () => {
  test("after a whole run every stage replays: the plan counts 0 calls, and a run then sends none", async () => {
    let sonnet = sonnetWith();
    const t = deps(() => ({ savant: fakeSavant(), sonnet: sonnet.model }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    const out = t.lines.join("\n");
    for (const stage of ["C", "sets", "retag", "D", "E"]) {
      expect(planLine(out, stage)).toContain("counted by a dry run of the run over its call logs: 0 windows not answered in them");
      expect(callsOf(planLine(out, stage))).toBe(0);
    }
    expect(out).toContain("sonnet: 0 calls, at most 0");
    // The dry run wrote nothing into the folder.
    const files = [...t.store.files.keys()].sort();
    sonnet = sonnetWith();
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(sonnet.model.requests).toHaveLength(0);
    expect([...t.store.files.keys()].sort()).toEqual(files);
  });

  test("the games' log is read: a hint that replays is not counted, one whose call was never made is", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: sonnetWith().model }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    // Drop the last hint call from the games' log, as a run stopped before it would leave it.
    const path = "lib/jobs/games-calls.jsonl";
    const lines = readCalls(await t.store.read(path));
    const last = lines.filter((l) => l.type === "intent").at(-1)!;
    t.store.files.set(path, lines.filter((l) => l.id !== last.id).map((l) => JSON.stringify(l) + "\n").join(""));
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    expect(callsOf(planLine(t.lines.join("\n"), "E"))).toBe(1);
  });

  test("pieces recovered after a chapter was refused whole: the join's new pairs are counted, before and after stage B, and the run asks exactly that", async () => {
    // Run 1: Chapter 1 of the trig book is refused, whole and in parts; then its parts are taken out of the log, as a version before parts left it.
    const first = sonnetWith({ refuse: angles });
    const t = deps(() => ({ savant: fakeSavant(), sonnet: first.model }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const path = "lib/jobs/trig/sonnet-calls.jsonl";
    const logged = readCalls(await t.store.read(path));
    const parts = new Set(logged.flatMap((l) => (l.type === "intent" && l.attempt >= splitAttempt(0) ? [l.id] : [])));
    expect(parts.size).toBeGreaterThan(0);
    t.store.files.set(path, logged.filter((l) => !parts.has(l.id)).map((l) => JSON.stringify(l) + "\n").join(""));

    // Stage B has the parts to ask: the plan cannot replay the join, but it no longer counts it as nothing.
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    let out = t.lines.join("\n");
    expect(out).toContain("trig: 1 chapter refused whole, asked again in parts");
    expect(planLine(out, "C")).toContain("the new concepts of trig");
    expect(callsOf(planLine(out, "C"))).toBeGreaterThan(0);

    // Run 2 asks the parts, then stops at the join: stage B is done and its new concepts wait for the join.
    const second = sonnetWith({ failJoin: true });
    const u = { ...t.d, makeCourseModels: () => ({ savant: fakeSavant(), sonnet: second.model }) };
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], u).catch(() => 1)).not.toBe(0);
    expect(second.model.requests.filter((r) => task(r).includes("This call covers only part")).length).toBeGreaterThan(0);
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], u)).toBe(0);
    out = t.lines.join("\n");
    expect(out).not.toContain("asked again in parts");
    const planned = callsOf(planLine(out, "C"));
    expect(planned).toBeGreaterThan(0);

    // Run 3 asks the join exactly as the plan counted.
    const third = sonnetWith();
    const w = { ...t.d, makeCourseModels: () => ({ savant: fakeSavant(), sonnet: third.model }) };
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], w)).toBe(0);
    expect(third.joins).toHaveLength(planned);
  });
});
