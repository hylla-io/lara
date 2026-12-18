import { describe, expect, test } from "bun:test";
import { parseGraph } from "karta";
import { fakeModel, ModelError } from "uttag";
import { runCli } from "./cli.ts";
import { deps, readArgs, USAGE_LINES } from "./cli.test-support.ts";
import { answerStep, goodAnswers } from "./sample.test-support.ts";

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
    second.d.ledger = first.d.ledger;
    expect(await runCli([...readArgs, "--yes"], second.d)).toBe(0);
    expect(second.lines[0]).toBe("Windows to read: 4");
  });

  test("a provider's refusal prints the provider's own message, not only the status", async () => {
    const detail = '{"error":{"message":"Unsupported value: \'temperature\' must be 1.","type":"invalid_request_error"}}';
    const { d, lines } = deps(fakeModel([new ModelError({ kind: "provider-error", status: 400, message: "the endpoint answered 400", detail })]));
    expect(await runCli([...readArgs, "--yes"], d)).toBe(1);
    expect(lines.at(-1)).toBe("lara-bok: the endpoint answered 400 (the provider says: Unsupported value: 'temperature' must be 1.)");
  });

  test("bad arguments print the usage and exit 2", async () => {
    const { d, lines } = deps(fakeModel([]));
    expect(await runCli(["read", "book.md", "--id", "x"], d)).toBe(2);
    expect(lines[0]).toBe("lara-bok: --licence is required");
    expect(await runCli([...readArgs, "--licence", "mine"], d)).toBe(2);
    expect(await runCli([...readArgs.slice(0, -6), "--yes"], d)).toBe(2);
    expect(lines.at(-USAGE_LINES - 1)).toBe("lara-bok: --max-usd is required");
    expect(await runCli([...readArgs.slice(0, -4), "--yes"], d)).toBe(2);
    expect(lines.at(-USAGE_LINES - 1)).toBe("lara-bok: --max-usd needs --usd-in and --usd-out");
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
    expect(await runCli(["join", "a.json", "b.json", "--state", "js", "--out", "ab.json", "--model", "m", "--max-usd", "1", "--usd-in", "3", "--usd-out", "15"], j.d)).toBe(0);
    expect(j.lines[0]).toBe("Model calls: 9 (at most 9 with every retry)");
    expect(await runCli(["join", "a.json", "b.json", "--state", "js", "--out", "ab.json", "--model", "m", "--max-usd", "1", "--usd-in", "3", "--usd-out", "15", "--yes"], j.d)).toBe(0);
    expect(j.lines.at(-3)).toBe("Joined 7, contrasted 0, kept apart 2, refused 0. Wrote ab.json.");
    expect([...j.ledgers.keys()]).toEqual(["js/join-ledger.jsonl", "js/ledger.jsonl"]);
  });
});
