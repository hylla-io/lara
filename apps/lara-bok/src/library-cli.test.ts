import { describe, expect, test } from "bun:test";
import { parseGraph, toJson } from "karta";
import { fakeModel, type FakeStep } from "uttag";
import { deps } from "./cli.test-support.ts";
import { runCli } from "./cli.ts";
import { loadLibrary } from "./library.ts";
import { algebraAnswers, algebraBook, algebraText, judge, topologyAnswers, topologyBook, topologyText } from "./library.test-support.ts";
import { memoryStore } from "./state.ts";
import { runWholeBook } from "./whole-book.ts";

const prices = ["--usd-in", "2", "--usd-cached-in", "0.2", "--usd-out", "8"];
const addAlg = ["library", "add", "alg.md", "--whole-book", "--library", "lib", "--id", "alg", "--title", "Algebra Notes", "--author", "Test", "--licence", "public-domain", "--redistributable"];
const addTop = ["library", "add", "top.md", "--whole-book", "--library", "lib", "--id", "top", "--title", "Topology Notes", "--author", "Test", "--licence", "public-domain", "--redistributable"];

function setup(script: FakeStep[]) {
  const model = fakeModel(script);
  const t = deps(model);
  t.files.set("alg.md", algebraText);
  t.files.set("top.md", topologyText);
  return { ...t, model };
}

describe("lara-bok library", () => {
  test("whole-book add without --yes prints the plan and the estimate and sends nothing", async () => {
    const t = setup([]);
    expect(await runCli([...addAlg, ...prices], t.d)).toBe(0);
    expect(t.lines).toContain("  Pass 2: the concepts of \"Chapter 2. Groups\"");
    expect(t.lines).toContain("Prices: as the reader reported, unverified by you");
    expect(t.lines.at(-1)).toContain("Nothing was sent");
    expect(t.specs).toEqual([]);
    expect(await t.d.store.read("lib/library.json")).toBeNull();
  });

  test("--dry-run runs the plan on a fake model and writes nothing", async () => {
    const t = setup([]);
    expect(await runCli([...addAlg, "--dry-run"], t.d)).toBe(0);
    expect(t.lines.at(-1)).toBe("Dry run with a fake model: 4 calls, each starting with the same book prefix; 0 concepts. Nothing was sent and nothing was written.");
    expect(t.specs).toEqual([]);
    expect(t.model.requests).toHaveLength(0);
    expect(await t.d.store.read("lib/library.json")).toBeNull();
  });

  test("--yes over the cap is refused before any model is made", async () => {
    const t = setup([]);
    expect(await runCli([...addAlg, ...prices, "--max-usd", "0.00001", "--yes"], t.d)).toBe(1);
    expect(t.lines.at(-1)).toContain("refused before any call: the worst case");
    expect(t.specs).toEqual([]);
  });

  test("add, join, report and overrule from the command line", async () => {
    const t = setup([...algebraAnswers, ...topologyAnswers, ...Array.from({ length: 10 }, () => judge)]);
    expect(await runCli([...addAlg, ...prices, "--max-usd", "5", "--yes"], t.d)).toBe(0);
    expect(t.specs[0]).toEqual({ kind: "openai", model: "subq-savant-1.4", baseUrl: "https://api.subq.ai/v1", keyEnv: "SUBQ_API_KEY", sendTemperature: false });
    expect(await runCli([...addTop, ...prices, "--max-usd", "5", "--yes"], t.d)).toBe(0);
    expect((await loadLibrary(t.d.store, "lib")).books.map((b) => b.source.id)).toEqual(["alg", "top"]);
    expect(await t.d.store.read("lib/jobs/alg/whole-calls.jsonl")).not.toBeNull();

    t.lines.length = 0;
    expect(await runCli(["library", "join", "--library", "lib", "--dry-run"], t.d)).toBe(0);
    expect(t.lines).toContain("Dry run: nothing was sent.");
    expect(t.lines.some((l) => l.includes('"Normal" (Algebra Notes, Chapter 2. Groups, 2.2 Normal subgroups, page 2)'))).toBe(true);

    const join = ["library", "join", "--library", "lib", "--model", "test-model", "--max-usd", "5", "--usd-in", "3", "--usd-out", "15"];
    expect(await runCli(join, t.d)).toBe(0);
    expect(t.lines.at(-1)).toContain("Nothing was sent");
    expect(await runCli([...join, "--yes"], t.d)).toBe(0);
    const merged = parseGraph(t.files.get("lib/merged.json")!);
    expect(merged.ok).toBe(true);
    const twoBookConcepts = (): number => JSON.parse(t.files.get("lib/concept-map.json")!).filter((c: { books: unknown[] }) => c.books.length === 2).length;
    // The model's one "same" is under other names, so it waits for a person until one accepts it.
    expect(twoBookConcepts()).toBe(0);
    const eq = (await loadLibrary(t.d.store, "lib")).decisions.find((d) => d.a.concept === "alg/equivalence-relation")!;
    expect(eq.held).toContain("the names differ");
    expect(await runCli(["library", "overrule", eq.id, "--library", "lib", "--verdict", "same", "--reason", "Both are equivalence relations.", "--by", "A Reader"], t.d)).toBe(0);
    expect(twoBookConcepts()).toBe(1);
    expect(await runCli(["library", "overrule", eq.id, "--library", "lib", "--clear"], t.d)).toBe(0);
    expect(twoBookConcepts()).toBe(0);
    expect(t.lines.some((l) => l.startsWith("This join: "))).toBe(true);

    t.lines.length = 0;
    expect(await runCli(["library", "report", "--library", "lib"], t.d)).toBe(0);
    const report = t.lines.join("\n");
    expect(report).toContain("## Kept apart");
    expect(report).toMatch(/- "Normal" in Algebra Notes .* and "Normal" in Topology Notes .*: A normal subgroup and a normal space are unrelated ideas\./u);

    const id = (await loadLibrary(t.d.store, "lib")).decisions[0]!.id;
    expect(await runCli(["library", "overrule", id, "--library", "lib", "--verdict", "a-generalises", "--reason", "Checked by hand.", "--by", "A Reader"], t.d)).toBe(0);
    expect((await loadLibrary(t.d.store, "lib")).overrules).toEqual([{ decision: id, verdict: "one-generalises-the-other", general: "a", reason: "Checked by hand.", by: "A Reader" }]);
    expect(await runCli(["library", "overrule", id, "--library", "lib", "--clear"], t.d)).toBe(0);
    expect((await loadLibrary(t.d.store, "lib")).overrules).toEqual([]);
    expect(await runCli(["library", "overrule", id, "--library", "lib", "--verdict", "maybe"], t.d)).toBe(2);
  });

  test("library add takes a graph file read before", async () => {
    const t = setup([]);
    const g = await runWholeBook({ book: algebraBook, model: fakeModel(algebraAnswers), stateDir: "x", store: memoryStore() });
    t.files.set("alg.json", toJson(g.graph));
    expect(await runCli(["library", "add", "alg.json", "--library", "lib"], t.d)).toBe(0);
    expect(await runCli(["library", "add", "alg.json", "--library", "lib"], t.d)).toBe(1);
    expect(t.lines.at(-1)).toContain("--replace");
    const t2 = await runWholeBook({ book: topologyBook, model: fakeModel(topologyAnswers), stateDir: "y", store: memoryStore() });
    t.files.set("top.json", toJson(t2.graph));
    expect(await runCli(["library", "add", "top.json", "--library", "lib"], t.d)).toBe(0);
    expect(t.lines.at(-1)).toBe('Added "Topology Notes" with 6 concepts. The library holds 2 books.');
  });
});
