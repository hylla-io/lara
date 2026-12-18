import { describe, expect, test } from "bun:test";
import { type Ledger, memoryLedger, type Model } from "uttag";
import { runCli } from "../cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { memoryStore } from "../state.ts";
import { courseFolder, fakeSavant, fakeSonnet } from "./course.test-support.ts";

function deps(models?: () => { savant: Model; sonnet: Model }) {
  const files = courseFolder("lib");
  const lines: string[] = [];
  const ledgers = new Map<string, Ledger>();
  let made = 0;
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
    fetch: async () => ({ status: 200, text: async () => "" }),
    ...(models ? { makeCourseModels: () => (made++, models()) } : {}),
  };
  return { d, lines, ledgers, store, made: () => made };
}

const prices = ["--savant-usd-in", "2", "--savant-usd-cached-in", "0.2", "--savant-usd-out", "8", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"];

describe("course plan and course run", () => {
  test("plan lists every call per stage and model with its cost, and sends nothing", async () => {
    const t = deps(() => ({ savant: fakeSavant(), sonnet: fakeSonnet() }));
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    expect(t.made()).toBe(0);
    const out = t.lines.join("\n");
    for (const what of ["trig: the outline", "trig: Chapter 1. Angles", "proofs: Chapter 2. Induction", "trig: pieces of 2 chapters", "the library join", "Practice Olympiad: tags of 3 problems",
      "Pocket Puzzles: tags of 2 problems", "the curriculum", "spot-the-wrong-step games", "hints for 3 olympiad problems of the week"])
      expect(out).toContain(what);
    expect(out).toMatch(/A    savant trig: the outline: 1 call \(at most 2\), each about \d+ tokens in \+ \d+ of book \(cached after the book's first call\)/u);
    expect(out).toContain("Prices: as given by the flags; this code states none as fact.");
    expect(t.lines.at(-1)).toBe("Nothing was sent.");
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
  });

  test("run spends through one ledger under the cap, and a second run pays for nothing", async () => {
    const savant = fakeSavant();
    const sonnet = fakeSonnet();
    const t = deps(() => ({ savant, sonnet }));
    const args = ["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices];
    expect(await runCli(args, t.d)).toBe(0);
    const calls = savant.requests.length + sonnet.requests.length;
    const ledger = t.ledgers.get("lib/course-ledger.jsonl")!;
    expect((await ledger.entries()).length).toBe(calls);
    expect(t.lines.join("\n")).toContain("6 units");
    expect(await t.store.read("lib/curriculum.json")).not.toBeNull();
    expect(await runCli(args, t.d)).toBe(0);
    expect(savant.requests.length + sonnet.requests.length).toBe(calls);
  });
});
