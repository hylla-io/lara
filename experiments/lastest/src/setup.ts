/** The command line's pure parts: arguments, contestant specs, the environment they need. */
import { STYLE_VERSION, type StyleSheet } from "blicka";
import { claudeCode, type Model, openAiCompatible } from "uttag";
import type { Contestant } from "./contestants.ts";
import { mathpix, MATHPIX_USD_PER_IMAGE } from "./mathpix.ts";
import { DEFAULT_CAP_USD } from "./runner.ts";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1";

/** A contestant as the developer writes it in the contestants file. No keys here: they come from the environment. */
export type ContestantSpec =
  | { readonly name: string; readonly engine: "openrouter"; readonly model: string; readonly providers: readonly string[]; readonly estimateUsdPerPage?: number }
  | { readonly name: string; readonly engine: "claude-code"; readonly model: string; readonly isolation: "safe-mode" | "bare"; readonly estimateUsdPerPage?: number }
  | { readonly name: string; readonly engine: "mathpix"; readonly usdPerImage?: number };

/** Without a contestants file: Mathpix, the yardstick, and Claude Haiku through the Claude Code login. */
export const DEFAULT_CONTESTANTS: readonly ContestantSpec[] = [
  { name: "mathpix", engine: "mathpix" },
  { name: "claude-haiku", engine: "claude-code", model: "haiku", isolation: "safe-mode" },
];

export const DEFAULT_ESTIMATE_USD: Readonly<Record<ContestantSpec["engine"], number>> = {
  openrouter: 0.01,
  "claude-code": 0.02,
  mathpix: MATHPIX_USD_PER_IMAGE,
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const positive = (v: unknown): boolean => v === undefined || (typeof v === "number" && Number.isFinite(v) && v > 0);

/** Checks a parsed contestants file; throws naming each problem. */
export function parseContestantSpecs(value: unknown): ContestantSpec[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("lastest: the contestants file must hold a non-empty JSON list");
  const problems: string[] = [];
  value.forEach((v: unknown, i: number) => {
    const at = `contestants[${i}]`;
    if (!isRecord(v) || typeof v.name !== "string") return void problems.push(`${at}: needs a name`);
    if (v.engine === "openrouter") {
      if (typeof v.model !== "string" || v.model === "") problems.push(`${at}: needs a model`);
      if (!Array.isArray(v.providers) || v.providers.length === 0 || !v.providers.every((p) => typeof p === "string" && p !== "")) {
        problems.push(`${at}: needs providers, the OpenRouter provider slugs allowed`);
      }
    } else if (v.engine === "claude-code") {
      if (typeof v.model !== "string" || v.model === "") problems.push(`${at}: needs a model`);
      if (v.isolation !== "safe-mode" && v.isolation !== "bare") problems.push(`${at}: isolation must be "safe-mode" or "bare"`);
    } else if (v.engine !== "mathpix") {
      problems.push(`${at}: engine must be "openrouter", "claude-code" or "mathpix"`);
    }
    if (!positive(v.estimateUsdPerPage) || !positive(v.usdPerImage)) problems.push(`${at}: a price must be a number above 0`);
  });
  if (problems.length > 0) throw new Error(`lastest: ${problems.join("; ")}`);
  return value as ContestantSpec[];
}

/** The environment variables the specs need, each once, in a fixed order. */
export function neededEnv(specs: readonly ContestantSpec[]): string[] {
  const names = new Set<string>();
  for (const s of specs) {
    if (s.engine === "openrouter") names.add("OPENROUTER_API_KEY");
    if (s.engine === "mathpix") ["MATHPIX_APP_ID", "MATHPIX_APP_KEY"].forEach((n) => names.add(n));
    if (s.engine === "claude-code" && s.isolation === "bare") names.add("ANTHROPIC_API_KEY");
  }
  return [...names];
}

export function missingEnv(specs: readonly ContestantSpec[], env: (name: string) => string | undefined): string[] {
  return neededEnv(specs).filter((n) => !env(n));
}

export interface BuildDeps {
  /** Read at each call, never stored. */
  readonly env: (name: string) => string | undefined;
  readonly fetch: typeof fetch;
  /** For tests: stands in for the Claude Code CLI. */
  readonly claudeModel?: (spec: Extract<ContestantSpec, { engine: "claude-code" }>) => Model;
}

/** Contestants from specs. Keys are read from the environment at each call. */
export function buildContestants(specs: readonly ContestantSpec[], deps: BuildDeps): Contestant[] {
  return specs.map((s): Contestant => {
    const estimate = (s.engine === "mathpix" ? s.usdPerImage : s.estimateUsdPerPage) ?? DEFAULT_ESTIMATE_USD[s.engine];
    if (s.engine === "mathpix") {
      return {
        kind: "direct",
        name: s.name,
        estimateUsdPerPage: estimate,
        read: mathpix({ fetch: deps.fetch, appId: () => deps.env("MATHPIX_APP_ID"), appKey: () => deps.env("MATHPIX_APP_KEY"), usdPerImage: estimate }),
      };
    }
    if (s.engine === "openrouter") {
      return {
        kind: "blicka",
        name: s.name,
        estimateUsdPerPage: estimate,
        makeModel: () =>
          openAiCompatible({
            baseUrl: OPENROUTER_URL,
            model: s.model,
            apiKey: () => deps.env("OPENROUTER_API_KEY") ?? "",
            allowedProviders: s.providers,
            fetch: deps.fetch,
          }),
      };
    }
    return {
      kind: "blicka",
      name: s.name,
      estimateUsdPerPage: estimate,
      makeModel: () => deps.claudeModel?.(s) ?? claudeCode({ model: s.model, systemPrompt: "", isolation: s.isolation }),
    };
  });
}

/** Checks a parsed style sheet file. */
export function parseStyle(value: unknown): StyleSheet {
  if (!isRecord(value) || value.version !== STYLE_VERSION || !Array.isArray(value.confusables) || !Array.isArray(value.corrections)) {
    throw new Error(`lastest: the style file is not a blicka style sheet of version ${STYLE_VERSION}`);
  }
  return value as unknown as StyleSheet;
}

export interface CliArgs {
  readonly command: "run" | "report";
  readonly set: string;
  readonly out: string;
  readonly capUsd: number;
  readonly seed: number;
  readonly contestants?: string;
  readonly style?: string;
  /** Read again the readings found possibly paid with their result lost. */
  readonly retryLost: boolean;
}

export const USAGE = [
  "usage: bun experiments/lastest/src/cli.ts run --set <folder> --out <file.jsonl> [--cap 10] [--seed 1] [--contestants <file.json>] [--style <file.json>] [--retry-lost]",
  "       bun experiments/lastest/src/cli.ts report --set <folder> --out <file.jsonl> [--cap 10] [--seed 1]",
].join("\n");

/** Parses the arguments; set and out default to the folders given. */
export function parseArgs(argv: readonly string[], defaults: { set: string; out: string }): CliArgs | { error: string } {
  const [command, ...rest] = argv;
  if (command !== "run" && command !== "report") return { error: USAGE };
  const flags: Record<string, string> = {};
  let retryLost = false;
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]!;
    if (flag === "--retry-lost" && command === "run") {
      retryLost = true;
      i--;
      continue;
    }
    const value = rest[i + 1];
    if (!["--set", "--out", "--cap", "--seed", "--contestants", "--style"].includes(flag) || value === undefined || value.startsWith("--")) {
      return { error: `lastest: unknown or empty option ${flag}\n${USAGE}` };
    }
    flags[flag.slice(2)] = value;
  }
  const capUsd = flags.cap === undefined ? DEFAULT_CAP_USD : Number(flags.cap);
  if (!(Number.isFinite(capUsd) && capUsd > 0)) return { error: "lastest: --cap must be a number of US dollars above 0" };
  const seed = flags.seed === undefined ? 1 : Number(flags.seed);
  if (!Number.isSafeInteger(seed) || seed < 0) return { error: "lastest: --seed must be a whole number, 0 or more" };
  return {
    command,
    set: flags.set ?? defaults.set,
    out: flags.out ?? defaults.out,
    capUsd,
    seed,
    ...(flags.contestants !== undefined ? { contestants: flags.contestants } : {}),
    ...(flags.style !== undefined ? { style: flags.style } : {}),
    retryLost,
  };
}

/** The ledger, the intents and the report live beside the results file. */
export function sidePaths(out: string): { ledger: string; intents: string; report: string } {
  const stem = out.endsWith(".jsonl") ? out.slice(0, -".jsonl".length) : out;
  return { ledger: `${stem}.ledger.jsonl`, intents: `${stem}.intents.jsonl`, report: `${stem}.report.md` };
}
