import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { emptyGraph, type Graph, parseGraph, toJson } from "karta";
import { memoryStore, type StateStore } from "../state.ts";
import type { SourceRecord } from "../openstax/source-items.ts";
import { CREDIT_BACKUP, creditCourse, creditGraph, creditOf, creditOfRecord, sourceFileOf } from "./credit.ts";
import { runCli } from "../cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { courseJson, olympiadSource, proofSource, trigSource } from "./course.test-support.ts";

/** A made-up licence record, shaped as lara-bok openstax convert writes one. */
const record: SourceRecord = {
  title: "Angles and Circles", slug: "angles-and-circles", publisher: "Test Press", repository: "https://example.org/repo", commit: "abc", collection: "collections/x.xml",
  licenceName: "Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International", licenceUrl: "http://creativecommons.org/licenses/by-nc-sa/4.0/", licence: "cc-by-nc-sa",
  attribution: "made up", changes: "Converted to text with LaTeX.", retrieved: "2026-01-01",
};

function builtGraph(): Graph {
  const g = emptyGraph();
  g.sources = [trigSource, proofSource, olympiadSource];
  g.concepts = [{ id: "trig/radian", title: "Radian", kind: "definition", one_line: "Arc over radius.", short: "Arc length over radius.", deep: [], spans: [{ source: "trig" }], evidence: "source" }];
  return g;
}

/** A course folder in memory whose first book has a licence record beside its items file. */
function folder(over: { record?: boolean } = {}): { files: Map<string, string>; store: StateStore; writes: string[] } {
  const course = { ...courseJson, books: courseJson.books.map((b, i) => (i === 0 ? { ...b, statementsFrom: "web/angles.items.json" } : b)) };
  const files = new Map<string, string>([[join("lib", "course.json"), JSON.stringify(course)]]);
  files.set(join("lib", "web/angles.items.json"), JSON.stringify({ format: "lara-bok-source-items", version: 1, style: "calculus", source: record, items: [] }));
  if (over.record !== false) files.set(join("lib", sourceFileOf("web/angles.items.json")), JSON.stringify(record));
  const inner = memoryStore();
  const writes: string[] = [];
  const store: StateStore = { ...inner, write: async (p, t) => (writes.push(p), inner.write(p, t)) };
  return { files, store, writes };
}
const readText = (files: Map<string, string>) => async (p: string): Promise<string> => files.get(p) ?? Promise.reject(new Error("no file " + p));

describe("a book's credit", () => {
  test("from a licence record: the licence's name and address (https), the book's address, publisher and changes", () => {
    expect(creditOfRecord(record)).toEqual({
      licenceName: record.licenceName, licenceUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/", url: "https://openstax.org/details/books/angles-and-circles",
      publisher: "Test Press", changes: "Converted to text with LaTeX.",
    });
  });

  test("course.json's own fields win over the record, a set's link is its address, and nothing is invented", () => {
    expect(creditOf({ ...trigSource, url: "https://example.org/mine" }, record).url).toBe("https://example.org/mine");
    expect(creditOf(olympiadSource, undefined, "https://example.org/po")).toEqual({ url: "https://example.org/po" });
    // A licence not recorded stays so: no name, no address.
    expect(creditOf(proofSource, undefined)).toEqual({});
  });

  test("the graph's sources take the credit; nothing else changes, and a second pass changes nothing", () => {
    const g = builtGraph();
    const credits = new Map([["trig", creditOfRecord(record)], ["practice-olympiad", { url: "https://example.org/po" }]]);
    const once = creditGraph(g, credits);
    expect(once.changed).toEqual(["trig", "practice-olympiad"]);
    expect({ ...once.graph, sources: [] }).toEqual({ ...g, sources: [] });
    expect(once.graph.sources[0]).toEqual({ ...trigSource, ...creditOfRecord(record) });
    expect(once.graph.sources[1]).toBe(g.sources[1]!);
    expect(once.graph.sources[2]!.licence).toBe("unknown");
    const twice = creditGraph(once.graph, credits);
    expect(twice.changed).toEqual([]);
    expect(twice.graph).toBe(once.graph);
    // karta reads the fields back.
    expect(parseGraph(toJson(once.graph)).ok).toBe(true);
  });
});

describe("lara-bok course credit", () => {
  test("writes the credit into course-graph.json with a backup, changes nothing else, and is idempotent", async () => {
    const f = folder();
    const before = toJson(builtGraph());
    await f.store.write(join("lib", "course-graph.json"), before);
    f.writes.length = 0;
    const r = await creditCourse("lib", { readText: readText(f.files), store: f.store });
    expect(r.changed).toEqual(["trig", "practice-olympiad"]);
    expect(f.writes).toEqual([join("lib", CREDIT_BACKUP), join("lib", "course-graph.json")]);
    expect(await f.store.read(join("lib", CREDIT_BACKUP))).toBe(before);
    const after = JSON.parse((await f.store.read(join("lib", "course-graph.json")))!) as Graph;
    expect({ ...after, sources: [] }).toEqual({ ...JSON.parse(before), sources: [] });
    expect(after.sources.find((s) => s.id === "trig")).toMatchObject({ licenceName: record.licenceName, url: "https://openstax.org/details/books/angles-and-circles", changes: "Converted to text with LaTeX." });
    expect(after.sources.find((s) => s.id === "practice-olympiad")).toMatchObject({ url: "https://example.org/practice-olympiad", licence: "unknown" });
    f.writes.length = 0;
    const again = await creditCourse("lib", { readText: readText(f.files), store: f.store });
    expect(again.changed).toEqual([]);
    expect(f.writes).toEqual([]);
  });

  test("with no .source.json beside the items file, the items file's record is read", async () => {
    const f = folder({ record: false });
    await f.store.write(join("lib", "course-graph.json"), toJson(builtGraph()));
    const r = await creditCourse("lib", { readText: readText(f.files), store: f.store });
    expect(r.credits.get("trig")?.licenceUrl).toBe("https://creativecommons.org/licenses/by-nc-sa/4.0/");
  });

  test("a course not built yet is refused, and nothing is written", async () => {
    const f = folder();
    await expect(creditCourse("lib", { readText: readText(f.files), store: f.store })).rejects.toThrow("build the course first");
    expect(f.writes).toEqual([]);
  });

  test("the command says what it wrote and what is not recorded, and sends nothing", async () => {
    const f = folder();
    await f.store.write(join("lib", "course-graph.json"), toJson(builtGraph()));
    const lines: string[] = [];
    const d = { readText: readText(f.files), writeText: async () => undefined, print: (l: string) => void lines.push(l), store: f.store, now: () => 0,
      makeModel: () => { throw new Error("no model"); }, ledger: () => { throw new Error("no ledger"); }, fetch: async () => { throw new Error("no network"); } } as unknown as CliDeps;
    expect(await runCli(["course", "credit", "--library", "lib"], d)).toBe(0);
    expect(lines).toContain("trig: written");
    expect(lines).toContain("proofs: as it was; not recorded: licenceName, licenceUrl, url, publisher, changes");
    expect(lines.at(-1)).toBe("Nothing was sent.");
    lines.length = 0;
    expect(await runCli(["course", "credit", "--library", "lib"], d)).toBe(0);
    expect(lines).toContain("Nothing to change: every credit was already in the graph.");
  });
});
