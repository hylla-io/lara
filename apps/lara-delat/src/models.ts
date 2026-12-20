/**
 * The person's model choices, one per job a model does: reading handwriting, the tutor, making
 * explainers, the agent on the page, search by meaning, listening, and fixing what was heard
 * (listening and fixing are kept by Settings › Speech; the Mac refuses them here). They are the person's settings, synced like the others as the "models" part of a
 * settings.set entry, so every device sees the same choices.
 *
 * Only the shape is checked here; the Mac's server checks the rest when a choice is saved (which
 * routes a job takes, Lära's fixed list of allowed providers, the listener and fixer ids), and the
 * model client refuses any other provider at the call itself (uttag's allowed-providers.ts).
 * Pure; no dependency.
 */
import { ContractError, exactKeys } from "./entry.ts";
import { THINK_JOBS } from "./think.ts";

/**
 * The jobs a person chooses a model for. The voice is chosen where an explainer is played; listening and fixing
 * are chosen in Settings › Speech (the Mac's speech settings), and Models shows them with a link there.
 */
export const MODEL_JOBS = ["read", "tutor", "explainer", "meaning", "listen", "fix", "agent"] as const;
export type ModelJob = (typeof MODEL_JOBS)[number];

/**
 * Where a job's model is reached. "openrouter": OpenRouter from the Mac, with the provider order;
 * "claude-code": the Claude Code program on the Mac, on its own login; "openai": OpenAI directly
 * from the Mac; "anthropic": Anthropic's own API directly from the Mac (its key, not Claude Code's login);
 * "same-as-tutor": explainers (or the agent on the page) made with the tutor's own choice.
 */
export const MODEL_ROUTES = ["openrouter", "claude-code", "openai", "anthropic", "same-as-tutor"] as const;
export type ModelRoute = (typeof MODEL_ROUTES)[number];

/** One job's choice. Each part left out keeps what Lära on the Mac was started with. */
export interface JobChoice {
  readonly route?: ModelRoute;
  /** A model id ("qwen/qwen3.8-27b", "opus"), or for listening and fixing the choice's id. */
  readonly model?: string;
  /** Reading only: models tried in order when the first is finally refused. */
  readonly fallbacks?: readonly string[];
  /** OpenRouter only: the providers, in the order they are asked. */
  readonly providers?: readonly string[];
  /** A chat job only ("Let it think"): whether the model may think before it answers; absent: the job's default (think.ts). */
  readonly think?: boolean;
}

export type ModelChoices = { readonly [J in ModelJob]?: JobChoice };
/** A change: each job given replaces that job's choice whole; null forgets it (back to how the Mac was started). */
export type ModelsPatch = { readonly [J in ModelJob]?: JobChoice | null };

export const MAX_MODEL_ID = 200;
export const MAX_FALLBACKS = 4;
export const MAX_PROVIDERS = 8;
/** A model id as OpenRouter, OpenAI, Claude Code and the speech catalog write them. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/;
/** An OpenRouter provider slug. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const isModelJob = (v: unknown): v is ModelJob => typeof v === "string" && (MODEL_JOBS as readonly string[]).includes(v);
export const isModelRoute = (v: unknown): v is ModelRoute => typeof v === "string" && (MODEL_ROUTES as readonly string[]).includes(v);
export const isChoiceModelId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= MAX_MODEL_ID && MODEL_ID.test(v);
export const isProviderSlug = (v: unknown): v is string => typeof v === "string" && SLUG.test(v);

function list(v: unknown, where: string, max: number, test: (x: unknown) => x is string, what: string): string[] {
  if (!Array.isArray(v) || v.length > max) throw new ContractError(where + " must be a list of at most " + max);
  const out: string[] = [];
  for (const x of v) {
    if (!test(x)) throw new ContractError(where + " holds something that is not " + what);
    if (out.includes(x)) throw new ContractError(where + " names " + x + " twice");
    out.push(x);
  }
  return out;
}

/** One job's choice: { route?, model?, fallbacks?, providers? }, with at least one part. */
export function readJobChoice(v: unknown, where: string, job: ModelJob): JobChoice {
  const keys = job === "read" ? ["route", "model", "fallbacks", "providers"] : ["route", "model", "providers"];
  // "Let it think" goes with the jobs a chat model does (think.ts).
  const r = exactKeys(v, where, [], THINK_JOBS.includes(job) ? [...keys, "think"] : keys);
  const out: { route?: ModelRoute; model?: string; fallbacks?: string[]; providers?: string[]; think?: boolean } = {};
  if (r.route !== undefined) {
    if (!isModelRoute(r.route)) throw new ContractError(where + ".route must be one of " + MODEL_ROUTES.join(", "));
    out.route = r.route;
  }
  if (r.model !== undefined) {
    if (!isChoiceModelId(r.model)) throw new ContractError(where + ".model must be a model id of 1 to " + MAX_MODEL_ID + " characters");
    out.model = r.model;
  }
  if (r.fallbacks !== undefined) out.fallbacks = list(r.fallbacks, where + ".fallbacks", MAX_FALLBACKS, isChoiceModelId, "a model id");
  if (r.providers !== undefined) out.providers = list(r.providers, where + ".providers", MAX_PROVIDERS, isProviderSlug, "a provider slug");
  if (r.think !== undefined) {
    if (typeof r.think !== "boolean") throw new ContractError(where + ".think must be true or false");
    out.think = r.think;
  }
  if (Object.keys(out).length === 0) throw new ContractError(where + " changes nothing");
  return out;
}

/** A models patch: { <job>: choice | null }, at least one job. */
export function readModelsPatch(v: unknown, where: string): ModelsPatch {
  const r = exactKeys(v, where, [], MODEL_JOBS);
  const out: { [J in ModelJob]?: JobChoice | null } = {};
  for (const job of MODEL_JOBS) {
    if (!(job in r)) continue;
    const c = r[job];
    out[job] = c === null ? null : readJobChoice(c, where + "." + job, job);
  }
  if (Object.keys(out).length === 0) throw new ContractError(where + " changes nothing; name a job: " + MODEL_JOBS.join(", "));
  return out;
}

/** The choices with a patch applied: a job given is replaced whole, a null forgets it. Pure. */
export function applyModelsPatch(choices: ModelChoices, patch: ModelsPatch): ModelChoices {
  const out: { [J in ModelJob]?: JobChoice } = { ...choices };
  for (const job of MODEL_JOBS) {
    if (!(job in patch)) continue;
    const c = patch[job];
    if (c === null || c === undefined) delete out[job];
    else out[job] = c;
  }
  return out;
}

/** Kept choices as they read: a job whose choice does not read is left out, the rest kept. */
export function readModelChoices(v: unknown): ModelChoices {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: { [J in ModelJob]?: JobChoice } = {};
  for (const [job, c] of Object.entries(v)) {
    if (!isModelJob(job)) continue;
    try {
      out[job] = readJobChoice(c, job, job);
    } catch {
      // A choice that does not read is dropped; the job keeps how the Mac was started.
    }
  }
  return out;
}
