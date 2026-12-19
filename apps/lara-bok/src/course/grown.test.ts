// A course that grows: the plan counts only calls not yet answered, and stage D and E logs of a smaller library are set aside.
import { describe, expect, test } from "bun:test";
import { emptyGraph, type Graph } from "karta";
import { type Ledger, memoryLedger, type Model } from "uttag";
import { runCli } from "../cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { memoryStore } from "../state.ts";
import { type CourseFile, loadCourse } from "./course.ts";
import { courseFolder, courseJson, fakeSavant, fakeSonnet, proofSource, savantCutOn, trigSource } from "./course.test-support.ts";
import { coursePlan, planTotals } from "./plan.ts";
import { bookProgress, courseProgress } from "./progress.ts";
import { setAsideIfLibraryGrew } from "./set-aside.ts";

const prices = ["--savant-usd-in", "2", "--savant-usd-cached-in", "0.2", "--savant-usd-out", "8", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"];
const priced = { savant: { input: 2, cachedInput: 0.2, output: 8 }, sonnet: { input: 3, output: 15 } };
const proofs2 = { ...proofSource, id: "proofs2" };

function folder(savant: Model & { requests: unknown[] }) {
  const files = courseFolder("lib");
  const lines: string[] = [];
  const ledgers = new Map<string, Ledger>();
  const store = memoryStore();
  const sonnet = fakeSonnet();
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
    makeCourseModels: () => ({ savant, sonnet }),
  };
  const books = (list: CourseFile["books"]): void => void files.set("lib/course.json", JSON.stringify({ ...courseJson, books: list }));
  return { d, lines, files, store, sonnet, books, readText: d.readText };
}

const trigEntry = courseJson.books[0]!;
const proofEntry = courseJson.books[1]!;

describe("a course whose book list grows", () => {
  test("the plan counts only calls not yet answered: finished books are one line, and a cap that fits the new book alone lets the run go", async () => {
    const savant = fakeSavant();
    const t = folder(savant);
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    t.books([trigEntry, proofEntry, { file: "first-proofs.md", source: proofs2 }]);
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(t.lines).toContain("  A+B  trig: done, no calls");
    expect(t.lines).toContain("  A+B  proofs: done, no calls");
    expect(out).not.toContain("trig: the outline");
    expect(out).toContain("proofs2: the outline");
    expect(out).toContain("Each cap is on the course's total, not on this run's new spend");
    expect(out).toMatch(/This course so far: Savant \d+ calls, \$[\d.]+ real; Sonnet \d+ calls, \$[\d.]+ notional\./u);

    // The worst case of the calls left is far under the worst case of every call; the cap is the course's total.
    const course = await loadCourse("lib", { readText: t.readText });
    const progress = await courseProgress(t.store, "lib", course);
    const left = planTotals(coursePlan(course, { progress }), priced, course).savant.worstUsd!;
    const all = planTotals(coursePlan(course), priced, course).savant.worstUsd!;
    const spent = (await t.d.ledger("lib/course-ledger.jsonl").entries()).reduce((n, e) => n + (e.costUsd ?? e.costEstimateUsd ?? 0), 0);
    expect(spent).toBeGreaterThan(0);
    expect(all).toBeGreaterThan(left + 0.01);
    const tooLittle = (spent + left - 0.001).toFixed(4);
    const enough = (spent + left + 0.001).toFixed(4);
    const before = savant.requests.length;
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", tooLittle, ...prices], t.d)).toBe(1);
    expect(t.lines.at(-1)).toContain("this course has spent, is over the cap");
    expect(savant.requests.length).toBe(before);
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", enough, ...prices], t.d)).toBe(0);
    expect(savant.requests.length).toBeGreaterThan(before);
    // Only the new book was asked: its outline and its two chapters.
    expect(savant.requests.length - before).toBe(3);
    t.lines.length = 0;
    await runCli(["course", "plan", "--library", "lib", ...prices], t.d);
    expect(t.lines.filter((l) => l.endsWith(": done, no calls"))).toHaveLength(3);
    expect(t.lines.join("\n")).toContain("savant: 0 calls, at most 0");
  });

  test("a book stopped part way counts what is left of it, from Savant's own outline", async () => {
    const t = folder(savantCutOn("Angles and Circles"));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(1);
    const course = await loadCourse("lib", { readText: t.readText });
    const trig = await bookProgress(t.store, "lib", course.books[0]!);
    expect(trig).toEqual({
      chapters: 2, outline: { calls: 0, worst: 0 }, chapterNotes: { calls: 2, worst: 4 }, followUps: { calls: 0, worst: 24 }, pieces: { calls: 2, worst: 16 },
      rework: { chapters: [], left: { calls: 0, worst: 0 } }, split: { chapters: [], left: { calls: 0, worst: 0 } }, done: false,
    });
    expect((await bookProgress(t.store, "lib", course.books[1]!)).done).toBe(true);
    const plan = coursePlan(course, { progress: await courseProgress(t.store, "lib", course) });
    expect(plan.find((c) => c.what.startsWith("trig: each chapter"))?.what).toContain("the outline in the call log lists 2 chapters");
    expect(plan.some((c) => c.what.startsWith("trig: the outline"))).toBe(false);
  });

  test("a run after the book list grew sets the curriculum log of the smaller library aside; the problem-set and games logs stay and only changed calls are asked", async () => {
    const t = folder(fakeSavant());
    t.books([trigEntry]);
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const old = t.store.files.get("lib/jobs/curriculum-units-calls.jsonl");
    const oldSets = t.store.files.get("lib/jobs/sets-calls.jsonl");
    const oldGames = t.store.files.get("lib/jobs/games-calls.jsonl");
    expect(old).toBeDefined();
    expect(oldSets).toBeDefined();
    expect(oldGames).toBeDefined();
    t.books([trigEntry, proofEntry]);
    t.lines.length = 0;
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(out).toMatch(/The curriculum call log was written for a smaller library \(pocket-puzzles, practice-olympiad, trig\)|The curriculum call log was written for a smaller library \(trig\)/u);
    expect(out).not.toContain("problem-set call log");
    expect(out).not.toContain("games call log");
    // The two logs grow in place: every line of the smaller library's run is still there, first.
    expect(t.store.files.get("lib/jobs/sets-calls.jsonl")!.startsWith(oldSets!)).toBe(true);
    expect(t.store.files.get("lib/jobs/games-calls.jsonl")!.startsWith(oldGames!)).toBe(true);
    const kept = [...t.store.files.keys()].filter((p) => /^lib\/jobs\/curriculum-units-calls\.[0-9a-z]+\.jsonl$/u.test(p));
    expect(kept).toHaveLength(1);
    expect(t.store.files.get(kept[0]!)).toBe(old!);
    expect(out).toContain("7 units");
  });

  test("a problem-set or games log of the earlier version (keyed by the whole graph) is set aside once, said in one line", async () => {
    const t = folder(fakeSavant());
    const line = (key: string) => JSON.stringify({ v: 1, type: "intent", id: "w0-a0-0", key, window: 0, attempt: 0, requests: 1, estimateUsd: 0 }) + "\n"
      + JSON.stringify({ v: 1, type: "result", id: "w0-a0-0", outcome: "ok", text: "{}", json: {}, usage: { requests: 1, inputTokens: 1, outputTokens: 1 } }) + "\n";
    t.store.files.set("lib/jobs/sets-calls.jsonl", line("sets-0a1b2c3d-99887766@trig"));
    t.store.files.set("lib/jobs/games-calls.jsonl", line("games-b31e97db@trig"));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(out).toContain("The problem-set call log was written by an earlier version of this stage; it was set aside as sets-calls.0a1b2c3d.jsonl and its calls are asked again.");
    expect(out).toContain("The games call log was written by an earlier version of this stage; it was set aside as games-calls.b31e97db.jsonl and its calls are asked again.");
    expect(t.store.files.get("lib/jobs/sets-calls.0a1b2c3d.jsonl")).toBe(line("sets-0a1b2c3d-99887766@trig"));
  });
});

describe("setting aside a log of a smaller library", () => {
  const graph = (...ids: string[]): Graph => ({ ...emptyGraph(), sources: ids.map((id) => ({ ...trigSource, id })) });
  const intent = (key: string) => JSON.stringify({ v: 1, type: "intent", id: "w0-a0-0", key, window: 0, attempt: 0, requests: 1, estimateUsd: 0.1 });
  const ok = (text: string) => JSON.stringify({ v: 1, type: "result", id: "w0-a0-0", outcome: "ok", text, json: null, usage: { requests: 1, inputTokens: 1, outputTokens: 1 } });
  const log = (key: string, text: string) => intent(key) + "\n" + ok(text) + "\n";
  const answer = (...ids: string[]) => JSON.stringify({ tracks: [{ id: "t", units: [{ title: "u", concepts: ids, readings: [], problems: [] }] }] });
  async function tryIt(text: string, g: Graph, key = "curriculum-ffff0000@proofs+trig", base = "curriculum-ffff0000") {
    const store = memoryStore();
    store.files.set("j/curriculum-calls.jsonl", text);
    const said: string[] = [];
    const to = await setAsideIfLibraryGrew({ store, path: "j/curriculum-calls.jsonl", key, base, graph: g, say: (l) => void said.push(l), what: "curriculum" });
    return { to, said, files: store.files };
  }

  test("an old log whose key predates sources: its ids show a smaller library, so it is renamed with its fingerprint", async () => {
    const text = log("curriculum-aaaa1111", answer("trig/radian", "trig/unit-circle"));
    const r = await tryIt(text, graph("trig", "proofs"));
    expect(r.to).toBe("j/curriculum-calls.aaaa1111.jsonl");
    expect(r.files.get("j/curriculum-calls.aaaa1111.jsonl")).toBe(text);
    expect(r.files.has("j/curriculum-calls.jsonl")).toBe(false);
    expect(r.said).toEqual(["The curriculum call log was written for a smaller library (trig); the library now adds proofs; the log was set aside as curriculum-calls.aaaa1111.jsonl and its calls are asked again."]);
  });

  test("a key that names its sources is read from the key; a name already taken gets a number, nothing is overwritten", async () => {
    const store = memoryStore();
    const text = log("curriculum-bbbb2222@trig", answer());
    store.files.set("j/curriculum-calls.jsonl", text);
    store.files.set("j/curriculum-calls.bbbb2222.jsonl", "older");
    const to = await setAsideIfLibraryGrew({ store, path: "j/curriculum-calls.jsonl", key: "curriculum-ffff0000@proofs+trig", base: "curriculum-ffff0000", graph: graph("trig", "proofs"), say: () => {}, what: "curriculum" });
    expect(to).toBe("j/curriculum-calls.bbbb2222-2.jsonl");
    expect(store.files.get("j/curriculum-calls.bbbb2222.jsonl")).toBe("older");
  });

  test("any other mismatch stays where it is: same sources, a source gone, a mix of keys, or settings that differ", async () => {
    expect((await tryIt(log("curriculum-aaaa1111", answer("trig/radian")), graph("trig"), "curriculum-ffff0000@trig")).to).toBeUndefined();
    expect((await tryIt(log("curriculum-aaaa1111", answer("trig/radian", "gone/x")), graph("trig", "proofs"))).to).toBeUndefined();
    expect((await tryIt(log("curriculum-aaaa1111@trig+gone", answer()), graph("trig", "proofs"))).to).toBeUndefined();
    expect((await tryIt(log("curriculum-aaaa1111", answer()), graph("trig", "proofs"))).to).toBeUndefined();
    const mixed = log("curriculum-aaaa1111@trig", answer()) + log("curriculum-ffff0000@proofs+trig", answer());
    const r = await tryIt(mixed, graph("trig", "proofs"));
    expect(r.to).toBeUndefined();
    expect(r.files.get("j/curriculum-calls.jsonl")).toBe(mixed);
    const store = memoryStore();
    store.files.set("j/sets-calls.jsonl", log("sets-aaaa-s1@trig", answer()));
    expect(await setAsideIfLibraryGrew({ store, path: "j/sets-calls.jsonl", key: "sets-bbbb-s2@proofs+trig", base: "sets-bbbb", graph: graph("trig", "proofs"), say: () => {}, what: "problem-set", settings: "s2" })).toBeUndefined();
  });
});
