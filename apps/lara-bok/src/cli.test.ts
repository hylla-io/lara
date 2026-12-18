import { describe, expect, test } from "bun:test";
import { parseGraph } from "karta";
import { fakeModel, type FakeModel, memoryLedger } from "uttag";
import { type CliDeps, type ModelSpec, runCli } from "./cli.ts";
import { answerStep, fixtureText, goodAnswers } from "./sample.test-support.ts";
import { memoryStore } from "./state.ts";

function deps(model: FakeModel) {
  const files = new Map<string, string>([["book.md", fixtureText]]);
  const lines: string[] = [];
  const specs: ModelSpec[] = [];
  const d: CliDeps = {
    readText: async (p) => {
      const t = files.get(p);
      if (t === undefined) throw new Error(`no file ${p}`);
      return t;
    },
    writeText: async (p, t) => {
      files.set(p, t);
    },
    print: (l) => lines.push(l),
    makeModel: (s) => {
      specs.push(s);
      return model;
    },
    store: memoryStore(),
    ledger: () => memoryLedger(),
    now: () => 0,
  };
  return { d, files, lines, specs };
}

const readArgs = ["read", "book.md", "--id", "calc", "--title", "Limits", "--author", "Test", "--licence", "public-domain",
  "--redistributable", "--state", "job.json", "--out", "calc.json", "--model", "test-model"];

describe("runCli read", () => {
  test("without --yes it prints the estimate and sends nothing", async () => {
    const model = fakeModel([]);
    const { d, lines, files } = deps(model);
    expect(await runCli(readArgs, d)).toBe(0);
    expect(model.requests).toHaveLength(0);
    expect(lines[0]).toBe("Windows to read: 6");
    expect(lines.at(-1)).toBe("Nothing was sent. Run again with --yes to proceed.");
    expect(files.has("calc.json")).toBe(false);
  });

  test("with --yes it reads the book and writes a karta graph", async () => {
    const model = fakeModel(goodAnswers.map(answerStep));
    const { d, lines, files, specs } = deps(model);
    expect(await runCli([...readArgs, "--yes"], d)).toBe(0);
    expect(specs).toEqual([{ kind: "claude-code", model: "test-model", isolation: "safe-mode" }]);
    const g = parseGraph(files.get("calc.json")!);
    expect(g.ok && g.value.concepts.length).toBe(7);
    expect(lines.at(-1)).toBe("Wrote 7 concepts, 6 links and 3 problems to calc.json.");
  });

  test("uttag limits stop the run at --max-calls, and a second run goes on", async () => {
    const first = deps(fakeModel(goodAnswers.map(answerStep)));
    expect(await runCli([...readArgs, "--yes", "--max-calls", "2"], first.d)).toBe(1);
    expect(first.lines.at(-1)).toBe("lara-bok: maxCalls 2 reached");
    const second = deps(fakeModel(goodAnswers.slice(2).map(answerStep)));
    second.d.store = first.d.store;
    expect(await runCli([...readArgs, "--yes"], second.d)).toBe(0);
    expect(second.lines[0]).toBe("Windows to read: 4");
  });

  test("bad arguments print the usage and exit 2", async () => {
    const { d, lines } = deps(fakeModel([]));
    expect(await runCli(["read", "book.md", "--id", "x"], d)).toBe(2);
    expect(lines[0]).toBe("lara-bok: --licence is required");
    expect(await runCli([...readArgs, "--licence", "mine"], d)).toBe(2);
    expect(await runCli([...readArgs, "--max-cost", "1", "--yes"], d)).toBe(2);
    expect(await runCli(["--nope"], d)).toBe(2);
  });
});

describe("runCli join", () => {
  test("estimates, then joins two graphs with --yes", async () => {
    const a = deps(fakeModel(goodAnswers.map(answerStep)));
    await runCli([...readArgs, "--yes"], a.d);
    const other = a.files.get("calc.json")!.replaceAll('"calc', '"calc2').replaceAll("calc/", "calc2/");
    const j = deps(fakeModel([...Array<string>(7).fill("yes"), "no", "no"].map((v) => ({ text: "", json: { verdict: v } }))));
    j.files.set("a.json", a.files.get("calc.json")!);
    j.files.set("b.json", other);
    expect(await runCli(["join", "a.json", "b.json", "--out", "ab.json", "--model", "m"], j.d)).toBe(0);
    expect(j.lines[0]).toBe("Model calls: 9 (at most 9 with every retry)");
    expect(await runCli(["join", "a.json", "b.json", "--out", "ab.json", "--model", "m", "--yes"], j.d)).toBe(0);
    expect(j.lines.at(-1)).toBe("Joined 7, contrasted 0, kept apart 2, refused 0. Wrote ab.json.");
  });
});
