/**
 * Which model each job uses right now: the person's saved choice (models-store.ts) over how Lära on
 * the Mac was started (lara.local.json, the flags and LARA_TUTOR), job by job and part by part. And
 * the live models the routes hold: a new choice for reading, the tutor or explainers is used from the
 * next call, without a restart. Search by meaning takes its choice at the next start, since its
 * index is kept per model.
 */
import { type ModelChoices, thinks } from "lara-delat";
import { ModelError, type Model, type Request, withReasoning } from "uttag";
import type { Reader } from "./reader.ts";
import { currentDirectId, directIds, isDirectRoute, thinkable } from "./direct-models.ts";

/** Where a chat job's model is reached: OpenRouter, Claude Code, or straight to Anthropic or OpenAI (direct-models.ts). */
export type ChatRoute = "openrouter" | "claude-code" | "anthropic" | "openai";

/** How the Mac was started: the flags and the environment, before any saved choice. */
export interface StartModels {
  readonly read: { readonly route: ChatRoute; readonly model: string | null; readonly fallbacks: readonly string[]; readonly providers: readonly string[] };
  /** null when LARA_TUTOR is not set (the tutor is off until a choice names one). */
  readonly tutor: ChatChoice | null;
  /** null when no embedder was named. */
  readonly meaning: { readonly route: "openrouter" | "openai"; readonly model: string; readonly providers: readonly string[]; readonly usdPerMillionTokens?: number | null } | null;
  /** The agent on the page from LARA_AGENT; null (or left out) when it is not set: the agent then uses the tutor's choice. */
  readonly agent?: ChatChoice | null;
}

export interface ChatChoice {
  readonly route: ChatRoute;
  readonly model: string;
  readonly providers: readonly string[];
  /** "Let it think" (lara-delat think.ts); absent: on. Only an OpenRouter model, or a direct one with a switch, is told. */
  readonly think?: boolean;
}

/** Every job's model as it is used now. */
export interface Effective {
  /** think: "Let it think" for reading and its fallbacks; off unless chosen. */
  readonly read: { readonly route: ChatRoute; readonly model: string | null; readonly fallbacks: readonly string[]; readonly providers: readonly string[]; readonly think?: boolean };
  readonly tutor: ChatChoice | null;
  /** "same-as-tutor", or its own model. */
  readonly explainer: "same-as-tutor" | ChatChoice;
  readonly meaning: { readonly route: "openrouter" | "openai"; readonly model: string; readonly providers: readonly string[] } | null;
  readonly listen: string;
  readonly fix: string;
  /** The agent on the page: "same-as-tutor", or its own model. */
  readonly agent: "same-as-tutor" | ChatChoice;
  /** "Let it think" for fixing what was heard with a chat model; off unless chosen. */
  readonly fixThink?: boolean;
}

/** The Claude Code model the reader uses when none is named (reader.ts). */
export const CLAUDE_READ_DEFAULT = "haiku";
/** The tutor through Claude Code is Opus only (lara-larare's tutorChoice). */
export const CLAUDE_TUTOR_MODEL = "opus";
export const DEFAULT_LISTENER = "apple-dictation";
export const DEFAULT_FIXER = "none";

const chatRoute = (v: unknown): v is ChatRoute => v === "openrouter" || v === "claude-code" || isDirectRoute(v);

/** A direct model's saved id read as its current successor; any other route or id as it is. */
const directNow = (route: string, model: string | null): string | null => (model !== null && isDirectRoute(route) ? currentDirectId(route, model) : model);

function chat(saved: ModelChoices["tutor"], start: ChatChoice | null): ChatChoice | null {
  if (saved === undefined) return start;
  const route = chatRoute(saved.route) ? saved.route : (start?.route ?? "claude-code");
  if (route === "claude-code") return { route, model: CLAUDE_TUTOR_MODEL, providers: [] };
  if (isDirectRoute(route)) {
    // Straight to Anthropic or OpenAI: one of the listed models (models-api.ts refuses any other); no provider list.
    const named = saved.model ?? (start?.route === route ? start.model : (directIds(route)[0] ?? null));
    if (named === null) return start;
    const model = currentDirectId(route, named);
    const think = saved.think ?? (start?.route === route ? start.think : undefined);
    return { route, model, providers: [], ...(think !== undefined ? { think } : {}) };
  }
  const model = saved.model ?? (start?.route === "openrouter" ? start.model : null);
  if (model === null) return start;
  const think = saved.think ?? start?.think;
  return { route, model, providers: saved.providers ?? (start?.route === "openrouter" ? start.providers : []), ...(think !== undefined ? { think } : {}) };
}

/** The saved choices over the start, part by part. Pure. */
export function effectiveModels(start: StartModels, saved: ModelChoices): Effective {
  const r = saved.read;
  const readRoute = chatRoute(r?.route) ? r.route : start.read.route;
  const sameRoute = readRoute === start.read.route;
  const read = {
    route: readRoute,
    model: directNow(readRoute, r?.model ?? (sameRoute ? start.read.model : readRoute === "claude-code" ? CLAUDE_READ_DEFAULT : isDirectRoute(readRoute) ? (directIds(readRoute)[0] ?? null) : null)),
    fallbacks: readRoute === "openrouter" ? (r?.fallbacks ?? (sameRoute ? start.read.fallbacks : [])) : [],
    providers: readRoute === "openrouter" ? (r?.providers ?? (sameRoute ? start.read.providers : [])) : [],
    think: thinks("read", r),
  };
  const tutor = chat(saved.tutor, start.tutor);
  const e = saved.explainer;
  const explainer = e === undefined || e.route === "same-as-tutor" || e.route === undefined ? ("same-as-tutor" as const) : (chat(e, tutor) ?? ("same-as-tutor" as const));
  const m = saved.meaning;
  const meaningRoute = m?.route === "openai" || m?.route === "openrouter" ? m.route : (start.meaning?.route ?? "openrouter");
  const meaningModel = m?.model ?? start.meaning?.model ?? null;
  const meaning =
    meaningModel === null
      ? null
      : { route: meaningRoute, model: meaningModel, providers: meaningRoute === "openrouter" ? (m?.providers ?? start.meaning?.providers ?? []) : [] };
  // The agent: its own choice, else LARA_AGENT, else the tutor's.
  const a = saved.agent;
  const startAgent = start.agent ?? null;
  const agent = a === undefined ? (startAgent ?? ("same-as-tutor" as const)) : a.route === "same-as-tutor" || a.route === undefined ? ("same-as-tutor" as const) : (chat(a, startAgent ?? tutor) ?? ("same-as-tutor" as const));
  return { read, tutor, explainer, meaning, listen: saved.listen?.model ?? DEFAULT_LISTENER, fix: saved.fix?.model ?? DEFAULT_FIXER, agent, fixThink: thinks("fix", saved.fix) };
}

/**
 * "Let it think" for a chat choice: a model through OpenRouter, or one straight to Anthropic or OpenAI whose docs give a
 * switch (direct-models.ts), is told (on unless chosen off); Claude Code, and a model that always thinks, are not.
 */
export function thinking(c: ChatChoice | null, model: Model): Model {
  return c !== null && thinkable(c.route, c.model) ? withReasoning(model, c.think === false ? "off" : "on") : model;
}

/** LARA_TUTOR and LARA_TUTOR_PROVIDERS for lara-larare's tutorModel, from a chat choice. */
export function tutorVars(c: ChatChoice): { LARA_TUTOR: string; LARA_TUTOR_PROVIDERS: string } {
  return c.route === "claude-code" ? { LARA_TUTOR: "claude-code:" + CLAUDE_TUTOR_MODEL, LARA_TUTOR_PROVIDERS: "" } : { LARA_TUTOR: "openrouter:" + c.model, LARA_TUTOR_PROVIDERS: c.providers.join(",") };
}

/** The tutor's start from LARA_TUTOR as lara-larare reads it, or null when it is not set or not understood. */
export function startTutor(choice: { kind: "claude-code"; model: string } | { kind: "openrouter"; model: string; providers: readonly string[] } | { error: string } | null): ChatChoice | null {
  if (choice === null || "error" in choice) return null;
  return choice.kind === "claude-code" ? { route: "claude-code", model: CLAUDE_TUTOR_MODEL, providers: [] } : { route: "openrouter", model: choice.model, providers: choice.providers };
}

/**
 * A reader whose parts are read from the current one at each use, so the routes that hold it see a
 * new choice at once. set replaces the current reader.
 */
export function liveReader(initial: Reader, override: () => Reader | null = () => null): { readonly reader: Reader; set(next: Reader): void; current(): Reader } {
  let shared = initial;
  // A request from a device that keeps its own choice is answered by its own reader (models-api.ts, "around").
  let now = initial;
  const pick = (): Reader => (now = override() ?? shared);
  const reader = {
    get ready() {
      return pick().ready;
    },
    get kind() {
      return pick().kind;
    },
    get model() {
      const r = pick();
      return r.ready ? r.model : undefined;
    },
    get modelName() {
      const r = pick();
      return r.ready ? r.modelName : undefined;
    },
    get providers() {
      const r = pick();
      return r.ready ? r.providers : undefined;
    },
    get fallbackModels() {
      const r = pick();
      return r.ready ? r.fallbackModels : undefined;
    },
    get why() {
      const r = pick();
      return r.ready ? undefined : r.why;
    },
  } as unknown as Reader;
  return { reader, set: (next) => void (shared = next), current: () => shared };
}

/** Built things by key, the few most recent kept: a device's own reader is made once, not at every call. */
export function recent<K, V>(make: (key: K) => V, size = 8): (key: K) => V {
  const kept = new Map<string, V>();
  return (key) => {
    const k = JSON.stringify(key);
    const had = kept.get(k);
    if (had !== undefined) return had;
    const v = make(key);
    kept.set(k, v);
    if (kept.size > size) kept.delete(kept.keys().next().value as string);
    return v;
  };
}

/** The words a live model says when its job has no model now. */
export const MODEL_OFF = "no model is chosen for this job";

/**
 * A model whose calls go to the current one; set replaces it (null: off, and a call is refused
 * before anything is sent).
 */
export function liveModel(initial: Model | null, override: () => Model | null = () => null): { readonly model: Model; set(next: Model | null): void; current(): Model | null } {
  let shared = initial;
  // A request from a device that keeps its own choice goes to its own model (models-api.ts, "around").
  const pick = (): Model | null => override() ?? shared;
  const model = {
    get id() {
      return pick()?.id;
    },
    maxRequests: (r: Request) => pick()?.maxRequests?.(r) ?? 1,
    complete(request: Request) {
      const now = pick();
      if (now === null) return Promise.reject(new ModelError({ kind: "unsupported", message: MODEL_OFF, requests: 0 }));
      return now.complete(request);
    },
  } as Model;
  return { model, set: (next) => void (shared = next), current: () => shared };
}
