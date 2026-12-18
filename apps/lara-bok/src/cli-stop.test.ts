import { describe, expect, test } from "bun:test";
import { fakeModel } from "uttag";
import { runCli } from "./cli.ts";
import { jobKey, runSettings } from "./job.ts";
import { deps, readArgs, stopOnce } from "./cli.test-support.ts";
import { answerStep, calcBook, goodAnswers } from "./sample.test-support.ts";

const all = () => fakeModel(goodAnswers.map(answerStep));

describe("runCli read across stops", () => {
  test("--max-calls holds for the whole job through the ledger in the job folder", async () => {
    const first = deps(all());
    expect(await runCli([...readArgs, "--yes", "--max-calls", "2"], first.d)).toBe(1);
    const second = deps(fakeModel(goodAnswers.slice(2).map(answerStep)));
    second.d.store = first.d.store;
    second.d.ledger = first.d.ledger;
    expect(await runCli([...readArgs, "--yes", "--max-calls", "3"], second.d)).toBe(1);
    expect(second.lines.at(-1)).toBe("lara-bok: maxCalls 3 reached");
    expect([...first.ledgers.keys()]).toEqual(["job/ledger.jsonl"]);
    expect(JSON.parse((await first.d.store.read("job/state.json"))!).windowsDone).toBe(3);
  });

  test("a call recorded in the ledger whose result line was lost is told, blocks its window, and is not counted twice", async () => {
    const first = deps(all());
    const files = first.d.store;
    first.d.store = stopOnce(files, (p, t) => p === "job/calls.jsonl" && t.includes('"result"'));
    expect(await runCli([...readArgs, "--yes"], first.d)).toBe(1);

    const second = deps(fakeModel([]));
    second.d.store = files;
    second.d.ledger = first.d.ledger;
    expect(await runCli([...readArgs, "--yes"], second.d)).toBe(1);
    expect(second.lines).toContain("Window 1: a call was possibly paid, result lost. Its ledger entry already counts it.");
    expect(second.lines.at(-1)).toContain("--retry-lost");
    expect(await first.d.ledger("job/ledger.jsonl").entries()).toHaveLength(1);

    const third = deps(all());
    third.d.store = files;
    third.d.ledger = first.d.ledger;
    expect(await runCli([...readArgs, "--yes", "--retry-lost", "--max-calls", "2"], third.d)).toBe(1);
    expect(third.lines.at(-1)).toBe("lara-bok: maxCalls 2 reached");
    expect(JSON.parse((await files.read("job/state.json"))!).windowsDone).toBe(1);
  });

  test("a call stopped mid-flight, with no ledger entry, goes into the ledger at its estimate and counts against the cap", async () => {
    const first = deps(fakeModel([]));
    const key = jobKey(calcBook({ title: "Limits", authors: ["Test"] }), runSettings({ split: {} }));
    const intent = { v: 1, type: "intent", id: "w0-a0-0", key, window: 0, attempt: 0, requests: 1, estimateUsd: 0.0125 };
    await first.d.store.write("job/calls.jsonl", `${JSON.stringify(intent)}\n`);
    expect(await runCli([...readArgs, "--yes"], first.d)).toBe(1);
    expect(first.lines).toContain("Window 1: a call was possibly paid, result lost. Counted at its estimate, $0.0125.");
    const lost = await first.d.ledger("job/ledger.jsonl").entries();
    expect(lost.map((e) => [e.model, e.costEstimateUsd, e.requests])).toEqual([["(lost)", 0.0125, 1]]);

    const second = deps(fakeModel([]));
    second.d.store = first.d.store;
    second.d.ledger = first.d.ledger;
    expect(await runCli([...readArgs, "--yes", "--retry-lost", "--max-calls", "1"], second.d)).toBe(1);
    expect(second.lines.at(-1)).toBe("lara-bok: maxCalls 1 reached");
    expect(await second.d.ledger("job/ledger.jsonl").entries()).toHaveLength(2);
  });
});

describe("runCli put", () => {
  const graphFile = async (): Promise<string> => {
    const a = deps(all());
    await runCli([...readArgs, "--yes"], a.d);
    return a.files.get("calc.json")!;
  };

  test("sends the graph with PUT /api/graph as { graph }", async () => {
    const p = deps(fakeModel([]));
    p.files.set("g.json", await graphFile());
    expect(await runCli(["put", "--graph", "g.json", "--server", "http://127.0.0.1:4321/"], p.d)).toBe(0);
    expect(p.sent.map((s) => s.url)).toEqual(["http://127.0.0.1:4321/api/graph"]);
    expect(JSON.parse(p.sent[0]!.body).graph.concepts).toHaveLength(7);
    expect(p.lines.at(-1)).toBe("The server took the graph: 7 concepts (200).");
  });

  test("prints the server's faults when it refuses, without control characters", async () => {
    const body = JSON.stringify({ faults: [{ message: "calc/limit: the title is empty" }, "a second fault\x1b[2J"] });
    const p = deps(fakeModel([]), { status: 422, body });
    p.files.set("g.json", await graphFile());
    expect(await runCli(["put", "--graph", "g.json", "--server", "https://lara.example"], p.d)).toBe(1);
    expect(p.sent[0]!.url).toBe("https://lara.example/api/graph");
    expect(p.lines.slice(-3)).toEqual(["lara-bok: the server refused the graph (422).", "- calc/limit: the title is empty", "- a second fault [2J"]);
  });

  test("refuses an address that is not https or loopback, and a file that is not a graph, sending nothing", async () => {
    const p = deps(fakeModel([]));
    p.files.set("g.json", await graphFile());
    p.files.set("bad.json", "{}");
    for (const server of ["http://192.168.1.5:8790", "https://user:pw@lara.example", "ftp://127.0.0.1", "https://lara.example/?a=1", "nope"])
      expect(await runCli(["put", "--graph", "g.json", "--server", server], p.d)).toBe(2);
    expect(await runCli(["put", "--graph", "bad.json", "--server", "http://localhost:1"], p.d)).toBe(1);
    expect(await runCli(["put", "--graph", "g.json"], p.d)).toBe(2);
    expect(p.sent).toEqual([]);
  });
});
