/**
 * The edges of the model choices on a running server: how it was started (the flags, LARA_TUTOR and
 * the --embed settings, before any saved choice), search by meaning's settings with a saved choice
 * over them, and what GET /api/models reads: the ledgers' sums, the chosen voice, and which routes
 * this Mac can reach (by key names only; a key is never read out).
 */
import { join } from "node:path";
import { readChoice, readLedger } from "lara-rost";
import { tutorChoice } from "lara-larare";
import { jsonlLedger } from "uttag";
import { type ChatChoice, type Effective, startTutor, type StartModels } from "./live-models.ts";
import { currentDirectId, directModelOf } from "./direct-models.ts";
import type { EmbedSettings } from "./meaning.ts";
import { explainerCalls, type JobSpend, jobSpend, ledgerSpent, tutorCalls, voiceSpent } from "./model-spend.ts";
import type { Reach, ViewJob } from "./models-api.ts";
import type { ReaderKind } from "./reader.ts";

export interface StartInput {
  readonly readerKind?: ReaderKind;
  readonly readModel?: string | null;
  readonly readFallbackModels?: readonly string[];
  readonly providers?: readonly string[];
  readonly embedSettings?: EmbedSettings | null;
}

/**
 * A chat model as the Mac was started with it (LARA_TUTOR, LARA_AGENT; lara.local.json's "tutor" sets the first): every
 * route Settings › Models offers. "claude-code:opus" and "openrouter:<model id>" (with its providers) as lara-larare
 * reads them; "anthropic:<model id>" and "openai:<model id>" for a model listed in direct-models.ts, straight to that
 * company (its key set on the Mac). Unset, or anything else: null (not started; Settings can still choose one).
 */
export function startChat(raw: string | undefined, providers: string | undefined): ChatChoice | null {
  const t = (raw ?? "").trim();
  if (t === "") return null;
  for (const route of ["anthropic", "openai"] as const) {
    if (!t.startsWith(route + ":")) continue;
    const model = currentDirectId(route, t.slice(route.length + 1).trim());
    return directModelOf(route, model) === undefined ? null : { route, model, providers: [] };
  }
  return startTutor(tutorChoice({ LARA_TUTOR: t, LARA_TUTOR_PROVIDERS: providers }));
}

/** How the Mac was started, from the server's options, LARA_TUTOR and LARA_AGENT. */
export function startModelsOf(o: StartInput, env: (name: string) => string | undefined): StartModels {
  const e = o.embedSettings ?? null;
  return {
    read: { route: o.readerKind ?? "openrouter", model: o.readModel ?? null, fallbacks: o.readFallbackModels ?? [], providers: o.providers ?? [] },
    tutor: startChat(env("LARA_TUTOR"), env("LARA_TUTOR_PROVIDERS")),
    meaning: e === null ? null : { route: e.spec.provider, model: e.spec.model, providers: e.providers, usdPerMillionTokens: e.usdPerMillionTokens },
    agent: startChat(env("LARA_AGENT"), env("LARA_AGENT_PROVIDERS") ?? env("LARA_TUTOR_PROVIDERS")),
  };
}

/**
 * The embedder's settings with the chosen model and providers over the started ones. The owner's
 * price for the started model is dropped for another model: a price is never carried to a model it
 * was not given for. With no embedder started, there is none.
 */
export function withMeaningChoice(started: EmbedSettings | null, chosen: Effective["meaning"]): EmbedSettings | null {
  if (started === null || chosen === null) return started;
  const same = chosen.route === started.spec.provider && chosen.model === started.spec.model;
  return {
    ...started,
    spec: { provider: chosen.route, model: chosen.model },
    providers: chosen.route === "openrouter" ? chosen.providers : [],
    usdPerMillionTokens: same ? started.usdPerMillionTokens : null,
  };
}

/** Which routes this Mac can reach: a key's name set in the environment, never its value. */
export function reachOf(env: (name: string) => string | undefined): Reach {
  const set = (name: string): boolean => (env(name) ?? "") !== "";
  return { openrouter: set("OPENROUTER_API_KEY"), openai: set("OPENAI_API_KEY"), anthropic: set("ANTHROPIC_API_KEY"), claudeCode: true };
}

/** Today's and this month's spend of each job, read from the ledgers in the data folder. */
export function ledgerSpend(dataDir: string, now: () => number): (job: ViewJob) => Promise<JobSpend | null> {
  const entries = (name: string) => jsonlLedger({ path: join(dataDir, name) }).entries();
  return async (job) => {
    switch (job) {
      case "read":
        return jobSpend(ledgerSpent(await entries("ledger.jsonl")), now());
      case "tutor":
        return jobSpend(ledgerSpent(await entries("ledger-tutor.jsonl"), tutorCalls), now());
      case "explainer":
        return jobSpend(ledgerSpent(await entries("ledger-tutor.jsonl"), explainerCalls), now());
      case "meaning":
        return jobSpend(ledgerSpent(await entries("ledger-embed.jsonl")), now());
      case "voice":
        return jobSpend(voiceSpent(await readLedger(join(dataDir, "rost", "ledger.jsonl"))), now());
      case "agent":
        return jobSpend(ledgerSpent(await entries("ledger-agent.jsonl")), now());
      case "listen":
        // Speech's calls on the Mac (speech-route.ts), in uttag's shape, by tag.
        return jobSpend(ledgerSpent(await entries("ledger-speech-calls.jsonl"), (e) => e.tag === "speech-listen"), now());
      case "fix":
        return jobSpend(ledgerSpent(await entries("ledger-speech-calls.jsonl"), (e) => e.tag === "speech-fix"), now());
      default:
        return null;
    }
  };
}

/** The voice chosen for explainers (lara-rost's voice.json), or null. */
export const chosenVoice = (dataDir: string) => async (): Promise<string | null> => (await readChoice(join(dataDir, "rost", "voice.json")))?.voice ?? null;
