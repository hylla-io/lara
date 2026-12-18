import { describe, expect, test } from "bun:test";
import { parseGraph, toJson } from "karta";
import { fakeModel, ModelError } from "uttag";
import { runCli } from "./cli.ts";
import { deps, readArgs } from "./cli.test-support.ts";
import { exerciseAnswers, exStep, seqGraph, seqText } from "./exercises.test-support.ts";
import { answerStep, goodAnswers } from "./sample.test-support.ts";

const caps = ["--model", "m", "--max-usd", "1", "--usd-in", "3", "--usd-out", "15"];

describe("runCli join in the book's own state folder", () => {
  test("has its own ledger and cap, so the book's calls neither refuse it nor count against it; both totals are printed", async () => {
    const a = deps(fakeModel([...goodAnswers.map(answerStep), ...[...Array<string>(7).fill("yes"), "no", "no"].map((v) => ({ text: "", json: { verdict: v } }))]));
    expect(await runCli([...readArgs, "--yes"], a.d)).toBe(0);
    a.files.set("b.json", a.files.get("calc.json")!.replaceAll('"calc', '"calc2').replaceAll("calc/", "calc2/"));
    expect(await runCli(["join", "calc.json", "b.json", "--state", "job", "--out", "ab.json", "--model", "m", "--max-usd", "0.3", "--usd-in", "3", "--usd-out", "15", "--max-calls", "9", "--yes"], a.d)).toBe(0);
    expect([...a.ledgers.keys()]).toEqual(["job/ledger.jsonl", "job/join-ledger.jsonl"]);
    expect(a.lines.slice(-3)).toEqual([
      "Joined 7, contrasted 0, kept apart 2, refused 0. Wrote ab.json.",
      "This join: 9 calls, about $0.2062.",
      "The book's read pass in this folder: 6 calls, about $0.1440.",
    ]);
  });
});

describe("runCli read, a call that failed after it was sent", () => {
  test("is matched to its own ledger entry, blocks its window and is not counted twice", async () => {
    const first = deps(fakeModel([new ModelError({ kind: "unreachable", message: "the request timed out" })]));
    expect(await runCli([...readArgs, "--yes"], first.d)).toBe(1);
    const ledger = first.d.ledger("job/ledger.jsonl");
    expect((await ledger.entries()).map((e) => [e.tag, e.outcome])).toEqual([["lara-bok:window#w0-a0-0", "unreachable"]]);

    const second = deps(fakeModel([]));
    second.d.store = first.d.store;
    second.d.ledger = first.d.ledger;
    expect(await runCli([...readArgs, "--yes"], second.d)).toBe(1);
    expect(second.lines).toContain("Window 1: a call failed after it was sent and was possibly paid. Its ledger entry already counts it.");
    expect(second.lines.at(-1)).toContain("--retry-lost");
    expect(await ledger.entries()).toHaveLength(1);
  });
});

describe("runCli problems", () => {
  const setup = async (model: ReturnType<typeof fakeModel>) => {
    const p = deps(model);
    p.files.set("seq.md", seqText);
    p.files.set("seq.json", toJson(await seqGraph()));
    return p;
  };
  const args = ["problems", "seq.md", "--graph", "seq.json", "--id", "seq", "--state", "job", "--out", "seq-p.json", ...caps];

  test("estimates over the exercise windows, then adds the exercises in its own files and prints both totals", async () => {
    const model = fakeModel(exerciseAnswers.map(exStep));
    const p = await setup(model);
    expect(await runCli(args, p.d)).toBe(0);
    expect(p.lines[0]).toBe("Windows to read: 2");
    expect(model.requests).toHaveLength(0);
    expect(await runCli([...args, "--yes"], p.d)).toBe(0);
    const g = parseGraph(p.files.get("seq-p.json")!);
    expect(g.ok && g.value.problems.length).toBe(4);
    expect(model.requests.map((r) => r.tag)).toEqual(["lara-bok:exercises#w0-a0-0", "lara-bok:exercises#w1-a0-2"]);
    expect([...p.ledgers.keys()]).toEqual(["job/problems-ledger.jsonl", "job/ledger.jsonl"]);
    expect(await p.d.store.read("job/problems-state.json")).not.toBeNull();
    expect(p.lines.slice(-3)).toEqual([
      "Wrote 4 exercises, 1 with the book's answer, to seq-p.json.",
      expect.stringMatching(/^This problems pass: 2 calls, about \$0\.\d{4}\.$/),
      "The book's read pass in this folder: 0 calls, about $0.0000.",
    ]);
  });

  test("refuses an --id the graph does not hold, and says so when no section names exercises", async () => {
    const p = await setup(fakeModel([]));
    expect(await runCli([...args.slice(0, 5), "other", ...args.slice(6)], p.d)).toBe(2);
    p.files.set("seq.md", "# Chapter 1\n\n## 1.1 Words\n\nText.\n");
    expect(await runCli([...args, "--yes"], p.d)).toBe(0);
    expect(p.lines.at(-1)).toBe("No exercise section found: no heading names exercises or problems. Nothing was sent.");
  });
});

describe("runCli report", () => {
  test("prints the Markdown report, or writes it with --out", async () => {
    const p = deps(fakeModel([]));
    p.files.set("seq.json", toJson(await seqGraph()));
    expect(await runCli(["report", "seq.json"], p.d)).toBe(0);
    expect(p.lines[0]).toBe("# What the pass understood");
    expect(p.lines).toContain("- Sequence → Partial sum → Series");
    expect(p.lines).toContain("- Index (notation), no link at all");
    expect(await runCli(["report", "seq.json", "--out", "seq.md"], p.d)).toBe(0);
    expect(p.files.get("seq.md")).toStartWith("# What the pass understood\n");
    expect(p.lines.at(-1)).toBe("Wrote the report to seq.md.");
    expect(await runCli(["report"], p.d)).toBe(2);
  });
});
