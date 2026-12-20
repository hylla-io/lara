#!/usr/bin/env bun
/**
 * The reader's chain, for real, on one picture: the same client, providers, thinking setting, out-of-room tries and
 * fallback models as Lära on the Mac (apps/lara-server reader.ts), with OPENROUTER_API_KEY from the environment.
 * Prints one line per call sent: outcome, why the model stopped, tokens, thinking tokens, cost, time; then the
 * reading's outcome in the words the page shows. Never prints the key, the prompt, the answer or the thinking.
 *
 *   OPENROUTER_API_KEY=… bun scripts/reader-check.ts --model deepseek/deepseek-v4.1-flash [--picture page.png]
 *     [--think] [--fallback <model id>]… [--want auto|text|latex|lean|graph] [--max-usd 0.05]
 *
 * With no --picture, the built-in test picture ("2+2=4", lara-delat reader-check.ts) is read. Each call costs money;
 * --max-usd (default 0.05) is the most the whole run may spend, as the reader's daily cap does on the Mac.
 */
import { checkPicture, type CheckCall, readRegion, stepWords, type Want } from "../apps/lara-delat/src/index.ts";
import { ALLOWED_PROVIDERS, memoryLedger } from "../packages/uttag/src/index.ts";
import { makeReader } from "../apps/lara-server/src/reader.ts";

export interface CheckArgs {
  readonly model: string;
  readonly picture: string | null;
  readonly think: boolean;
  readonly fallbacks: readonly string[];
  readonly want: Exclude<Want, "image">;
  readonly maxUsd: number;
}

const WANTS = ["auto", "text", "latex", "lean", "graph"] as const;

/** The arguments, or why they do not read. */
export function readArgs(argv: readonly string[]): CheckArgs | { error: string } {
  let model: string | null = null;
  let picture: string | null = null;
  let think = false;
  let want: Exclude<Want, "image"> = "auto";
  let maxUsd = 0.05;
  const fallbacks: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string | null => argv[++i] ?? null;
    if (a === "--model") model = next();
    else if (a === "--picture") picture = next();
    else if (a === "--think") think = true;
    else if (a === "--fallback") {
      const f = next();
      if (f !== null) fallbacks.push(f);
    } else if (a === "--want") {
      const w = next();
      if (!(WANTS as readonly (string | null)[]).includes(w)) return { error: "--want is one of " + WANTS.join(", ") };
      want = w as Exclude<Want, "image">;
    } else if (a === "--max-usd") {
      const n = Number(next());
      if (!(n > 0 && n <= 5)) return { error: "--max-usd is a number of dollars above 0, at most 5" };
      maxUsd = n;
    } else return { error: "unknown argument " + a };
  }
  if (model === null || model === "") return { error: "name the model: --model <OpenRouter model id>" };
  return { model, picture, think, fallbacks, want, maxUsd };
}

/** One call as one line: numbers and names only. */
export function callLine(c: CheckCall, n: number): string {
  return [
    n + ".",
    c.outcome,
    "finish " + (c.finish ?? "-"),
    "thinking " + (c.reasoning ?? "unsaid") + (c.maxOutputTokens !== undefined ? ", max " + c.maxOutputTokens : ""),
    c.model + (c.provider !== undefined ? " via " + c.provider : ""),
    c.inputTokens + " in, " + c.outputTokens + " out, " + (c.reasoningTokens ?? "?") + " thinking",
    c.costUsd !== undefined ? "$" + c.costUsd.toFixed(6) : "cost not reported",
    c.ms + " ms",
    "— " + stepWords(c),
  ].join(" | ");
}

export interface CheckDeps {
  readonly env: (name: string) => string | undefined;
  readonly fetch: typeof globalThis.fetch;
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly print: (line: string) => void;
  readonly now: () => number;
}

/** Runs the chain once on the picture; the exit code: 0 read, 1 not read, 2 bad arguments or no key. */
export async function runCheck(argv: readonly string[], deps: CheckDeps): Promise<number> {
  const args = readArgs(argv);
  if ("error" in args) {
    deps.print("reader-check: " + args.error);
    return 2;
  }
  if ((deps.env("OPENROUTER_API_KEY") ?? "") === "") {
    deps.print("reader-check: OPENROUTER_API_KEY is not set in this shell");
    return 2;
  }
  const png = args.picture === null ? checkPicture().png : await deps.readFile(args.picture);
  const calls: CheckCall[] = [];
  const reader = makeReader({
    env: deps.env,
    readModel: args.model,
    fallbackModels: args.fallbacks,
    providers: [...ALLOWED_PROVIDERS.chat],
    maxUsdPerDay: args.maxUsd,
    estimateUsdPerCall: 0.01,
    ledger: memoryLedger(),
    now: deps.now,
    onLedgerError: () => undefined,
    fetch: deps.fetch,
    think: args.think,
    onCall: (step) => {
      calls.push(step);
      deps.print(callLine(step, calls.length));
    },
  });
  if (!reader.ready) {
    deps.print("reader-check: " + reader.why);
    return 2;
  }
  deps.print("reading " + (args.picture ?? "the built-in picture (2+2=4)") + " with " + args.model + ", thinking " + (args.think ? "on" : "off") + ", providers " + ALLOWED_PROVIDERS.chat.join(" > "));
  let s = "";
  for (let i = 0; i < png.length; i += 0x8000) s += String.fromCharCode(...png.subarray(i, i + 0x8000));
  const read = await readRegion({ model: reader.model, want: args.want, base64: btoa(s) });
  const costs = calls.map((c) => c.costUsd);
  const total = costs.every((c): c is number => c !== undefined) ? "$" + costs.reduce((a, b) => a + b, 0).toFixed(6) : "not all reported";
  deps.print(read.ok ? "read: kind " + read.reading.result.kind + ", by " + read.model + (read.provider !== undefined ? " via " + read.provider : "") : "not read: " + read.error);
  deps.print(calls.length + " calls, cost " + total);
  return read.ok ? 0 : 1;
}

if (import.meta.main) {
  const code = await runCheck(process.argv.slice(2), {
    env: (name) => process.env[name],
    fetch: globalThis.fetch,
    readFile: async (path) => new Uint8Array(await Bun.file(path).arrayBuffer()),
    print: (line) => console.log(line),
    now: () => Date.now(),
  });
  process.exit(code);
}
