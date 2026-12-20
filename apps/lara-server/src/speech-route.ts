/**
 * Speech to text on the Mac (CONTRACT.md, "Speech"). tal does the work; this route holds the key, the owner's
 * settings, the daily cap and the ledger:
 *   GET  /api/speech              what is available and why not: the settings, the listeners with their prices, the
 *                                 chat models for fixing, the key NAMES the Mac has (never a value), whether Claude Code
 *                                 is there, today's spend and the cap
 *   PUT  /api/speech/settings     { settings } -> the owner's choices, checked (tal's readSettings and Lära's provider rule)
 *   POST /api/speech/transcribe   multipart/form-data (file, seconds, terms?) or JSON { audio, mediaType, seconds, terms? }
 *                                 -> tal's TranscribeResult; at most 26 MB
 *   POST /api/speech/fix          { raw, terms? } -> tal's FixOutcome, from the chosen chat model or Claude Code
 * The key is read from the environment at each call and never kept. A provider's refusal, a missing key or the day's cap
 * is an answer of 200 with ok false and plain words: Lära answered, the provider did not. Every turn is a line in
 * <data>/ledger-speech.jsonl (seconds, choices, cost; never the audio or the text), and each outside call a line in
 * <data>/ledger-speech-calls.jsonl in uttag's ledger shape. Host and Origin are checked by the server before this.
 */
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type CostPart,
  type DailyCap,
  type FixOutcome,
  fetchUpload,
  fixerOf,
  type FixerSpec,
  LISTENERS,
  listenCallEntry,
  listenerCost,
  listenerOf,
  type ListenerSpec,
  readSettings,
  runFix,
  type SpeechErrorKind,
  type SpeechLedgerEntry,
  speechEntry,
  type SpeechSettings,
  type SpeechTotals,
  speechTotals,
  transcribe,
  type TranscribeResult,
  type Transport as TalTransport,
  withinCap,
} from "tal";
import { claudeCode, fetchTransport, type LedgerEntry, type Model, openAiCompatible, withReasoning } from "uttag";
import { FIXER_MODELS, fixerModel, fixerRefusal, keyVariable, listenerRefusal, OWNER_SPEECH_DEFAULT, routedBody, SPEECH_LISTEN_PROVIDERS } from "lara-delat";
import { privateTextFile, type TextFile } from "./files.ts";
import type { LoggedSetting } from "./models-store.ts";
import { localDay } from "./reader.ts";

export const API_SPEECH = "/api/speech";
export const API_SPEECH_SETTINGS = "/api/speech/settings";
export const API_SPEECH_TRANSCRIBE = "/api/speech/transcribe";
export const API_SPEECH_FIX = "/api/speech/fix";
/** A recording's request: the provider's 25 MB and the fields around it. */
export const MAX_TRANSCRIBE_BODY = 26 * 1024 * 1024;
export const MAX_SPEECH_JSON = 64 * 1024;
/** The most page terms taken, and their length, as tal's pageTerms gives them. */
export const MAX_TERMS = 50;
export const MAX_TERM_CHARS = 50;
export const MAX_PROMPT_CHARS = 480;
export const MAX_FIX_CHARS = 20_000;
/** Claude Code's model for fixing: small and quick, on the subscription. */
export const HARNESS_FIX_MODEL = "haiku";
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

export const isSpeechPath = (path: string): boolean => path === API_SPEECH || path.startsWith(API_SPEECH + "/");

/** Who fixes, as the route builds its model. */
export type FixChoice = { readonly kind: "chat"; readonly model: string; readonly providers: readonly string[] } | { readonly kind: "harness" };

export interface SpeechRouteDeps {
  readonly dataDir: string;
  /** Read at each call. */
  readonly env: (name: string) => string | undefined;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly log: (line: string) => void;
  /** The day's cap (--speech-daily-seconds, --speech-daily-usd); absent fields: no cap. */
  readonly cap: DailyCap;
  /** Claude Code can run on this Mac. */
  readonly harness: boolean;
  /** The model that fixes; tests give a fake. Left out: OpenRouter for a chat model, Claude Code for the harness. */
  readonly fixModel?: (choice: FixChoice) => Model;
  /** "Let it think" for fixing with a chat model (Settings › Models); off when absent. */
  readonly fixThink?: () => boolean;
  /**
   * The shared log: a kept change is also a settings.set with a speech part, so every device sees it (and uses it with
   * the Mac off); the log's newest speech part that passes is used over the file. Left out: the file only.
   */
  readonly synced?: { readonly entries: () => Promise<readonly LoggedSetting[]>; readonly append: (settings: SpeechSettings) => Promise<unknown> };
}

/** The log's newest speech part that reads and passes Lära's rule; null when none (or the newest forgets it). */
export function loggedSpeech(entries: readonly LoggedSetting[]): SpeechSettings | null {
  let out: SpeechSettings | null = null;
  for (const { entry } of entries) {
    if (entry.kind !== "settings.set") continue;
    const p = entry.payload as { patch?: { speech?: unknown } } | null;
    if (p?.patch === undefined || !("speech" in p.patch) || p.patch.speech === undefined) continue;
    if (p.patch.speech === null) {
      out = null;
      continue;
    }
    const checked = settingsProblems(p.patch.speech);
    if (checked.settings !== null) out = checked.settings;
  }
  return out;
}

/** A device's own settings sent with one call ("Only on this device"): used for that call when they pass; else null. */
export function ownSettings(v: unknown): SpeechSettings | null {
  if (v === undefined || v === null) return null;
  let raw: unknown = v;
  if (typeof v === "string") {
    if (v.length > MAX_SPEECH_JSON) return null;
    try {
      raw = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return settingsProblems(raw).settings;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The settings as kept, or the owner's choice when none are kept or they no longer read. */
export function keptSettings(text: string | null): SpeechSettings {
  if (text !== null) {
    try {
      const read = readSettings(JSON.parse(text));
      if (read.ok) return read.settings;
    } catch {
      // a damaged file falls back to the owner's choice
    }
  }
  const fallback = readSettings(OWNER_SPEECH_DEFAULT);
  if (!fallback.ok) throw new Error("the owner's speech default does not read: " + fallback.reasons.join(" "));
  return fallback.settings;
}

/** Settings › Speech as kept in the data folder (speech.json), or the owner's default: for Settings › Models. */
export const speechSettingsOf =
  (dataDir: string, entries?: () => Promise<readonly LoggedSetting[]>) =>
  async (): Promise<SpeechSettings> =>
    (entries !== undefined ? loggedSpeech(await entries().catch(() => [])) : null) ?? keptSettings(await privateTextFile(join(dataDir, "speech.json")).read().catch(() => null));

/** Why settings may not be kept: tal's reasons, then Lära's provider rule. Empty when they may. */
export function settingsProblems(raw: unknown): { readonly settings: SpeechSettings | null; readonly reasons: readonly string[] } {
  const read = readSettings(raw);
  if (!read.ok) return { settings: null, reasons: read.reasons };
  const s = read.settings;
  const reasons: string[] = [];
  const l = listenerRefusal(listenerOf(s).endpoint);
  if (l !== null) reasons.push(l);
  if (s.fixer === "chat") {
    const f = fixerRefusal(s.fixerModel);
    if (f !== null) reasons.push(f);
  }
  return { settings: reasons.length === 0 ? s : null, reasons };
}

/** The page's terms, checked: at most MAX_TERMS strings of at most MAX_TERM_CHARS plain characters; null when they do not read. */
export function readTerms(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_TERMS) return null;
  const out: string[] = [];
  for (const t of v) {
    if (typeof t !== "string" || t.trim() === "" || t.length > MAX_TERM_CHARS || /[\u0000-\u001f]/u.test(t)) return null;
    out.push(t.trim());
  }
  return out;
}

/** The terms as a listener's prompt, cut to MAX_PROMPT_CHARS between terms, as tal's pageTerms writes it. */
export function promptOf(terms: readonly string[]): string {
  let out = "";
  for (const t of terms) {
    const next = out === "" ? t : out + ", " + t;
    if (next.length + 1 > MAX_PROMPT_CHARS) break;
    out = next;
  }
  return out === "" ? "" : out + ".";
}

/** Today's turns, seconds and dollars. A fix alone is not a turn, but its cost counts. */
export function todayTotals(entries: readonly SpeechLedgerEntry[], now: number): SpeechTotals {
  const day = localDay(now);
  const mine = entries.filter((e) => localDay(e.at) === day);
  const t = speechTotals(mine, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
  return { ...t, turns: mine.filter((e) => e.route !== "system" && e.seconds > 0).length };
}

const fileLedger = (path: string) => ({
  async append(line: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await appendFile(path, JSON.stringify(line) + "\n", { mode: 0o600 });
  },
  async read(): Promise<unknown[]> {
    let text: string;
    try {
      text = await Bun.file(path).text();
    } catch {
      return [];
    }
    const out: unknown[] = [];
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // an unreadable line is skipped and kept in the file
      }
    }
    return out;
  },
});

const isEntry = (v: unknown): v is SpeechLedgerEntry => isObj(v) && v.tag === "speech" && typeof v.at === "number" && typeof v.seconds === "number" && typeof v.route === "string";

/** The page's recording: bytes, media type and length, from either body shape. */
interface Upload {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly seconds: number;
  readonly terms: readonly string[];
  /** This device's own settings for this call, when it keeps them (ownSettings). */
  readonly own: SpeechSettings | null;
}

function base64Bytes(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(s)) return null;
  try {
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function readUpload(request: Request): Promise<Upload | Response> {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  const multipart = type.startsWith("multipart/form-data");
  if (!multipart && !type.startsWith("application/json")) return refuse(415, "content-type", "send multipart/form-data or application/json");
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_TRANSCRIBE_BODY) return refuse(413, "too-large", "the request is larger than " + MAX_TRANSCRIBE_BODY + " bytes");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_TRANSCRIBE_BODY) return refuse(413, "too-large", "the request is larger than " + MAX_TRANSCRIBE_BODY + " bytes");
  let bytes: Uint8Array | null = null;
  let mediaType = "";
  let seconds: unknown;
  let terms: unknown;
  let own: SpeechSettings | null = null;
  if (multipart) {
    let form: FormData;
    try {
      form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      return refuse(400, "bad-request", "the form does not read");
    }
    const file = form.get("file");
    if (file === null || typeof file === "string") return refuse(400, "bad-request", "file must be the recording");
    bytes = new Uint8Array(await file.arrayBuffer());
    mediaType = file.type;
    seconds = Number(form.get("seconds"));
    own = ownSettings(form.get("settings"));
    const t = form.get("terms");
    try {
      terms = typeof t === "string" ? JSON.parse(t) : undefined;
    } catch {
      return refuse(400, "bad-request", "terms must be a JSON list of strings");
    }
  } else {
    let v: unknown;
    try {
      v = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
    if (!isObj(v) || typeof v.audio !== "string" || typeof v.mediaType !== "string") return refuse(400, "bad-request", "send { audio, mediaType, seconds }");
    bytes = base64Bytes(v.audio);
    if (bytes === null) return refuse(400, "bad-request", "audio must be base64");
    mediaType = v.mediaType;
    seconds = v.seconds;
    terms = v.terms;
    own = ownSettings(v.settings);
  }
  if (bytes.length === 0) return refuse(400, "bad-request", "the recording is empty");
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0 || seconds > 3600) return refuse(400, "bad-request", "seconds must be the recording's length");
  const read = readTerms(terms);
  if (read === null) return refuse(400, "bad-request", "terms must be at most " + MAX_TERMS + " short strings");
  if (mediaType.length > 100) return refuse(400, "bad-request", "the media type is too long");
  return { bytes, mediaType, seconds, terms: read, own };
}

/** The handler: a Response for every path isSpeechPath names. */
export function createSpeechRoute(deps: SpeechRouteDeps): (request: Request) => Promise<Response> {
  const settingsFile: TextFile = privateTextFile(join(deps.dataDir, "speech.json"));
  const turns = fileLedger(join(deps.dataDir, "ledger-speech.jsonl"));
  const calls = fileLedger(join(deps.dataDir, "ledger-speech-calls.jsonl"));
  let writing: Promise<unknown> = Promise.resolve();
  // The log's newest (another device's change arrives there), else the file, else the owner's default.
  const settings = async (): Promise<SpeechSettings> => (deps.synced !== undefined ? loggedSpeech(await deps.synced.entries().catch(() => [])) : null) ?? keptSettings(await settingsFile.read().catch(() => null));
  const entries = async (): Promise<SpeechLedgerEntry[]> => (await turns.read()).filter(isEntry);
  const keyOf = (keyName: string): string => {
    const name = keyVariable(keyName);
    return name === null ? "" : (deps.env(name) ?? "").trim();
  };
  const macKeys = (): string[] => ["openrouter", "openai"].filter((k) => keyOf(k) !== "");
  const record = async (entry: SpeechLedgerEntry, call: LedgerEntry | null): Promise<void> => {
    try {
      await turns.append(entry);
      if (call !== null) await calls.append(call);
    } catch {
      deps.log("lara-server: the speech ledger could not be written");
    }
  };

  const fixerSpec = (s: SpeechSettings): FixerSpec => {
    if (s.fixer !== "chat") return fixerOf(s.fixer);
    const m = fixerModel(s.fixerModel);
    return fixerOf("chat", { model: m?.name ?? s.fixerModel ?? "a chat model", ...(m?.price !== undefined ? { price: m.price } : {}) });
  };

  const status = async (): Promise<Response> => {
    const s = await settings();
    const keys = macKeys();
    return json(200, {
      settings: s,
      listeners: LISTENERS,
      listener: listenerOf(s),
      fixerModels: FIXER_MODELS,
      macKeys: keys,
      harness: deps.harness,
      chatModels: keys.includes("openrouter") ? FIXER_MODELS.map((m) => m.id) : [],
      today: todayTotals(await entries(), deps.now()),
      cap: { ...(deps.cap.seconds !== undefined ? { seconds: deps.cap.seconds } : {}), ...(deps.cap.usd !== undefined ? { usd: deps.cap.usd } : {}) },
    });
  };

  const readJson = async (request: Request): Promise<Record<string, unknown> | Response> => {
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return refuse(415, "content-type", "send application/json");
    const text = await request.text();
    if (text.length > MAX_SPEECH_JSON) return refuse(413, "too-large", "the request is larger than " + MAX_SPEECH_JSON + " bytes");
    try {
      const v: unknown = JSON.parse(text);
      return isObj(v) ? v : refuse(400, "bad-request", "send a JSON object");
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
  };

  const keep = async (request: Request): Promise<Response> => {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const checked = settingsProblems(body.settings);
    if (checked.settings === null) return refuse(400, "bad-request", checked.reasons.join(" "));
    // One write at a time: the file is written through one temporary name, so two at once would race.
    const write = writing.then(() => settingsFile.write(JSON.stringify(checked.settings, null, 2) + "\n"));
    writing = write.catch(() => undefined);
    await write;
    if (deps.synced !== undefined) {
      try {
        await deps.synced.append(checked.settings);
      } catch (e) {
        deps.log("lara-server: speech settings were kept on the Mac but not shared: " + (e as Error).message);
      }
    }
    return json(200, { settings: checked.settings });
  };

  const listen = async (request: Request): Promise<Response> => {
    const upload = await readUpload(request);
    if (upload instanceof Response) return upload;
    const s = upload.own ?? (await settings());
    const spec: ListenerSpec = listenerOf(s);
    const ep = spec.endpoint;
    const fail = (kind: SpeechErrorKind, words: string): Response => json(200, { ok: false, error: { kind, words } } satisfies TranscribeResult);
    if (ep === undefined) return fail("refused", "Apple dictation takes no recording: use the microphone key on the keyboard.");
    const rule = listenerRefusal(ep);
    if (rule !== null) return fail("refused", rule);
    const key = keyOf(ep.keyName);
    if (key === "") return fail("no-key", "The Mac has no key for " + ep.host + ". Add it on the Mac, or use Apple dictation.");
    const estimate = listenerCost(spec, upload.seconds);
    const allowed = withinCap(todayTotals(await entries(), deps.now()), deps.cap, upload.seconds, estimate.usd);
    if (!allowed.ok) return fail("busy", allowed.words);
    const terms = s.sendContext ? upload.terms : [];
    const apiKey = (): string => {
      const k = keyOf(ep.keyName);
      if (k === "") throw new Error("no key");
      return k;
    };
    const plain = fetchTransport({ baseUrl: ep.base, apiKey, fetch: deps.fetch });
    // OpenRouter is kept on Together, with no fallbacks, whatever the body held. The chat order (Wafer, then Sail
    // Research, then Together) is not used here: this repository records only Together as serving Whisper large v3
    // and Parakeet (packages/tal's catalog and README); whether Wafer or Sail Research serve them is not recorded and
    // not checked (lara-delat speech.ts, SPEECH_LISTEN_PROVIDERS).
    const routed: TalTransport = async (call) => plain({ ...call, body: ep.host === "openrouter.ai" ? routedBody(call.body, SPEECH_LISTEN_PROVIDERS) : call.body });
    const result = await transcribe(
      {
        listener: spec,
        clip: { bytes: upload.bytes, mediaType: upload.mediaType, seconds: upload.seconds },
        ...(terms.length > 0 ? { prompt: promptOf(terms), keyterms: terms } : {}),
        ...(s.language !== undefined ? { language: s.language } : {}),
        now: deps.now,
      },
      { json: routed, upload: fetchUpload({ baseUrl: ep.base, apiKey, fetch: deps.fetch }) },
    );
    const listenCost: CostPart = result.ok ? result.cost : { usd: 0, kind: "estimated" };
    const entry = speechEntry({
      at: deps.now(),
      listener: s.listener,
      model: ep.model,
      route: "mac",
      fixer: s.fixer,
      ...(s.fixerModel !== undefined ? { fixerModel: s.fixerModel } : {}),
      ...(s.language !== undefined ? { language: s.language } : {}),
      sentContext: terms.length > 0,
      terms: terms.length,
      seconds: result.ok ? result.seconds : upload.seconds,
      listen: listenCost,
      outcome: result.ok ? "ok" : result.error.kind,
    });
    await record(entry, listenCallEntry(entry, ep.host === "openrouter.ai" ? "together" : ep.host === "api.openai.com" ? "openai" : ep.host));
    if (!result.ok) deps.log("lara-server: speech: the listener answered " + result.error.kind + (result.error.status !== undefined ? " (" + result.error.status + ")" : ""));
    return json(200, result);
  };

  // A chat fixer is told whether it may think (off unless chosen): a thinking model can spend its allowance thinking.
  const fixModel = (choice: FixChoice): Model => (choice.kind === "chat" ? withReasoning(fixModelOf(choice), deps.fixThink?.() === true ? "on" : "off") : fixModelOf(choice));
  const fixModelOf = (choice: FixChoice): Model => {
    if (deps.fixModel !== undefined) return deps.fixModel(choice);
    if (choice.kind === "harness") return claudeCode({ model: HARNESS_FIX_MODEL, systemPrompt: "", isolation: "safe-mode" });
    return openAiCompatible({
      baseUrl: OPENROUTER_BASE,
      model: choice.model,
      apiKey: () => {
        const k = keyOf("openrouter");
        if (k === "") throw new Error("no key");
        return k;
      },
      providerOrder: choice.providers,
      fetch: deps.fetch,
    });
  };

  const fix = async (request: Request): Promise<Response> => {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const raw = body.raw;
    if (typeof raw !== "string" || raw.trim() === "" || raw.length > MAX_FIX_CHARS) return refuse(400, "bad-request", "raw must be the text to fix, at most " + MAX_FIX_CHARS + " characters");
    const terms = readTerms(body.terms);
    if (terms === null) return refuse(400, "bad-request", "terms must be at most " + MAX_TERMS + " short strings");
    const s = ownSettings(body.settings) ?? (await settings());
    const kept = (reason: string): Response => json(200, { text: raw, changes: [], result: "failed", reason, cost: { usd: 0, kind: "free" } } satisfies FixOutcome);
    let choice: FixChoice;
    if (s.fixer === "harness") {
      if (!deps.harness) return kept("Claude Code is not on this Mac.");
      choice = { kind: "harness" };
    } else if (s.fixer === "chat") {
      const m = fixerModel(s.fixerModel);
      const rule = fixerRefusal(s.fixerModel);
      if (m === undefined || rule !== null) return kept(rule ?? "no such model");
      if (keyOf("openrouter") === "" && deps.fixModel === undefined) return kept("The Mac has no OpenRouter key.");
      choice = { kind: "chat", model: m.id, providers: m.providers };
    } else return kept("No fixing is chosen.");
    const spec = fixerSpec(s);
    const allowed = withinCap(todayTotals(await entries(), deps.now()), deps.cap, 0, null);
    if (!allowed.ok) return kept(allowed.words);
    const outcome = await runFix(fixModel(choice), { raw, terms: s.sendContext ? terms : [], ...(s.language !== undefined ? { language: s.language } : {}) }, spec.price);
    const entry = speechEntry({
      at: deps.now(),
      listener: s.listener,
      route: "mac",
      fixer: s.fixer,
      ...(s.fixerModel !== undefined ? { fixerModel: s.fixerModel } : {}),
      sentContext: s.sendContext && terms.length > 0,
      terms: s.sendContext ? terms.length : 0,
      seconds: 0,
      listen: { usd: 0, kind: "free" },
      fix: outcome.cost,
      fixResult: outcome.result,
      outcome: "ok",
    });
    const call: LedgerEntry = {
      at: entry.at,
      tag: "speech-fix",
      model: outcome.model ?? (choice.kind === "chat" ? choice.model : "claude-code:" + HARNESS_FIX_MODEL),
      inputTokens: outcome.cost.inputTokens ?? 0,
      outputTokens: outcome.cost.outputTokens ?? 0,
      ...(outcome.cost.kind === "reported" && outcome.cost.usd !== null ? { costUsd: outcome.cost.usd } : {}),
      ...(outcome.cost.kind === "estimated" && outcome.cost.usd !== null ? { costEstimateUsd: outcome.cost.usd } : {}),
      outcome: outcome.result === "failed" ? "error" : "ok",
    };
    await record(entry, call);
    return json(200, outcome);
  };

  return async (request) => {
    const path = new URL(request.url).pathname;
    if (path === API_SPEECH) return request.method === "GET" ? status() : refuse(405, "method", "GET only");
    if (path === API_SPEECH_SETTINGS) return request.method === "PUT" ? keep(request) : refuse(405, "method", "PUT only");
    if (path === API_SPEECH_TRANSCRIBE) return request.method === "POST" ? listen(request) : refuse(405, "method", "POST only");
    if (path === API_SPEECH_FIX) return request.method === "POST" ? fix(request) : refuse(405, "method", "POST only");
    return refuse(404, "not-found", "not found");
  };
}
