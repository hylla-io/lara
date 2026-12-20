// The statement repair: thin statements posed again from the book, in their own logs, with no other stage asking again. Fake models only.
import { describe, expect, test } from "bun:test";
import { readGraph, type Graph } from "karta";
import { type Ledger, memoryLedger, type Model, type Request } from "uttag";
import { runCli } from "../cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { SeenGrams } from "../seen.ts";
import { memoryStore } from "../state.ts";
import { courseFolder, courseJson, fakeSavant, fakeSonnet, json } from "./course.test-support.ts";
import { checkStatements, type StatementTarget, statementTargets, STATEMENTS_SAVANT_TAG, STATEMENTS_TAG } from "./statements.ts";
import { SECTION_STATEMENTS_SAVANT_TAG, SECTION_STATEMENTS_TAG } from "./statements-sections.ts";

const prices = ["--savant-usd-in", "2", "--savant-usd-cached-in", "0.2", "--savant-usd-out", "8", "--sonnet-usd-in", "3", "--sonnet-usd-out", "15"];
const lastText = (r: Request): string => {
  const p = r.messages.at(-1)!.parts.at(-1)!;
  return p.type === "text" ? p.text : "";
};
const firstTask = (r: Request): string => {
  const p = r.messages[0]!.parts[0]!;
  return p.type === "text" ? p.text : "";
};

/** Savant's new notes: each listed exercise with its whole statement in LaTeX. */
const STATEMENTS: Record<string, string> = {
  "Chapter 2. Identities/2.1": "Given $\\sin t = \\tfrac{3}{5}$ with $0 < t < \\tfrac{\\pi}{2}$, find $\\cos t$.",
  "Chapter 2. Identities/2.2": "Show that $1 + \\tan^2 t = \\sec^2 t$ wherever $\\cos t \\neq 0$.",
  "Chapter 2. Induction/2.1": "Show by induction that $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$ for each $n \\ge 1$.",
  "Chapter 2. Induction/2.2": "Show by induction that $3 \\mid 4^n - 1$ for each $n \\ge 1$.",
};

/** The fake Savant, answering the repair's question from STATEMENTS; every other question as fakeSavant. */
function savantWithStatements(): Model & { requests: Request[] } {
  const inner = fakeSavant();
  const requests: Request[] = [];
  return {
    id: "fake-savant", requests,
    async complete(r) {
      requests.push(r);
      const q = lastText(r);
      const m = /^For the chapter "([^"]+)", give the statement of each exercise/u.exec(q);
      if (m === null) return inner.complete(r);
      const numbers = [...q.matchAll(/^- (.+?)(?: \(section [^)]*\))?$/gmu)].map((x) => x[1]!.trim());
      const text = numbers.map((n) => "Exercise " + n + " (section Exercises 2): " + (STATEMENTS[m[1] + "/" + n] ?? "not in this chapter.")).join("\n");
      return { text, usage: { inputTokens: 10, outputTokens: 5 }, model: "fake-savant" };
    },
  };
}

/** The fake Sonnet, rewriting each listed exercise from the new notes (null for those in drop); every other task as fakeSonnet. */
function sonnetWithRewrites(drop: ReadonlySet<string> = new Set()): Model & { requests: Request[] } {
  const inner = fakeSonnet();
  const requests: Request[] = [];
  return {
    id: "fake-sonnet", requests,
    async complete(r) {
      requests.push(r);
      const t = firstTask(r);
      if (!t.startsWith("Task: rewrite the statement of each exercise below")) return inner.complete(r);
      const chapter = /the chapter "([^"]+)"/u.exec(t)![1]!;
      const listed = /The exercises, with the statements they have now:\n\n((?:- .+\n?)+)/u.exec(t)![1]!;
      const rows = [...listed.matchAll(/^- (p\d+): exercise ([^,:]+)/gmu)].map((x) => ({ ref: x[1]!, n: x[2]! }));
      return json({ statements: rows.map(({ ref, n }) => ({ ref, statement: drop.has(n) ? null : STATEMENTS[chapter + "/" + n] ?? null })) });
    },
  };
}

/** A model that must not be called. */
const never: Model & { requests: Request[] } = {
  id: "never", requests: [],
  async complete(r) {
    never.requests.push(r);
    throw new Error("no call was expected: " + (r.tag ?? ""));
  },
};

function deps(files = courseFolder("lib")) {
  const lines: string[] = [];
  const ledgers = new Map<string, Ledger>();
  const store = memoryStore();
  let models: () => { savant: Model; sonnet: Model } = () => ({ savant: fakeSavant(), sonnet: fakeSonnet() });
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
  return { d, lines, store, files, use: (m: () => { savant: Model; sonnet: Model }) => void (models = m) };
}

const planLine = (out: string, stage: string, model: string): string[] => out.split("\n").filter((l) => l.startsWith("  " + stage.padEnd(4) + " " + model));
const callsOf = (line: string): number => Number(/: (\d+) calls? \(at most (\d+)\)/u.exec(line)?.[1] ?? NaN);
const worstOf = (line: string): number => Number(/: (\d+) calls? \(at most (\d+)\)/u.exec(line)?.[2] ?? NaN);
const sum = (lines: string[], f: (l: string) => number): number => lines.reduce((n, l) => n + f(l), 0);
const tagged = (m: { requests: Request[] }, tag: string): number => m.requests.filter((r) => (r.tag ?? "").startsWith(tag + "#")).length;
const graphOf = async (store: { read(p: string): Promise<string | null> }, path: string): Promise<Graph> => {
  const g = readGraph(JSON.parse((await store.read(path))!));
  if (!g.ok) throw new Error("not a graph");
  return g.value;
};
const statementOf = (g: Graph, number: string): string =>
  g.problems.map((p) => (p.statement[0]?.kind === "text" ? p.statement[0].text : "")).find((s) => s.startsWith("Exercise " + number + ":"))!;

describe("statementTargets", () => {
  test("only the problems that name their exercise, by chapter, with the number stage B printed", () => {
    const p = (id: string, text: string, section?: string) => ({
      id, statement: [{ kind: "text" as const, text }], concepts: [], difficulty: 2, answer: { kind: "free" as const, value: "", check: { method: "person" as const } }, hints: [], solution: [],
      span: { source: "b", chapter: "Chapter 1", ...(section !== undefined ? { section } : {}) },
    });
    const graph = { sources: [], concepts: [], edges: [], problems: [
      p("b/p1", "Exercise Try It #2: Evaluate the limit of a polynomial algebraically.", "1.2 Limits"),
      p("b/p2", "Exercise 3: Evaluate $\\lim_{x\\to 2} (x^2+1)$."),
      p("b/p3", "Find a limit."),
    ] } as unknown as Graph;
    const found = statementTargets(graph, [{ index: 4, label: "Chapter 1", problems: ["b/p1", "b/p2", "b/p3"] }]);
    expect(found).toHaveLength(1);
    expect(found[0]!.chapter.index).toBe(4);
    // b/p3 has no "Exercise n:" label: no number to ask the book for.
    expect(found[0]!.targets).toEqual([{ id: "b/p1", number: "Try It #2", text: "Exercise Try It #2: Evaluate the limit of a polynomial algebraically.", section: "1.2 Limits" }]);
  });
});

describe("checkStatements", () => {
  const asked: StatementTarget[] = ["1", "2", "3"].map((n) => ({ id: "b/" + n, number: n, text: "Exercise " + n + ": Solve the equation." }));
  const notes = "Exercise 1: solve $x^2 = 4$. Exercise 2: solve $2x + 1 = 7$. Exercise 3: solve $x^3 = 8$.";
  const book = "In this exercise you are asked to solve the quadratic equation that appears in the margin of the page with care.";
  const seen = new SeenGrams(8);
  seen.add(book);
  // Each row: what the rewrite gives for exercise 1, whether the book may be shared, and what becomes of it.
  const rows: [string, string | null, boolean, "fixed" | "left"][] = [
    ["a posed statement is taken", "Solve $x^2 = 4$ over the reals.", false, "fixed"],
    ["a statement still thin is left", "Solve the equation.", false, "left"],
    ["null is left, with no fault", null, false, "left"],
    ["copied past the limit from a book that may not be shared is left", "You are asked to solve the quadratic equation that appears in the margin: $x^2 = 4$.", false, "left"],
    ["the same words from a book that may be shared are kept", "You are asked to solve the quadratic equation that appears in the margin: $x^2 = 4$.", true, "fixed"],
  ];
  for (const [name, statement, mayShare, fate] of rows)
    test(name, () => {
      const r = checkStatements({ statements: [{ ref: "p1", statement }, { ref: "p2", statement: "Solve $2x + 1 = 7$." }, { ref: "p3", statement: "Solve $x^3 = 8$." }] }, asked,
        { mayShare, notes, maxQuotedWords: 8, seen });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(fate === "fixed" ? r.value.fixed.has("b/1") : r.value.left.has("b/1")).toBe(true);
      expect(r.value.fixed.get("b/2")).toBe("Solve $2x + 1 = 7$.");
    });

  test("a number the notes do not print is left; one not asked is a fault; more than half failing refuses the reply", () => {
    const without2 = "Exercise 1: solve $x^3 = 8$. Exercise 3: solve $y^3 = 1$.";
    const one = checkStatements({ statements: [{ ref: "p1", statement: "Solve $x^2 = 4$." }, { ref: "p2", statement: "Solve $2x + 1 = 7$." }, { ref: "p9", statement: "Solve $x = 1$." }] },
      asked, { mayShare: true, notes: without2, maxQuotedWords: 8 });
    expect(one.ok).toBe(false);
    const two = checkStatements({ statements: [{ ref: "p1", statement: "Solve $x^2 = 4$." }, { ref: "p2", statement: "Solve $2x + 1 = 7$." }, { ref: "p3", statement: "Solve $x^3 = 8$." }] },
      asked, { mayShare: true, notes: without2, maxQuotedWords: 8 });
    expect(two.ok).toBe(true);
    if (two.ok) expect([...two.value.left.keys()]).toEqual(["b/2"]);
    expect(checkStatements({ statements: "no" }, asked, { mayShare: true, notes, maxQuotedWords: 8 }).ok).toBe(false);
  });

  test("books number exercises again in each section: two exercises 1 of one chapter are told apart by their refs", () => {
    const twice: StatementTarget[] = [
      { id: "b/a", number: "1", text: "Exercise 1: Describe a set.", section: "1.1 Sets" },
      { id: "b/b", number: "1", text: "Exercise 1: Describe a product.", section: "1.2 Products" },
    ];
    const r = checkStatements({ statements: [{ ref: "p2", statement: "List $A \\times B$ for $A = \\{1, 2\\}$." }, { ref: "p1", statement: "Write $\\{x \\in \\mathbb{Z} : x^2 < 5\\}$ by listing." }] },
      twice, { mayShare: true, notes: "Section 1.1, exercise 1: ... Section 1.2, exercise 1: ...", maxQuotedWords: 8 });
    expect(r.ok).toBe(true);
    if (r.ok) expect([...r.value.fixed.entries()]).toEqual([["b/b", "List $A \\times B$ for $A = \\{1, 2\\}$."], ["b/a", "Write $\\{x \\in \\mathbb{Z} : x^2 < 5\\}$ by listing."]]);
  });
});

describe("course run --repair-statements", () => {
  test("the plan counts the repair exactly, the run asks only it, every other log replays, and a later run keeps it at no call", async () => {
    const t = deps();
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const before = { trig: await graphOf(t.store, "lib/books/trig.json"), proofs: await graphOf(t.store, "lib/books/proofs.json") };
    expect(statementOf(before.proofs, "2.2")).toBe("Exercise 2.2: Prove a divisibility for every n.");
    const otherLogs = [...t.store.files.keys()].filter((k) => k.endsWith(".jsonl") && !k.includes("statements-")).sort();
    const logText = new Map(otherLogs.map((k) => [k, t.store.files.get(k)!]));

    // Without the flag the plan has no line for the repair; with it, one Savant question a chapter and one rewrite a batch.
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", ...prices], t.d)).toBe(0);
    expect(planLine(t.lines.join("\n"), "A2", "savant")).toHaveLength(0);
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", "--repair-statements", ...prices], t.d)).toBe(0);
    let out = t.lines.join("\n");
    const a2 = planLine(out, "A2", "savant");
    const b2 = planLine(out, "B2", "sonnet");
    expect(a2).toHaveLength(2);
    expect(sum(a2, callsOf)).toBe(2);
    expect(sum(a2, worstOf)).toBe(4);
    expect(sum(b2, callsOf)).toBe(2);
    expect(a2[0]).toContain("2 problems in 1 chapter");
    expect(a2[0]).toContain("counted from the repair's call logs by a dry run");
    for (const stage of ["C", "sets", "retag", "D", "E"]) expect(callsOf(planLine(out, stage, "sonnet")[0] ?? "")).toBe(0);

    // The run asks exactly the planned calls, and nothing else.
    const savant = savantWithStatements();
    const sonnet = sonnetWithRewrites();
    t.use(() => ({ savant, sonnet }));
    t.lines.length = 0;
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(savant.requests).toHaveLength(2);
    expect(tagged(savant, STATEMENTS_SAVANT_TAG)).toBe(2);
    expect(sonnet.requests).toHaveLength(2);
    expect(tagged(sonnet, STATEMENTS_TAG)).toBe(2);
    // The question rides on the same book prefix as stage A, so the provider can cache it.
    expect(savant.requests[0]!.messages[0]!.parts).toHaveLength(2);
    for (const k of otherLogs) expect(t.store.files.get(k)).toBe(logText.get(k));
    expect(t.lines.join("\n")).toContain("Statements: 2 of 2 problems that only named their exercise were posed again from the book");

    // Only the statements changed: ids, concepts, hints and solutions as they were.
    const after = await graphOf(t.store, "lib/books/proofs.json");
    expect(statementOf(after, "2.2")).toBe("Exercise 2.2: " + STATEMENTS["Chapter 2. Induction/2.2"]);
    expect(after.problems.map((p) => ({ ...p, statement: [] }))).toEqual(before.proofs.problems.map((p) => ({ ...p, statement: [] })));
    expect(after.concepts).toEqual(before.proofs.concepts);
    const course = await graphOf(t.store, "lib/course-graph.json");
    expect(course.problems.some((p) => p.statement[0]?.kind === "text" && p.statement[0].text === "Exercise 2.1: " + STATEMENTS["Chapter 2. Identities/2.1"])).toBe(true);

    // After it the plan counts nothing, and runs with or without the flag call no model and keep the statements.
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", "--repair-statements", ...prices], t.d)).toBe(0);
    out = t.lines.join("\n");
    expect(sum(planLine(out, "A2", "savant"), worstOf)).toBe(0);
    expect(sum(planLine(out, "B2", "sonnet"), worstOf)).toBe(0);
    expect(out).toContain("savant: 0 calls, at most 0");
    expect(out).toContain("sonnet: 0 calls, at most 0");
    t.use(() => ({ savant: never, sonnet: never }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(never.requests).toHaveLength(0);
    expect(statementOf(await graphOf(t.store, "lib/books/proofs.json"), "2.2")).toBe("Exercise 2.2: " + STATEMENTS["Chapter 2. Induction/2.2"]);
  });

  test("a statement the notes do not give keeps its old text and is listed in held.json", async () => {
    const t = deps();
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    t.use(() => ({ savant: savantWithStatements(), sonnet: sonnetWithRewrites(new Set(["2.2"])) }));
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const g = await graphOf(t.store, "lib/books/proofs.json");
    expect(statementOf(g, "2.2")).toBe("Exercise 2.2: Prove a divisibility for every n.");
    expect(statementOf(g, "2.1")).toBe("Exercise 2.1: " + STATEMENTS["Chapter 2. Induction/2.1"]);
    const held = (JSON.parse((await t.store.read("lib/held.json"))!) as { held: { reason?: string; what: string; faults: string[] }[] }).held.filter((h) => h.reason === "thin-statement");
    expect(held.map((h) => h.what).sort()).toEqual([
      'proofs: Chapter 2. Induction: problem "2.2": its statement was not recovered, so it keeps its old text',
      'trig: Chapter 2. Identities: problem "2.2": its statement was not recovered, so it keeps its old text',
    ]);
    // The proof book may not be shared: the entry points to the problem's place.
    expect(held.find((h) => h.what.startsWith("proofs"))!.faults.join(" ")).toContain("section Exercises 2");
  });

  test("a licence corrected in course.json keeps every log of the book: the next run calls no model", async () => {
    const t = deps();
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    t.use(() => ({ savant: savantWithStatements(), sonnet: sonnetWithRewrites() }));
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    const fixed = { ...courseJson, books: courseJson.books.map((b) => (b.source.id === "trig" ? { ...b, source: { ...b.source, licence: "cc-by-nc-sa" as const, redistributable: false } } : b)) };
    t.files.set("lib/course.json", JSON.stringify(fixed));
    t.use(() => ({ savant: never, sonnet: never }));
    never.requests.length = 0;
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(never.requests).toHaveLength(0);
    expect((await graphOf(t.store, "lib/books/trig.json")).sources[0]!.licence).toBe("cc-by-nc-sa");
  });

  test("--repair-statements with --from D is refused: the repair works on stages A and B", async () => {
    const t = deps();
    expect(await runCli(["course", "plan", "--library", "lib", "--from", "D", "--repair-statements", ...prices], t.d)).toBe(2);
    expect(t.lines.join("\n")).toContain("leave out --from D");
  });
});


/**
 * The fake Savant of both passes: the first pass's question answered from first (a chapter/number
 * missing there is "not in this chapter"), the second pass's by-section question from STATEMENTS.
 */
function savantTwoPasses(first: Record<string, string>): Model & { requests: Request[] } {
  const inner = fakeSavant();
  const requests: Request[] = [];
  return {
    id: "fake-savant", requests,
    async complete(r) {
      requests.push(r);
      const q = lastText(r);
      const one = /^For the chapter "([^"]+)", give the statement of each exercise/u.exec(q);
      const two = /^For the chapter "([^"]+)", sections? .*give the statement of each item/u.exec(q);
      if (one === null && two === null) return inner.complete(r);
      const chapter = (one ?? two)![1]!;
      const numbers = one !== null
        ? [...q.matchAll(/^- (.+?)(?: \(section [^)]*\))?$/gmu)].map((x) => x[1]!.trim())
        : [...q.matchAll(/^- Exercise (\S+) \(section [^)]*\)/gmu)].map((x) => x[1]!.trim());
      const from = one !== null ? first : STATEMENTS;
      const text = numbers.map((n) => "Exercise " + n + " (section Exercises 2): " + (from[chapter + "/" + n] ?? "not in this chapter.")).join("\n");
      return { text, usage: { inputTokens: 10, outputTokens: 5 }, model: "fake-savant" };
    },
  };
}

describe("course run --repair-statements, second pass by section", () => {
  test("only the problems the first pass left thin are asked, by section; a problem whose first notes say the text lacks its mathematics is not; the plan counts it exactly; every earlier log replays", async () => {
    const t = deps();
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    // The first pass: Savant gives nothing for proofs 2.2, and says trig 2.2 prints only its number; both stay thin.
    const first = { ...STATEMENTS, "Chapter 2. Identities/2.2": "the supplied text prints only the number; the expression is missing." };
    delete (first as Record<string, string>)["Chapter 2. Induction/2.2"];
    t.use(() => ({ savant: savantTwoPasses(first), sonnet: sonnetWithRewrites(new Set(["2.2"])) }));
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(t.lines.join("\n")).toContain("Statements: 1 of 2 problems that only named their exercise were posed again from the book; 1 keep their old text");
    const logs = [...t.store.files.keys()].filter((k) => k.endsWith(".jsonl")).sort();
    expect(logs.some((k) => k.includes("statements-sections-"))).toBe(false);
    const logText = new Map(logs.map((k) => [k, t.store.files.get(k)!]));

    // The plan: the second pass of proofs only, one group, one Savant question and one rewrite; trig's 2.2 is not asked.
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", "--repair-statements", ...prices], t.d)).toBe(0);
    let out = t.lines.join("\n");
    const second = (stage: string, model: string) => planLine(out, stage, model).filter((l) => l.includes("second pass"));
    expect(second("A2", "savant")).toHaveLength(1);
    expect(second("A2", "savant")[0]).toContain("proofs: the statement repair's second pass, by section, of the problems the first pass left thin (1 problems in 1 group of up to 15; 0 not asked");
    expect(sum(second("A2", "savant"), callsOf)).toBe(1);
    expect(sum(second("A2", "savant"), worstOf)).toBe(2);
    expect(sum(second("B2", "sonnet"), callsOf)).toBe(1);
    expect(sum(second("B2", "sonnet"), worstOf)).toBe(2);
    // trig's line says why it asks nothing.
    expect(out).not.toContain("trig: the statement repair's second pass");
    expect(out).toContain("savant: 1 calls, at most 2");
    expect(out).toContain("sonnet: 1 calls, at most 2");

    // The run asks exactly the planned calls, in their own logs; every other log is as it was.
    const savant = savantTwoPasses(first);
    const sonnet = sonnetWithRewrites();
    t.use(() => ({ savant, sonnet }));
    t.lines.length = 0;
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(savant.requests).toHaveLength(1);
    expect(tagged(savant, SECTION_STATEMENTS_SAVANT_TAG)).toBe(1);
    expect(sonnet.requests).toHaveLength(1);
    expect(tagged(sonnet, SECTION_STATEMENTS_TAG)).toBe(1);
    expect(lastText(savant.requests[0]!)).toContain("- Exercise 2.2 (section Exercises 2): Prove a divisibility for every n.");
    for (const k of logs) expect(t.store.files.get(k)).toBe(logText.get(k));
    expect(statementOf(await graphOf(t.store, "lib/books/proofs.json"), "2.2")).toBe("Exercise 2.2: " + STATEMENTS["Chapter 2. Induction/2.2"]);
    expect(statementOf(await graphOf(t.store, "lib/books/trig.json"), "2.2")).toBe("Exercise 2.2: Show an identity for tan.");
    const held = (JSON.parse((await t.store.read("lib/held.json"))!) as { held: { reason?: string; what: string; faults: string[] }[] }).held.filter((h) => h.reason === "thin-statement");
    expect(held.map((h) => h.what)).toEqual(['trig: Chapter 2. Identities: problem "2.2": its statement was not recovered, so it keeps its old text']);
    expect(held[0]!.faults[0]).toContain("second pass, by section: not asked, as the reader's first notes say the book's text lacks its mathematics");

    // After it the plan counts nothing, and runs with or without the flag call no model and keep the statement.
    t.lines.length = 0;
    expect(await runCli(["course", "plan", "--library", "lib", "--repair-statements", ...prices], t.d)).toBe(0);
    out = t.lines.join("\n");
    expect(out).toContain("savant: 0 calls, at most 0");
    expect(out).toContain("sonnet: 0 calls, at most 0");
    never.requests.length = 0;
    t.use(() => ({ savant: never, sonnet: never }));
    expect(await runCli(["course", "run", "--library", "lib", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(await runCli(["course", "run", "--library", "lib", "--repair-statements", "--yes-spend-up-to", "50", ...prices], t.d)).toBe(0);
    expect(never.requests).toHaveLength(0);
    expect(statementOf(await graphOf(t.store, "lib/books/proofs.json"), "2.2")).toBe("Exercise 2.2: " + STATEMENTS["Chapter 2. Induction/2.2"]);
  });
});
