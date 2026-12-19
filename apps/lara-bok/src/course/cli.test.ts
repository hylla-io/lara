import { describe, expect, test } from "bun:test";
import { type Ledger, memoryLedger, type Model } from "uttag";
import { runCli } from "../cli.ts";
import { COURSE_USAGE } from "./cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { memoryStore } from "../state.ts";
import { courseFolder, fakeSavant, fakeSonnet, savantCutOn } from "./course.test-support.ts";

function deps(models?: () => { savant: Model; sonnet: Model }) {
  const files = courseFolder("lib");
  const lines: string[] = [];
  const ledgers = new Map<string, Ledger>();
  let made = 0;
  const asked: { sonnet: string; callTimeoutMs: number }[] = [];
  const slept: number[] = [];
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
    sleep: async (ms) => void slept.push(ms),
    fetch: async () => ({ status: 200, text: async () => "" }),
    ...(models ? { makeCourseModels: (o: { sonnet: string; callTimeoutMs: number }) => (made++, asked.push(o), models()) } : {}),
  };
  return { d, lines, ledgers, store, made: () => made, asked, slept };
}

const prices = ["--savant-usd-in", "2", "--savant-usd-cached-in", "0.2", "--savant-usd-out", "8", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"];

describe("course plan and course run", () => {
  test("plan lists every call per stage and model with its cost, and sends nothing", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    expect(t.made()).toBe(0);
    const out = t.lines.join("\n");
    for (const what of ["trig: the outline", "trig: each chapter of the book's own outline (about 2 chapters, guessed from headings; the run uses the book's own outline)", "proofs: each chapter of the book's own outline", "trig: pieces of 2 chapters", "the library join", "Practice Olympiad: tags of 3 problems",
      "Pocket Puzzles: tags of 2 problems", "the curriculum", "spot-the-wrong-step games", "hints for 3 olympiad problems of the week"])
      expect(out).toContain(what);
    expect(out).toMatch(/A    savant trig: the outline: 1 call \(at most 2\), each about \d+ tokens in \+ \d+ of book \(cached after the book's first call\)/u);
    expect(out).toContain("Prices: as given by the flags; this code states none as fact.");
    expect(out).not.toContain("trig: Chapter 1. Angles");
    expect(t.lines.at(-1)).toBe("Nothing was sent.");
  });

  test("plan prints Savant's real dollars and Sonnet's notional dollars apart, with their two caps", async () => {
    const t = deps();
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(out).toMatch(/  savant: \d+ calls, at most \d+; about \$[\d.]+, at most \$[\d.]+ in real dollars, capped by --yes-spend-up-to/u);
    expect(out).toMatch(/  sonnet: \d+ calls, at most \d+; about \$[\d.]+, at most \$[\d.]+ notional \(a Claude Code subscription\), capped by --sonnet-notional-cap \(default \$50\)/u);
    expect(COURSE_USAGE.join("\n")).toContain("--sonnet-notional-cap");
    expect(COURSE_USAGE.join("\n")).toContain("notional");
    expect(COURSE_USAGE.join("\n")).toContain("--max-chapters");
  });

  test("without prices the plan says the cost is unknown", async () => {
    const t = deps();
    expect(await runCli(["course", "plan", "--library", "lib"], t.d)).toBe(0);
    expect(t.lines.join("\n")).toContain("unknown (no prices given)");
  });

  test("run refuses without --yes-spend-up-to and sends nothing", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", ...prices], t.d)).toBe(2);
    expect(t.made()).toBe(0);
    expect(t.lines[0]).toContain("needs --yes-spend-up-to");
  });

  test("run refuses an expected cost over the cap before any call", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "0.0001", ...prices], t.d)).toBe(1);
    expect(t.made()).toBe(0);
    expect(t.lines.at(-1)).toContain("is over the cap");
    expect(t.lines.at(-1)).toContain("Savant's worst case");
    expect(t.lines.at(-1)).toContain("--yes-spend-up-to");
  });

  test("run refuses a Sonnet notional worst case over --sonnet-notional-cap before any call", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", "--sonnet-notional-cap", "0.0001", ...prices], t.d)).toBe(1);
    expect(t.made()).toBe(0);
    expect(t.lines.at(-1)).toContain("Sonnet's notional worst case");
    expect(t.lines.at(-1)).toContain("--sonnet-notional-cap");
  });

  test("run stops when a book's outline has more chapters than --max-chapters, saying so", async () => {
    const savant = fakeSavant();
    const t = deps(() => ({ savant, sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", "--max-chapters", "1", ...prices], t.d)).toBe(1);
    expect(t.lines.at(-1)).toContain("lists 2 chapters, more than the bound of 1");
    expect(savant.requests).toHaveLength(1);
  });

  test("run spends Savant through its ledger and Sonnet through a notional one, under the caps, and a second run pays for nothing", async () => {
    const savant = fakeSavant();
    const sonnet = fakeSonnet();
    const t = deps(() => ({ savant, sonnet }));
    const args = ["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices];
    expect(await runCli(args, t.d)).toBe(0);
    const calls = savant.requests.length + sonnet.requests.length;
    expect((await t.ledgers.get("lib/course-ledger.jsonl")!.entries()).length).toBe(savant.requests.length);
    expect((await t.ledgers.get("lib/course-sonnet-ledger.jsonl")!.entries()).length).toBe(sonnet.requests.length);
    expect(t.lines.join("\n")).toContain("6 units");
    expect(await t.store.read("lib/curriculum.json")).not.toBeNull();
    expect(await runCli(args, t.d)).toBe(0);
    expect(savant.requests.length + sonnet.requests.length).toBe(calls);
  });

  test("run gives Savant a per-call limit: --call-timeout-seconds, 1200 by default", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(t.asked.map((o) => o.callTimeoutMs)).toEqual([1_200_000]);
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", "--call-timeout-seconds", "1800", ...prices], t.d)).toBe(0);
    expect(t.asked.map((o) => o.callTimeoutMs)).toEqual([1_200_000, 1_800_000]);
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", "--call-timeout-seconds", "0", ...prices], t.d)).not.toBe(0);
    expect(t.asked).toHaveLength(2);
    expect(COURSE_USAGE.join("\n")).toContain("--call-timeout-seconds");
  });

  test("an unreachable Savant call is tried three times, 30 seconds apart, each in the ledger; then its book stops and the run goes on", async () => {
    const savant = savantCutOn("Angles and Circles");
    const t = deps(() => ({ savant, sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(1);
    expect(t.slept).toEqual([30_000, 30_000]);
    const failed = (await t.ledgers.get("lib/course-ledger.jsonl")!.entries()).filter((e) => e.outcome === "unreachable");
    expect(failed).toHaveLength(3);
    expect(new Set(failed.map((e) => e.tag)).size).toBe(1);
    expect(failed.every((e) => (e.costEstimateUsd ?? 0) > 0)).toBe(true);
    const out = t.lines.join("\n");
    expect(out).toContain("lara-bok: a Savant call could not reach the endpoint (attempt 1 of 3); trying again in 30 seconds.");
    expect(out).toContain("lara-bok: a Savant call could not reach the endpoint (attempt 2 of 3); trying again in 30 seconds.");
    expect(out).toContain("Stages A and B: First Proofs");
    expect(out).toMatch(/Wrote \d+ concepts/u);
    expect(t.lines.at(-1)).toBe("1 book stopped on a Savant call that could not reach the endpoint after 3 attempts: Angles and Circles. Their finished answers are kept; the course above is without them. Run again with --retry-lost to ask those calls again.");
    // The failed call is not sent again without --retry-lost; with it, it is.
    const before = savant.requests.length;
    await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d).catch(() => 1);
    expect(savant.requests.length).toBe(before);
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", "--retry-lost", ...prices], t.d)).toBe(1);
    expect(savant.requests.length).toBeGreaterThan(before);
  });

  test("after a run the plan counts stage C from the library and stage D from merged.json, not by guess", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(out).toMatch(/D    sonnet the curriculum: 0 of 2 parts left, one call a part of a track \(at most 120 concepts\), counted from the graph in merged\.json: 7 concepts in 2 tracks; 2 answered in the call log: 0 calls/u);
    expect(out).toContain("the library join, about 0 batches of up to 6 pairs (an estimate: 1 of 1 pairs of books already judged");
  });

  test("run --from D builds the curriculum and games on the library as it is: no Savant call, only the Sonnet prices", async () => {
    const sonnet = fakeSonnet();
    const t = deps(() => ({ savant: fakeSavant(), sonnet }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    // The curriculum of before is gone; the rest of the folder stays.
    t.store.files.delete("lib/jobs/curriculum-units-calls.jsonl");
    const before = sonnet.requests.length;
    const savant = savantCutOn("Angles and Circles");
    const u = { ...t, d: { ...t.d, makeCourseModels: () => ({ savant: { id: "no-savant", complete: async () => Promise.reject(new Error("Savant must not be called")) }, sonnet }) } };
    t.lines.length = 0;
    expect(await runCli(["course", "run", "--library", "lib", "--from", "D", "--yes-spend-up-to", "1", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"], u.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(out).toContain("Stages A to C skipped (--from D): the library as the last run left it, 2 books");
    expect(out).toContain("stages A to C skipped (--from D)");
    // Only the two parts of stage D were asked; stage E replayed.
    expect(sonnet.requests.length - before).toBe(2);
    expect(savant.requests).toHaveLength(0);
    expect(out).toContain("6 units");
    expect(await runCli(["course", "run", "--library", "lib", "--from", "E", "--yes-spend-up-to", "1", ...prices], u.d)).not.toBe(0);
  });

  test("plan-curriculum reads merged.json and lists every stage D call with its tokens, sending nothing", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "plan-curriculum", "--library", "lib"], t.d)).toBe(1);
    expect(t.lines.at(-1)).toContain("is not there or does not read");
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    t.lines.length = 0;
    expect(await runCli(["course", "plan-curriculum", "--library", "lib", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"], t.d)).toBe(0);
    const out = t.lines.join("\n");
    expect(out).toContain("Angles and Circles / Chapter 1. Angles -> trigonometry: the book's title \"Angles and Circles\" names trigonometry");
    expect(out).toMatch(/  trigonometry part 1 of 1: 4 concepts, about \d+ tokens in, \d+ out/u);
    expect(out).toMatch(/Total: 2 calls, about [\d,]+ tokens in and [\d,]+ out; \$[\d.]+ at \$3\/M in and \$15\/M out/u);
    expect(out).toContain("Already answered in the call log: 2 of 2; a run asks 0.");
    expect(t.lines.at(-1)).toBe("Nothing was sent.");
  });
});
