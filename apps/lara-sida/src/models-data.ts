/**
 * The Models section of Settings, as plain data: GET /api/models read defensively, the words each job
 * shows (where it runs, the model, its price, today's and this month's spend), the changes a person
 * makes as patches for PUT /api/models, and the choices kept on this device only. The server decides
 * what is offered and checks every change; nothing here invents a model or a price.
 */
import { thinkWords } from "lara-delat";
import { costWords, modelWords, plainPrice, providerWords } from "./settings-data.ts";

export const API_MODELS = "/api/models";

/**
 * The line in Models when the Mac gave no rows. Inside ro with the Mac off (it could not be reached), that is no
 * fault: the rows below are the models this device uses. A Mac that answered badly is said so.
 */
export function modelsFailedWords(macOff: boolean): string {
  return macOff ? "The Mac is off. These are the models this device uses." : "Lära on your Mac did not say which models it uses. Reload to try again.";
}

/** The title of a model this device uses with the Mac off: in its job's row of Models, or named by its job outside one. */
export function awayModelWords(job: "read" | "tutor", inRow: boolean): string {
  if (inRow) return "On this device when the Mac is off";
  return job === "read" ? "Reading" : "Tutor and explainers";
}
/** "Let it think" on, straight to Anthropic or OpenAI: the words the Mac sends for it (lara-server models-api.ts). */
const DIRECT_THINK_WORDS = "Thinking is on: slower, and its thinking is paid as output tokens.";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 300): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const strs = (v: unknown, max = 20): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max).map((x) => x.slice(0, 200)) : []);

export interface Price {
  readonly kind: "list" | "subscription" | "free" | "unknown";
  readonly words: string;
  readonly checked: string | null;
  readonly unverified: boolean;
}
export interface Option {
  readonly model: string;
  readonly name: string | null;
  readonly price: Price;
  readonly sends: string | null;
  /** Straight to Anthropic or OpenAI: "Let it think" can turn this model's thinking off and on. */
  readonly think: boolean;
}
export interface RouteView {
  readonly route: string;
  readonly words: string;
  readonly options: readonly Option[];
  readonly other: boolean;
  /** What this route sends where, for a choice kept on this device. */
  readonly sends: string | null;
}
export interface Spend {
  readonly usd: number | null;
  readonly calls: number;
  readonly unknownCalls: number;
  /** Calls through Claude Code on the subscription: a list price, not a charge. */
  readonly subscriptionCalls: number;
}
export interface JobView {
  readonly job: string;
  readonly title: string;
  readonly routes: readonly RouteView[];
  readonly route: string | null;
  readonly where: string;
  readonly model: string | null;
  readonly name: string | null;
  readonly price: Price;
  readonly sends: string;
  readonly fallbacks: readonly string[] | null;
  readonly providers: readonly string[] | null;
  readonly allowedProviders: readonly string[];
  readonly spend: { readonly today: Spend; readonly month: Spend } | null;
  readonly spendKind: "reported" | "list-price-subscription";
  readonly saved: boolean;
  readonly applies: "now" | "next-start";
  readonly editable: boolean;
  /** Chosen in another section of Settings: the row has a quiet link there instead of a second editor. */
  readonly changeIn: "speech" | null;
  /** "Let it think" for a chat model through OpenRouter or straight to a company where it has a switch, with what thinking costs when on; null where it does not apply. */
  readonly think: { readonly on: boolean; readonly words: string | null } | null;
}

/** Where a row chosen elsewhere links, and its words. */
export const CHANGE_IN: Readonly<Record<"speech", { readonly href: string; readonly words: string }>> = { speech: { href: "#speech-sect", words: "Change in Speech" } };

const NOT_KNOWN: Price = { kind: "unknown", words: "Price not known", checked: null, unverified: false };
const KINDS = ["list", "subscription", "free", "unknown"] as const;

function readPrice(v: unknown): Price {
  if (!isObj(v)) return NOT_KNOWN;
  const kind = (KINDS as readonly unknown[]).includes(v.kind) ? (v.kind as Price["kind"]) : "unknown";
  return { kind, words: str(v.words, 80) ?? NOT_KNOWN.words, checked: str(v.checked, 20), unverified: v.unverified === true };
}

const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
function readSpend(v: unknown): Spend {
  const o = isObj(v) ? v : {};
  return { usd: typeof o.usd === "number" && Number.isFinite(o.usd) && o.usd >= 0 ? o.usd : null, calls: count(o.calls), unknownCalls: count(o.unknownCalls), subscriptionCalls: count(o.subscriptionCalls) };
}

function readJob(v: unknown): JobView | null {
  if (!isObj(v)) return null;
  const job = str(v.job, 20);
  const title = str(v.title, 80);
  if (job === null || title === null) return null;
  const routes = Array.isArray(v.routes)
    ? v.routes.filter(isObj).map((r) => ({
        route: str(r.route, 30) ?? "",
        words: str(r.words, 80) ?? "",
        options: Array.isArray(r.options) ? r.options.filter(isObj).map((o) => ({ model: str(o.model, 200) ?? "", name: str(o.name, 80), price: readPrice(o.price), sends: str(o.sends, 400), think: o.think === true })).filter((o) => o.model !== "") : [],
        other: r.other === true,
        sends: str(r.sends, 400),
      }))
    : [];
  const s = isObj(v.spend) ? { today: readSpend(v.spend.today), month: readSpend(v.spend.month) } : null;
  return {
    job,
    title,
    routes,
    route: str(v.route, 30),
    where: str(v.where, 120) ?? "",
    model: str(v.model, 200),
    name: str(v.name, 80),
    price: readPrice(v.price),
    sends: str(v.sends, 400) ?? "",
    fallbacks: Array.isArray(v.fallbacks) ? strs(v.fallbacks, 4) : null,
    providers: Array.isArray(v.providers) ? strs(v.providers, 8) : null,
    allowedProviders: strs(v.allowedProviders, 8),
    spend: s,
    spendKind: v.spendKind === "list-price-subscription" ? "list-price-subscription" : "reported",
    saved: v.saved === true,
    applies: v.applies === "next-start" ? "next-start" : "now",
    editable: v.editable === true,
    changeIn: v.changeIn === "speech" ? "speech" : null,
    think: isObj(v.think) && typeof v.think.on === "boolean" ? { on: v.think.on, words: str(v.think.words, 300) } : null,
  };
}

/** The jobs GET /api/models sent; [] when the answer does not read. */
export function parseModels(v: unknown): JobView[] {
  if (!isObj(v) || !Array.isArray(v.jobs)) return [];
  return v.jobs.map(readJob).filter((j): j is JobView => j !== null);
}

/** A model as a person reads it: the catalog's name, or the id in words ("Qwen 3.8 27B"). */
export const modelName = (model: string, name: string | null = null): string => name ?? modelWords(model);

/** The price with the day it was read, for Details: "$0.0045 a minute · checked 2026-12-20", "Price not known". */
export function priceWords(p: Price): string {
  if (p.kind !== "list" || p.checked === null) return p.words;
  return p.words + " · " + (p.unverified ? "reported " + p.checked + ", unverified" : "checked " + p.checked);
}

/** The price said once, plainly: "free", "on your Claude plan", "price not known", "under a cent a minute", "$4 per million characters". */
export function priceShort(p: Price): string {
  if (p.kind === "free") return "free";
  if (p.kind === "subscription") return "on your Claude plan";
  if (p.kind === "unknown") return "price not known";
  return plainPrice(p.words);
}

/**
 * What a job has cost, only when it has cost something this month: "Spent this month: $0.04", "Spent this month: under
 * a cent"; calls on the Claude plan said to be at list price. Null when nothing was spent: no "nothing yet" lines.
 */
export function spendWords(j: Pick<JobView, "spend">): string | null {
  const m = j.spend?.month;
  if (m === undefined || m.calls === 0) return null;
  if (m.usd === null) return m.unknownCalls > 0 ? "Spent this month: cost not reported" : null;
  if (m.usd <= 0 && m.unknownCalls === 0) return null;
  const line = "Spent this month: " + costWords(m.usd) + (m.unknownCalls > 0 ? ", and " + m.unknownCalls + " not reported" : "");
  if (m.subscriptionCalls === 0) return line;
  return line + (m.subscriptionCalls === m.calls ? " at list price, on your Claude plan" : ", partly at list price on your Claude plan");
}

/** The line under a job's title, at rest: the model and its price, once: "Qwen 3.8 27B · price not known". */
export function summaryWords(j: Pick<JobView, "model" | "name" | "where" | "route" | "price">): string {
  if (j.model === null) return j.where;
  const name = modelName(j.model, j.name);
  if (j.route === "same-as-tutor") return name + " · same as the tutor";
  return name + " · " + priceShort(j.price);
}

/** The price of a model on a route, from what the server offered; "Price not known" for a typed one. */
export function priceOf(j: JobView, route: string | null, model: string | null): Price {
  if (model === null) return NOT_KNOWN;
  if (route === j.route && model === j.model) return j.price;
  return j.routes.find((r) => r.route === route)?.options.find((o) => o.model === model)?.price ?? NOT_KNOWN;
}

// ---- changes ---------------------------------------------------------------------------------------

/** One job's choice, as PUT /api/models takes it. */
export interface Choice {
  readonly route?: string;
  readonly model?: string;
  readonly fallbacks?: readonly string[];
  readonly providers?: readonly string[];
  /** "Let it think" (lara-delat think.ts). */
  readonly think?: boolean;
}

/** The choice the job shows now, whole, so a change to one part keeps the rest. */
export function choiceOf(j: JobView): Choice | null {
  if (j.route === "catalog") return j.model === null ? null : { model: j.model };
  if (j.route === null) return null;
  if (j.route === "same-as-tutor") return { route: "same-as-tutor" };
  return {
    route: j.route,
    ...(j.model !== null ? { model: j.model } : {}),
    ...(j.route === "openrouter" && j.fallbacks !== null && j.job === "read" ? { fallbacks: j.fallbacks } : {}),
    ...(j.route === "openrouter" && j.providers !== null ? { providers: j.providers } : {}),
    ...(j.route !== "claude-code" && j.think !== null ? { think: j.think.on } : {}),
  };
}

/** "Let it think" turned on or off; the rest kept. Fixing keeps only this part here (its model is chosen in Speech). */
export function thinkChoice(j: JobView, on: boolean): Choice {
  return j.job === "fix" ? { think: on } : { ...(choiceOf(j) ?? {}), think: on };
}

/** Moving to another route: its first model, and on OpenRouter the allowed providers in order. */
export function routeChoice(j: JobView, route: string): Choice {
  if (route === "same-as-tutor") return { route };
  const first = j.routes.find((r) => r.route === route)?.options[0]?.model;
  return { route, ...(first !== undefined ? { model: first } : {}), ...(route === "openrouter" && j.allowedProviders.length > 0 ? { providers: j.allowedProviders } : {}) };
}

/** Another model on the same route; the rest kept. */
export function modelChoice(j: JobView, model: string): Choice {
  const c = choiceOf(j) ?? {};
  return j.route === "catalog" ? { model } : { ...c, model };
}

export function providersChoice(j: JobView, providers: readonly string[]): Choice {
  return { ...(choiceOf(j) ?? {}), providers };
}

export function fallbacksChoice(j: JobView, fallbacks: readonly string[]): Choice {
  return { ...(choiceOf(j) ?? {}), fallbacks };
}

/** The list with slug moved by delta (-1 up, +1 down); the same list at an end. */
export function moveProvider(list: readonly string[], slug: string, delta: -1 | 1): string[] {
  const i = list.indexOf(slug);
  const k = i + delta;
  if (i < 0 || k < 0 || k >= list.length) return [...list];
  const out = [...list];
  [out[i], out[k]] = [out[k]!, out[i]!];
  return out;
}

/** The list with slug taken out, or added at the end; never empty, never outside the allowed list. */
export function toggleProvider(list: readonly string[], allowed: readonly string[], slug: string): string[] {
  if (!allowed.includes(slug)) return [...list];
  if (list.includes(slug)) return list.length > 1 ? list.filter((s) => s !== slug) : [...list];
  return [...list, slug];
}

/** A typed OpenAI-compatible id: vendor/name with an optional :variant, at most 200 characters. */
export const isTypedModelId = (v: string): boolean => v.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(v);

/** The words after a saved change. */
export function savedWords(j: JobView): string {
  return j.applies === "next-start" ? "Saved for all your devices. Lära on your Mac uses it from its next start." : "Saved for all your devices.";
}

export const providerName = providerWords;

// ---- this device only -------------------------------------------------------------------------------

/** Where this device keeps the choices it does not share. */
export const LOCAL_KEY = "lara.models.thisDevice";

/** The kept local choices, by job; what does not read is dropped. */
export function readLocal(raw: string | null): Record<string, Choice> {
  if (raw === null) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!isObj(v)) return {};
    const out: Record<string, Choice> = {};
    for (const [job, c] of Object.entries(v)) {
      if (!isObj(c)) continue;
      const route = str(c.route, 30);
      const model = str(c.model, 200);
      out[job] = {
        ...(route !== null ? { route } : {}),
        ...(model !== null ? { model } : {}),
        ...(Array.isArray(c.fallbacks) ? { fallbacks: strs(c.fallbacks, 4) } : {}),
        ...(Array.isArray(c.providers) ? { providers: strs(c.providers, 8) } : {}),
        ...(typeof c.think === "boolean" ? { think: c.think } : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** The header the Mac reads a device's own choices from (lara-server's models-api.ts, "around"). */
export const DEVICE_MODELS_HEADER = "x-lara-models";

/** This device's own choices as JSON for one request to the Mac's /api/, or null when it keeps none (or the path is not one). */
function deviceModelsJson(path: string, read: () => string | null): string | null {
  if (!path.startsWith("/api/") || path === API_MODELS) return null;
  let raw: string | null;
  try {
    raw = read();
  } catch {
    return null;
  }
  const { meaning: _shared, ...mine } = readLocal(raw);
  return Object.keys(mine).length === 0 ? null : JSON.stringify(mine);
}

/**
 * The header for one request: this device's own choices, on the Mac's /api/ requests only, or null
 * when it keeps none. Search by meaning is never chosen per device (the Mac keeps one index per model).
 * A browser only: ro's bridge sends no header but content-type and accept (transport.ts); inside ro the
 * same choices go as a query field (deviceModelsPath).
 */
export function deviceModelsHeaders(path: string, read: () => string | null): Record<string, string> | null {
  const mine = deviceModelsJson(path, read);
  return mine === null ? null : { [DEVICE_MODELS_HEADER]: mine };
}

/** The query field the Mac reads the same choices from when no header can carry them (lara-server models-api.ts). */
export const DEVICE_MODELS_QUERY = "lara-models";
/** The longest path ro's request takes (BRIDGE.md, "request"). */
export const HOST_PATH_MAX = 2048;

/** UTF-8 text as unpadded base64url: plain URL characters, so ro takes the path. */
export function base64url(text: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The path for one request inside ro, with this device's own choices as the lara-models field (the JSON as base64url),
 * checked by the Mac as strictly as the header. The path as it is when the device keeps none, or when the field would
 * make it longer than ro takes (the shared choices are used then).
 */
export function deviceModelsPath(path: string, read: () => string | null): string {
  const mine = deviceModelsJson(path, read);
  if (mine === null) return path;
  const next = path + (path.includes("?") ? "&" : "?") + DEVICE_MODELS_QUERY + "=" + base64url(mine);
  return next.length <= HOST_PATH_MAX ? next : path;
}

/** A job as this device shows it: its own choice over the shared one, with the price the server offered for it. */
export function withLocal(j: JobView, local: Choice | undefined): JobView {
  if (local === undefined) return j;
  const route = local.route ?? j.route;
  const model = local.model ?? j.model;
  const r = j.routes.find((x) => x.route === route);
  const opt = r?.options.find((o) => o.model === model);
  return {
    ...j,
    route,
    model,
    name: opt?.name ?? (route === j.route && model === j.model ? j.name : null),
    where: r !== undefined && r.words !== "" ? r.words : j.where,
    price: priceOf(j, route, model),
    // What is sent where follows this device's choice; never the shared one's line for another route or model.
    sends: opt?.sends ?? (route === j.route && model === j.model ? j.sends : (r?.sends ?? "")),
    providers: local.providers ?? (route === "openrouter" ? j.providers : null),
    fallbacks: local.fallbacks ?? (route === "openrouter" ? j.fallbacks : null),
    // Thinking follows this device's choice; only a model through OpenRouter, or a direct one with a switch, is told.
    think: !(route === "openrouter" || opt?.think === true) ? null : local.think !== undefined ? { on: local.think, words: local.think ? (route === "openrouter" ? thinkWords() : DIRECT_THINK_WORDS) : null } : route === j.route || route === "openrouter" ? j.think : null,
  };
}
