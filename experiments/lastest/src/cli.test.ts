import { describe, expect, test } from "bun:test";
import { memoryLedger, type Model } from "uttag";
import { type CliDeps, failClosed, main } from "./cli.ts";
import { memoryIntents } from "./intents.ts";
import { memoryResults } from "./results.ts";
import { missingEnv, parseArgs, parseContestantSpecs, sidePaths } from "./setup.ts";
import { memoryFiles, truthOf } from "./testing.ts";

interface Call {
  url: string;
  body: string;
  headers: Record<string, string>;
}

function fakeFetch(calls: Call[]): typeof fetch {
  const f = async (input: unknown, init?: { body?: unknown; headers?: unknown }): Promise<Response> => {
    const url = String(input);
    calls.push({ url, body: String(init?.body), headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.startsWith("https://api.mathpix.com/")) return new Response(JSON.stringify({ text: "Solve\n\\[ x^{2}=4 \\]", confidence: 1 }));
    const body = { blocks: [{ kind: "text", text: "Solve", latex: null, label: null, box: null, doubt: 0, doubts: [], why: null }, { kind: "math", text: null, latex: "x^2=9", label: null, box: null, doubt: 0, doubts: [], why: null }] };
    return new Response(JSON.stringify({ model: "m", provider: "P", choices: [{ message: { content: JSON.stringify(body) } }], usage: { prompt_tokens: 9, completion_tokens: 3, cost: 0.001 } }));
  };
  return f as unknown as typeof fetch;
}

const truth = truthOf("own-page-01", [{ kind: "text", text: "Solve" }, { kind: "math", latex: "x^2 = 4" }]);

function deps(options: { env: Record<string, string>; calls: Call[]; json?: Record<string, unknown>; tracked?: boolean }): CliDeps & { out: string[]; err: string[]; written: Record<string, string> } {
  const out: string[] = [];
  const err: string[] = [];
  const written: Record<string, string> = {};
  const results = memoryResults();
  const ledger = memoryLedger();
  const intents = memoryIntents();
  let t = 0;
  return {
    out, err, written,
    env: (name) => options.env[name],
    fetch: fakeFetch(options.calls),
    claudeModel: (): Model => { throw new Error("no Claude Code in tests"); },
    files: memoryFiles({ "/set": { "own-page-01.png": new Uint8Array([1, 2, 3]), "own-page-01.truth.json": JSON.stringify(truth) } }),
    readJson: async (path) => options.json?.[path],
    results: () => results,
    ledger: () => ledger,
    intents: () => intents,
    inGitTrackedPath: async () => options.tracked === true,
    writeText: async (path, text) => { written[path] = text; },
    now: () => (t += 1000),
    print: (l) => out.push(l),
    printError: (l) => err.push(l),
    defaults: { set: "/set", out: "/out/results.jsonl" },
  };
}

const specs = [
  { name: "cheap", engine: "openrouter", model: "vendor/small-vl", providers: ["together"] },
  { name: "mathpix", engine: "mathpix" },
];

describe("main", () => {
  test("refuses to start without a needed variable, naming only the variable", async () => {
    const calls: Call[] = [];
    const d = deps({ env: { MATHPIX_APP_ID: "id", MATHPIX_APP_KEY: "key-value" }, calls, json: { "/c.json": specs } });
    expect(await main(["run", "--contestants", "/c.json"], d)).toBe(2);
    expect(d.err).toEqual(["lastest: missing environment variable OPENROUTER_API_KEY"]);
    expect(calls).toHaveLength(0);
  });

  test("runs, sends only images, and writes the report beside the results", async () => {
    const calls: Call[] = [];
    const env = { OPENROUTER_API_KEY: "or-key", MATHPIX_APP_ID: "id", MATHPIX_APP_KEY: "mp-key" };
    const d = deps({ env, calls, json: { "/c.json": specs } });
    expect(await main(["run", "--contestants", "/c.json", "--cap", "1", "--seed", "3"], d)).toBe(0);
    expect(calls).toHaveLength(2);
    const sent = JSON.stringify(calls.map((c) => c.body));
    expect(sent).not.toContain("own-page");
    expect(sent).not.toContain("x^2 = 4");
    const openrouter = JSON.parse(calls.find((c) => c.url.startsWith("https://openrouter.ai/"))!.body) as Record<string, unknown>;
    expect(openrouter.provider).toEqual({ order: ["together"], only: ["together"], allow_fallbacks: false });
    const report = d.written["/out/results.report.md"]!;
    expect(report).toContain("## No style sheet");
    expect(report).toContain("| mathpix | 1 | 0 | 100% |");
    expect(report).toContain("x^2=9");
    expect(d.out.join("\n")).not.toContain("own-page");
    expect(d.out.at(-2)).toContain("done: 2 read");
    // A second run pays nothing.
    expect(await main(["run", "--contestants", "/c.json", "--cap", "1", "--seed", "3"], d)).toBe(0);
    expect(calls).toHaveLength(2);
  });
});

describe("main: where it reads and writes", () => {
  test("refuses a test set inside a path git tracks, before reading or sending anything", async () => {
    const calls: Call[] = [];
    const env = { OPENROUTER_API_KEY: "or-key", MATHPIX_APP_ID: "id", MATHPIX_APP_KEY: "mp-key" };
    const d = deps({ env, calls, json: { "/c.json": specs }, tracked: true });
    expect(await main(["run", "--contestants", "/c.json"], d)).toBe(2);
    expect(d.err).toEqual(["lastest: the test set folder /set is inside a path git tracks; move it under an ignored folder such as data/"]);
    expect(calls).toHaveLength(0);
    expect(Object.keys(d.written)).toEqual([]);
  });

  test("prints where it reads and writes", async () => {
    const env = { OPENROUTER_API_KEY: "or-key", MATHPIX_APP_ID: "id", MATHPIX_APP_KEY: "mp-key" };
    const d = deps({ env, calls: [], json: { "/c.json": specs } });
    expect(await main(["run", "--contestants", "/c.json"], d)).toBe(0);
    expect(d.out).toContain("lastest: reading the set in /set");
    expect(d.out).toContain(
      "lastest: writing results to /out/results.jsonl, the ledger to /out/results.ledger.jsonl, intents to /out/results.intents.jsonl and the report to /out/results.report.md",
    );
  });
});

describe("setup", () => {
  test("parses the arguments", () => {
    const defaults = { set: "/s", out: "/o.jsonl" };
    expect(parseArgs(["run", "--set", "/x", "--cap", "10", "--seed", "1"], defaults)).toEqual({ command: "run", set: "/x", out: "/o.jsonl", capUsd: 10, seed: 1, retryLost: false });
    expect(parseArgs(["run", "--retry-lost", "--seed", "2"], defaults)).toMatchObject({ retryLost: true, seed: 2 });
    expect("error" in parseArgs(["report", "--retry-lost"], defaults)).toBe(true);
    expect(parseArgs(["run", "--cap", "-1"], defaults)).toEqual({ error: "lastest: --cap must be a number of US dollars above 0" });
    expect("error" in parseArgs(["run", "--bogus", "1"], defaults)).toBe(true);
    expect("error" in parseArgs([], defaults)).toBe(true);
    expect(sidePaths("/d/r.jsonl")).toEqual({ ledger: "/d/r.ledger.jsonl", intents: "/d/r.intents.jsonl", report: "/d/r.report.md" });
  });

  test("an OpenRouter contestant must name its providers", () => {
    expect(() => parseContestantSpecs([{ name: "a", engine: "openrouter", model: "m" }])).toThrow("needs providers");
    expect(missingEnv([{ name: "h", engine: "claude-code", model: "haiku", isolation: "bare" }], () => undefined)).toEqual(["ANTHROPIC_API_KEY"]);
    expect(missingEnv([{ name: "h", engine: "claude-code", model: "haiku", isolation: "safe-mode" }], () => undefined)).toEqual([]);
  });

  test("a ledger that failed a write refuses to be read", async () => {
    let fail = true;
    const inner = memoryLedger();
    const ledger = failClosed({ ...inner, record: async (e) => { if (fail) throw new Error("disk"); await inner.record(e); } });
    await expect(ledger.record({ at: 0, model: "m", inputTokens: 0, outputTokens: 0, outcome: "ok" })).rejects.toThrow("disk");
    fail = false;
    await expect(ledger.entries()).rejects.toThrow("spending cap");
  });
});
