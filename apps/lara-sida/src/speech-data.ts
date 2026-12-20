/**
 * Speech to text on the page, as plain data (the button is speech-button.ts, Settings › Speech is speech-settings.ts):
 * the Mac's answer to GET /api/speech read and kept for when the Mac is off, the plan of one turn (which listener and
 * fixer run, by which route, what is said once about where the voice goes and what it costs), the page's terms when
 * "Use the page for spelling" is on, and where the words land in a text box.
 *
 * tal's catalog holds the providers' addresses; the page never needs them (the Mac or ro holds the address and
 * the key), so this file takes the listeners from the Mac's answer and imports none of tal's catalog constants.
 */
import {
  APPLE_DICTATION,
  type DailyCap,
  fixerAvailability,
  fixerOf,
  type FixerSpec,
  type ListenerSpec,
  listenerAvailability,
  listenerCost,
  type MicConfig,
  pageTerms,
  type PageTerms,
  type Route,
  type SpeechEnv,
  type SpeechSettings,
  type SpeechTotals,
  turnCost,
} from "tal";
import { type FixerModel, fixerModel, fixerRefusal, listenerRefusal } from "lara-delat";

export const API_SPEECH = "/api/speech";
export const API_SPEECH_SETTINGS = "/api/speech/settings";
export const API_SPEECH_TRANSCRIBE = "/api/speech/transcribe";
export const API_SPEECH_FIX = "/api/speech/fix";
/** Where the Mac's last answer is kept on this device, for when the Mac is off. */
export const SPEECH_CACHE_KEY = "lara.speech";
/** This device's own speech settings ("Only on this device"), sent with each of its calls; absent: the shared ones. */
export const SPEECH_OWN_KEY = "lara.speech.thisDevice";

/**
 * Speech settings that read (tal) and keep Lära's provider rule: a listener on an allowed host, a chat fixer from the
 * list. Null for anything else, so a copy kept on a device or synced in the log is never used past the rule.
 */
export function checkedSpeech(v: unknown): SpeechSettings | null {
  // Read here by shape, as readSpeechWire reads the Mac's (tal's readSettings would bring tal's catalog, with its
  // addresses, into the page); the Mac checks them with tal again at each call. A custom listener is never taken.
  if (!isObj(v) || v.custom !== undefined) return null;
  if (typeof v.listener !== "string" || v.listener.length > 100 || typeof v.sendContext !== "boolean" || typeof v.maxSeconds !== "number" || !Number.isFinite(v.maxSeconds) || v.maxSeconds <= 0 || v.maxSeconds > 3600) return null;
  if (v.mode !== "push-to-talk" && v.mode !== "tap-to-toggle") return null;
  if (v.fixer !== "none" && v.fixer !== "keywords" && v.fixer !== "harness" && v.fixer !== "chat") return null;
  if (v.fixer === "chat" ? fixerRefusal(typeof v.fixerModel === "string" ? v.fixerModel : undefined) !== null : v.fixerModel !== undefined) return null;
  if (v.language !== undefined && (typeof v.language !== "string" || !/^[a-z]{2,3}$/u.test(v.language))) return null;
  return v as unknown as SpeechSettings;
}

/** The Mac's answer with other settings (this device's own, or the log's with the Mac off): the listener follows them. */
export function withSpeechSettings(wire: SpeechWire, settings: SpeechSettings | null): SpeechWire {
  if (settings === null) return wire;
  const listener = wire.listeners.find((l) => l.id === settings.listener) ?? APPLE_DICTATION;
  return { ...wire, settings: { ...settings, listener: listener.id }, listener };
}

/** What the Mac says at GET /api/speech. */
export interface SpeechWire {
  readonly settings: SpeechSettings;
  /** The listeners Lära offers, Apple dictation first. */
  readonly listeners: readonly ListenerSpec[];
  /** The listener the settings name (a custom one too). */
  readonly listener: ListenerSpec;
  readonly fixerModels: readonly FixerModel[];
  readonly macKeys: readonly string[];
  readonly harness: boolean;
  readonly chatModels: readonly string[];
  readonly today: SpeechTotals | null;
  readonly cap: DailyCap;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").map((s) => s.slice(0, 200)) : []);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

function readListener(v: unknown): ListenerSpec | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.name !== "string" || (v.capture !== "system" && v.capture !== "audio") || !isObj(v.price)) return null;
  if (typeof v.needs !== "string" || typeof v.sendsTo !== "string" || typeof v.takesPrompt !== "boolean") return null;
  const ep = v.endpoint;
  if (v.capture === "audio") {
    if (!isObj(ep) || typeof ep.host !== "string" || typeof ep.keyName !== "string" || typeof ep.model !== "string" || (ep.shape !== "multipart" && ep.shape !== "json-base64")) return null;
    // A listener outside Lära's provider rule is never offered, whatever the answer held.
    if (listenerRefusal({ host: ep.host, shape: ep.shape }) !== null) return null;
  }
  return v as unknown as ListenerSpec;
}

/** The Mac's answer, read; null when it does not read. */
export function readSpeechWire(v: unknown): SpeechWire | null {
  if (!isObj(v) || !isObj(v.settings) || !Array.isArray(v.listeners)) return null;
  const s = v.settings;
  if (typeof s.listener !== "string" || typeof s.fixer !== "string" || typeof s.sendContext !== "boolean" || typeof s.maxSeconds !== "number" || (s.mode !== "push-to-talk" && s.mode !== "tap-to-toggle")) return null;
  const listeners = v.listeners.map(readListener).filter((l): l is ListenerSpec => l !== null);
  if (!listeners.some((l) => l.id === "apple-dictation")) listeners.unshift(APPLE_DICTATION);
  const listener = readListener(v.listener) ?? listeners.find((l) => l.id === s.listener) ?? APPLE_DICTATION;
  const t = v.today;
  const today =
    isObj(t) && num(t.turns) !== undefined && num(t.seconds) !== undefined && num(t.usd) !== undefined
      ? { turns: num(t.turns)!, seconds: num(t.seconds)!, usd: num(t.usd)!, unknownCostTurns: num(t.unknownCostTurns) ?? 0 }
      : null;
  const cap = isObj(v.cap) ? { ...(num(v.cap.seconds) !== undefined ? { seconds: num(v.cap.seconds)! } : {}), ...(num(v.cap.usd) !== undefined ? { usd: num(v.cap.usd)! } : {}) } : {};
  const models = Array.isArray(v.fixerModels) ? v.fixerModels.filter((m): m is FixerModel => isObj(m) && typeof m.id === "string" && fixerModel(m.id) !== undefined).map((m) => fixerModel(m.id)!) : [];
  return {
    settings: s as unknown as SpeechSettings,
    listeners,
    listener,
    fixerModels: models,
    macKeys: strings(v.macKeys),
    harness: v.harness === true,
    chatModels: strings(v.chatModels).filter((m) => fixerModel(m) !== undefined),
    today,
    cap,
  };
}

/** Where a device's connections go: their names and hosts only. */
export interface DeviceConnection {
  readonly name: string;
  readonly host: string;
}

/** What the page knows about where it runs. */
export interface Where {
  /** The Mac answered GET /api/speech just now. */
  readonly macReachable: boolean;
  readonly deviceConnections: readonly DeviceConnection[];
  /** getUserMedia and MediaRecorder are both here. */
  readonly audioCapture: boolean;
}

/** tal's environment: the Mac's keys and models when it answered, this device's connections, and whether audio can be recorded. */
export function speechEnv(wire: SpeechWire | null, where: Where): SpeechEnv {
  const deviceChat = where.deviceConnections.some((c) => c.host === "openrouter.ai") ? (wire?.fixerModels ?? []).map((m) => m.id) : [];
  const macChat = where.macReachable ? (wire?.chatModels ?? []) : [];
  return {
    macReachable: where.macReachable,
    macKeys: where.macReachable ? (wire?.macKeys ?? []) : [],
    deviceConnections: where.deviceConnections,
    audioCapture: where.audioCapture,
    harness: where.macReachable && (wire?.harness ?? false),
    chatModels: [...new Set([...macChat, ...deviceChat])],
  };
}

/** Said when this device cannot record at all (a custom scheme that is not a secure context, or no microphone API). */
export const NO_MICROPHONE = "No microphone here. Use the keyboard's mic key.";

const sentence = (s: string): string => (s === "" ? s : s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : "."));
/** tal's reasons name "Settings › Applets"; on this device that is ro's (the host browser, called Zephium before). */
const zephiums = (s: string): string => s.replace(/(?<!ro's )Settings › Applets/g, "ro's Settings › Applets");

/** One turn's plan: who listens and fixes, by which route, and what the button says. */
export interface SpeechPlan {
  readonly listener: ListenerSpec;
  readonly route: Route;
  readonly fixer: FixerSpec;
  /** Where the fixer runs; null when nothing is fixed (or the listener's key terms are the fix). */
  readonly fixVia: "mac" | "device" | null;
  readonly fixerModel: FixerModel | null;
  /** The page's terms go with the recording or to the fixer. */
  readonly sendsContext: boolean;
  readonly config: MicConfig;
  /** Why the chosen listener or fixer is not used here, in plain words; null when it is. */
  readonly note: string | null;
}

/** The plan for this place, from the owner's settings and what is here. contextChars: the length of the terms' prompt. */
export function planSpeech(wire: SpeechWire | null, env: SpeechEnv, contextChars: number): SpeechPlan {
  const settings = wire?.settings;
  const mode = settings?.mode ?? "tap-to-toggle";
  const maxSeconds = settings?.maxSeconds ?? 120;
  let listener = wire?.listener ?? APPLE_DICTATION;
  let route: Route = { via: "system" };
  const notes: string[] = [];
  if (listener.capture === "audio") {
    const a = listenerAvailability(listener, env);
    if (a.available) route = a.route;
    else {
      notes.push(env.audioCapture ? zephiums(a.reason) : NO_MICROPHONE);
      listener = APPLE_DICTATION;
    }
  }
  const model = settings?.fixer === "chat" ? (fixerModel(settings.fixerModel) ?? null) : null;
  let fixer = fixerOf(settings?.fixer ?? "none", model !== null ? { model: model.name, ...(model.price !== undefined ? { price: model.price } : {}) } : undefined);
  let fixVia: "mac" | "device" | null = null;
  if (fixer.id === "chat" || fixer.id === "harness") {
    const f = fixerAvailability(fixer, listener, env, model?.id);
    if (f.available) fixVia = fixer.id === "harness" || (env.macReachable && (wire?.chatModels ?? []).includes(model?.id ?? "")) ? "mac" : "device";
    else {
      notes.push(zephiums(f.reason));
      fixer = fixerOf("none");
    }
  } else if (fixer.id === "keywords" && listener.keyTerms === null) fixer = fixerOf("none");
  const fixing = fixVia !== null;
  const sendsContext = (settings?.sendContext ?? false) && (fixing || (listener.capture === "audio" && (listener.takesPrompt || listener.keyTerms !== null)));
  const disclosure = goesLine(listener, fixing ? fixer : null, model, sendsContext);
  const estimate = estimateLine(listener, fixing ? fixer : fixerOf("none"), maxSeconds, sendsContext ? contextChars : 0);
  return {
    listener,
    route,
    fixer,
    fixVia,
    fixerModel: fixing ? model : null,
    sendsContext,
    config: { mode, system: listener.capture === "system", fixing, maxSeconds, disclosure, estimate },
    note: notes.length > 0 ? notes.join(" ") : null,
  };
}

/** Where a listener's voice goes, in a few words. */
function voiceTo(listener: ListenerSpec): string {
  const ep = listener.endpoint;
  if (ep === undefined) return "";
  return ep.host === "openrouter.ai" ? "Together, through OpenRouter" : ep.host === "api.openai.com" ? "OpenAI" : ep.host;
}

/**
 * What is sent where, in one plain line, said once: "Your voice goes to Together, through OpenRouter, with this
 * page's names; the words go to DeepSeek V4.1 Flash." Apple dictation's own line when nothing else is sent.
 */
export function goesLine(listener: ListenerSpec, fixer: FixerSpec | null, model: FixerModel | null, context: boolean): string {
  const fixTo = fixer === null ? "" : fixer.id === "harness" ? "Claude Code on your Mac" : fixer.id === "chat" ? (model?.name ?? "the chat model") : "";
  const hinted = context && listener.capture === "audio" && (listener.takesPrompt || listener.keyTerms !== null);
  const parts: string[] = [];
  if (listener.capture === "audio") parts.push((hinted ? "your voice and this page's names go to " : "your voice goes to ") + voiceTo(listener));
  else parts.push("Apple's dictation writes out your voice, and Lära gets only the text");
  if (fixTo !== "") parts.push((context ? (hinted ? "the words and the names go to " : "the words and this page's names go to ") : "the words go to ") + fixTo);
  return sentence(parts.join("; "));
}

/** About what a turn of the longest length costs, in one short sentence; "" when it is free. */
export function estimateLine(listener: ListenerSpec, fixer: FixerSpec, seconds: number, contextChars: number): string {
  const all = turnCost(listener, fixer, seconds, contextChars);
  if (all.kind === "free" || (all.usd === 0 && all.kind !== "unknown")) return "";
  if (all.usd !== null) return sentence(all.words);
  const l = listenerCost(listener, seconds);
  if (l.usd === null) return "The price is not known.";
  return l.usd === 0 ? "Fixing's price is not known yet." : sentence(l.words + ", plus fixing");
}

/** The page's terms when they may be sent; none when context is off or the page holds no converted text. */
export function contextTerms(pageText: string, on: boolean): PageTerms {
  if (!on || pageText.trim() === "") return { terms: [], prompt: "", keyterms: [] };
  return pageTerms(pageText);
}

/** The words put at the caret, with a space between them and the words around when needed; the caret goes after them. */
export function insertAt(value: string, start: number, end: number, text: string): { readonly value: string; readonly caret: number } {
  const a = Math.max(0, Math.min(value.length, Math.min(start, end)));
  const b = Math.max(a, Math.min(value.length, Math.max(start, end)));
  const before = value.slice(0, a);
  const after = value.slice(b);
  const lead = before !== "" && !/\s$/u.test(before) ? " " : "";
  const tail = after !== "" && !/^[\s.,;:!?)]/u.test(after) ? " " : "";
  const put = lead + text.trim() + tail;
  return { value: before + put + after, caret: before.length + lead.length + text.trim().length };
}

/** What dictation typed into a field: the changed part between the text before and after. */
export function dictatedPart(before: string, after: string): { readonly start: number; readonly end: number; readonly text: string } {
  let s = 0;
  while (s < before.length && s < after.length && before[s] === after[s]) s++;
  let e = 0;
  while (e < before.length - s && e < after.length - s && before[before.length - 1 - e] === after[after.length - 1 - e]) e++;
  return { start: s, end: after.length - e, text: after.slice(s, after.length - e) };
}

function money(usd: number): string {
  if (usd === 0) return "$0";
  return "$" + (usd < 0.01 ? String(Number(usd.toPrecision(2))) : usd.toFixed(usd < 1 ? 3 : 2));
}

/** A listener's price as Settings says it: "$0.00045 a minute", "free". */
export function priceWords(spec: ListenerSpec): string {
  const p = spec.price;
  if (p.per === "free") return "free";
  if (p.per === "second") return money(p.usd * 60) + " a minute";
  if (p.per === "minute") return money(p.usd) + " a minute";
  if (p.per === "subscription") return "on your subscription";
  return "price not known";
}

/** A fixer model's price as Settings says it. */
export function fixerPriceWords(m: FixerModel | null, id: string): string {
  if (id === "none") return "free";
  if (id === "harness") return "on your Claude subscription, no charge per call";
  if (id === "keywords") return "no extra call";
  if (m?.price === undefined) return "price not known yet; each turn's cost shows after it";
  return money(m.price.inputPerMTokUsd) + " in, " + money(m.price.outputPerMTokUsd) + " out, per million tokens";
}

/** "About $0.027 for an hour of talking", from tal's cost functions; the fixer's part when it is known. */
export function hourLine(listener: ListenerSpec, fixer: FixerSpec, contextChars: number): string {
  const all = turnCost(listener, fixer, 3600, contextChars);
  if (all.usd !== null) return all.kind === "estimate" ? "About " + money(all.usd) + " for an hour of talking." : listener.capture === "system" && fixer.id === "none" ? "Free." : sentence(all.words);
  const l = listenerCost(listener, 3600);
  return l.usd === null ? "Price not known." : "About " + money(l.usd) + " for an hour of talking, plus fixing, whose price is not known yet.";
}

/** Today's spend as Settings says it. */
export function todayWords(today: SpeechTotals | null, cap: DailyCap): string {
  if (today === null) return "Today's spend is not known: the Mac is not answering.";
  const minutes = Math.round(today.seconds / 6) / 10;
  const parts = ["Today: " + money(today.usd) + (today.unknownCostTurns > 0 ? " and " + today.unknownCostTurns + " of unknown cost" : "") + ", " + minutes + " minutes of talking."];
  const limits: string[] = [];
  if (cap.seconds !== undefined) limits.push(Math.round(cap.seconds / 60) + " minutes");
  if (cap.usd !== undefined) limits.push("$" + cap.usd.toFixed(2));
  if (limits.length > 0) parts.push("The Mac stops at " + limits.join(" or ") + " a day.");
  return parts.join(" ");
}
