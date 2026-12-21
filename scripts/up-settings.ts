/**
 * The settings of "bun run up", as plain functions: reading lara.local.json, refusing a field that
 * looks like a secret, the two command lines, the environment the two servers get, what is off
 * because a key is missing, and the addresses to open. Nothing here reads a file, the environment
 * or the clock; scripts/up.ts does that.
 */
import { join, resolve } from "node:path";

export const SETTINGS_FILE = "lara.local.json";

export type ReaderKind = "openrouter" | "claude-code";

export interface UpSettings {
  /** The name the HTTPS proxy ("tailscale serve") answers on; null for this Mac only. */
  readonly host: string | null;
  /** An HTTPS proxy sits in front of both servers; only with a host. */
  readonly behindHttps: boolean;
  /** The data folder, relative to the repository's root unless absolute. Voices keep theirs in <dataDir>/rost. */
  readonly dataDir: string;
  readonly server: { readonly port: number };
  /** macVoices: also offer the Mac's own "say" voices; off, so voices come through a provider's API. */
  readonly voices: { readonly port: number; readonly usdPerDay: number; readonly macVoices: boolean };
  /** fallbackModels: tried in order, with the same providers, when the provider finally refuses model; none by default. */
  readonly reader: { readonly kind: ReaderKind; readonly model: string | null; readonly fallbackModels: readonly string[]; readonly providers: readonly string[]; readonly usdPerDay: number };
  /**
   * LARA_TUTOR for the notebook server: "claude-code:opus", "openrouter:<model id>", or straight to a company,
   * "anthropic:<model id>" or "openai:<model id>" (a model Settings › Models lists); null leaves the shell's own.
   * Settings › Models can change it later; this is only where the Mac starts.
   */
  readonly tutor: string | null;
  /** LARA_TUTOR_PROVIDERS, needed by an "openrouter:" tutor. */
  readonly tutorProviders: readonly string[];
  /** Start the math service (needs uv). */
  readonly math: boolean;
  /**
   * Search by meaning: one multimodal embedding model through OpenRouter. With on false the server
   * names no embedder and nothing is sent; with on true it is set up, and still sends nothing until
   * the person switches search by meaning on in Settings.
   */
  readonly embeddings: Embeddings;
  /**
   * The Zephium applet. icon: the applet manifest names its icon file (the server's --applet-icon).
   * Off by default: a Zephium build that refuses unknown manifest keys would stop refreshing the copy.
   */
  readonly applet: { readonly icon: boolean };
  /** Speech to text's cap a day: seconds of audio sent to a listener, and dollars; null: no cap. */
  readonly speech: { readonly dailySeconds: number | null; readonly dailyUsd: number | null };
}

export interface Embeddings {
  readonly on: boolean;
  /** An OpenRouter embedding model id. */
  readonly model: string;
  /** OpenRouter provider slugs allowed to serve it, with no fallbacks. */
  readonly providers: readonly string[];
  /** The vector size asked for (the request's dimensions field). */
  readonly dimensions: number;
  /** The embedder's own daily cap, apart from the reader's. */
  readonly usdPerDay: number;
  /** Dollars per million input tokens, used only when a reply names no cost; null: "price not known". */
  readonly usdPerMillion: number | null;
}

/** Google's multimodal embedding model, served by Google only, at 1536 dimensions, under $0.50 a day. */
export const DEFAULT_EMBEDDINGS: Embeddings = {
  on: false,
  model: "google/gemini-embedding-2",
  providers: ["google-vertex", "google-ai-studio"],
  dimensions: 1536,
  usdPerDay: 0.5,
  usdPerMillion: null,
};

/** What runs with no lara.local.json: this Mac only, no model chosen, small caps. */
export const DEFAULT_SETTINGS: UpSettings = {
  host: null,
  behindHttps: false,
  dataDir: "data",
  server: { port: 8790 },
  voices: { port: 8791, usdPerDay: 1, macVoices: false },
  reader: { kind: "openrouter", model: null, fallbackModels: [], providers: [], usdPerDay: 1 },
  tutor: null,
  tutorProviders: [],
  math: true,
  embeddings: DEFAULT_EMBEDDINGS,
  applet: { icon: false },
  speech: { dailySeconds: null, dailyUsd: null },
};

/** Words that mark a field as a secret. Keys come from the shell's environment, never from this file. */
const SECRET_WORDS = ["key", "secret", "token", "password", "passwd", "passphrase", "credential", "bearer", "auth", "cookie"];
/** Values that look like a key, whatever the field is called. */
const SECRET_VALUE = /^(sk-|sk_|ghp_|gho_|github_pat_|xox[abprs]-|AKIA|AIza)/;

export class SettingsError extends Error {}

/** The dotted path of each field whose name or value looks like a secret. Values are never returned. */
export function secretFields(value: unknown, at = ""): string[] {
  const found: string[] = [];
  if (typeof value === "string") {
    if (SECRET_VALUE.test(value.trim())) found.push(at === "" ? "(the file)" : at);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => found.push(...secretFields(v, at + "[" + i + "]")));
  } else if (value !== null && typeof value === "object") {
    for (const [name, v] of Object.entries(value)) {
      const path = at === "" ? name : at + "." + name;
      const plain = name.toLowerCase().replace(/[^a-z]/g, "");
      if (SECRET_WORDS.some((w) => plain.includes(w))) found.push(path);
      else found.push(...secretFields(v, path));
    }
  }
  return found;
}

const HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
/** The routes a tutor may name before its model id (claude-code takes only "claude-code:opus"). */
const TUTOR_ROUTES = ["openrouter", "anthropic", "openai"] as const;
const SLUG = /^[a-z0-9][a-z0-9._/-]{0,63}$/;
const DOLLARS = /^[0-9]{1,6}(\.[0-9]{1,6})?$/;

type Obj = Record<string, unknown>;

function objectAt(v: unknown, where: string, known: readonly string[]): Obj {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new SettingsError(where + " must be an object { ... }");
  for (const name of Object.keys(v)) {
    if (!known.includes(name)) throw new SettingsError(where + ' has a field "' + name + '" that is not known; known: ' + known.join(", "));
  }
  return v as Obj;
}

function portAt(v: unknown, where: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 65535) throw new SettingsError(where + " must be a whole number from 1 to 65535");
  return v;
}

function dollarsAt(v: unknown, where: string, max: number): number {
  if (typeof v !== "number" || !(v >= 0 && v <= max) || !DOLLARS.test(String(v))) throw new SettingsError(where + " must be dollars from 0 to " + max + ", such as 1 or 0.25");
  return v;
}

function stringsAt(v: unknown, where: string, pattern: RegExp): string[] {
  if (!Array.isArray(v) || v.some((s) => typeof s !== "string" || !pattern.test(s))) throw new SettingsError(where + " must be a list of names such as [\"together\"]");
  return v as string[];
}

function boolAt(v: unknown, where: string): boolean {
  if (typeof v !== "boolean") throw new SettingsError(where + " must be true or false");
  return v;
}

/**
 * Reads the text of lara.local.json. Throws a SettingsError with one plain line: a field that looks
 * like a secret first (naming the field, never its value), then any other mistake. A field left out
 * keeps its default.
 */
export function parseSettings(text: string, file = SETTINGS_FILE): UpSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SettingsError(file + " is not valid JSON");
  }
  const secrets = secretFields(raw);
  if (secrets.length > 0) {
    throw new SettingsError(
      file + " has a field that looks like a secret (" + secrets.join(", ") + "). Keys never go in this file. " +
        "Remove it, set the key in your shell (for example: export OPENROUTER_API_KEY=...), and start again.",
    );
  }
  const top = objectAt(raw, file, ["host", "behindHttps", "dataDir", "server", "voices", "reader", "tutor", "tutorProviders", "math", "embeddings", "applet", "speech", "test"]);
  // "test" (test.tmp: where test temp folders go) is read by the tests' test-tmp.ts, not by "up": allowed here, otherwise unused.
  const d = DEFAULT_SETTINGS;
  let host: string | null = d.host;
  if (top.host !== undefined && top.host !== null) {
    if (typeof top.host !== "string" || !HOST.test(top.host)) throw new SettingsError("host must be a lower-case host name such as your-mac.your-tailnet.ts.net, with no https:// and no port");
    host = top.host;
  }
  const behindHttps = top.behindHttps === undefined ? host !== null : boolAt(top.behindHttps, "behindHttps");
  if (behindHttps && host === null) throw new SettingsError("behindHttps needs a host: the name the HTTPS proxy answers on");
  let dataDir = d.dataDir;
  if (top.dataDir !== undefined) {
    if (typeof top.dataDir !== "string" || top.dataDir.trim() === "") throw new SettingsError("dataDir must be a folder, such as \"data\"");
    dataDir = top.dataDir;
  }
  const s = top.server === undefined ? {} : objectAt(top.server, "server", ["port"]);
  const server = { port: s.port === undefined ? d.server.port : portAt(s.port, "server.port") };
  const v = top.voices === undefined ? {} : objectAt(top.voices, "voices", ["port", "usdPerDay", "macVoices"]);
  const voices = {
    port: v.port === undefined ? d.voices.port : portAt(v.port, "voices.port"),
    usdPerDay: v.usdPerDay === undefined ? d.voices.usdPerDay : dollarsAt(v.usdPerDay, "voices.usdPerDay", 100),
    macVoices: v.macVoices === undefined ? d.voices.macVoices : boolAt(v.macVoices, "voices.macVoices"),
  };
  if (voices.port === server.port) throw new SettingsError("server.port and voices.port must differ");
  const r = top.reader === undefined ? {} : objectAt(top.reader, "reader", ["kind", "model", "fallbackModels", "providers", "usdPerDay"]);
  if (r.kind !== undefined && r.kind !== "openrouter" && r.kind !== "claude-code") throw new SettingsError('reader.kind must be "openrouter" or "claude-code"');
  const kind: ReaderKind = (r.kind as ReaderKind | undefined) ?? d.reader.kind;
  let model: string | null = d.reader.model;
  if (r.model !== undefined && r.model !== null) {
    if (typeof r.model !== "string" || !MODEL.test(r.model)) throw new SettingsError("reader.model must be a model id such as vendor/model");
    model = r.model;
  }
  const providers = r.providers === undefined ? [] : stringsAt(r.providers, "reader.providers", SLUG);
  if (kind === "claude-code" && providers.length > 0) throw new SettingsError("reader.providers route OpenRouter; leave them out with reader.kind claude-code");
  const fallbackModels = r.fallbackModels === undefined ? [] : stringsAt(r.fallbackModels, "reader.fallbackModels", MODEL);
  if (kind === "claude-code" && fallbackModels.length > 0) throw new SettingsError("reader.fallbackModels go with an OpenRouter reader; leave them out with reader.kind claude-code");
  const reader = { kind, model, fallbackModels, providers, usdPerDay: r.usdPerDay === undefined ? d.reader.usdPerDay : dollarsAt(r.usdPerDay, "reader.usdPerDay", 1000) };
  let tutor: string | null = d.tutor;
  if (top.tutor !== undefined && top.tutor !== null) {
    const t = top.tutor;
    const routed = typeof t === "string" ? TUTOR_ROUTES.find((r) => t.startsWith(r + ":")) : undefined;
    if (typeof t !== "string" || !(t === "claude-code:opus" || (routed !== undefined && MODEL.test(t.slice(routed.length + 1))))) {
      throw new SettingsError('tutor must be "claude-code:opus", "openrouter:<model id>", "anthropic:<model id>" or "openai:<model id>"');
    }
    tutor = t;
  }
  const tutorProviders = top.tutorProviders === undefined ? [] : stringsAt(top.tutorProviders, "tutorProviders", SLUG);
  if (tutor?.startsWith("openrouter:") && tutorProviders.length === 0) throw new SettingsError("an openrouter: tutor needs tutorProviders, the providers allowed to serve it");
  const math = top.math === undefined ? d.math : boolAt(top.math, "math");
  const e = top.embeddings === undefined ? {} : objectAt(top.embeddings, "embeddings", ["on", "model", "providers", "dimensions", "usdPerDay", "usdPerMillion"]);
  const de = d.embeddings;
  if (e.model !== undefined && (typeof e.model !== "string" || !MODEL.test(e.model))) throw new SettingsError("embeddings.model must be a model id such as vendor/model");
  if (e.dimensions !== undefined && (typeof e.dimensions !== "number" || !Number.isInteger(e.dimensions) || e.dimensions < 1 || e.dimensions > 8192)) {
    throw new SettingsError("embeddings.dimensions must be a whole number from 1 to 8192, such as 1536");
  }
  const embeddings: Embeddings = {
    on: e.on === undefined ? de.on : boolAt(e.on, "embeddings.on"),
    model: (e.model as string | undefined) ?? de.model,
    providers: e.providers === undefined ? de.providers : stringsAt(e.providers, "embeddings.providers", SLUG),
    dimensions: (e.dimensions as number | undefined) ?? de.dimensions,
    usdPerDay: e.usdPerDay === undefined ? de.usdPerDay : dollarsAt(e.usdPerDay, "embeddings.usdPerDay", 100),
    usdPerMillion: e.usdPerMillion === undefined || e.usdPerMillion === null ? de.usdPerMillion : dollarsAt(e.usdPerMillion, "embeddings.usdPerMillion", 1000),
  };
  if (embeddings.on && embeddings.providers.length === 0) throw new SettingsError('embeddings.providers must name the providers allowed to serve the model, such as ["google-vertex"]');
  const a = top.applet === undefined ? {} : objectAt(top.applet, "applet", ["icon"]);
  const applet = { icon: a.icon === undefined ? d.applet.icon : boolAt(a.icon, "applet.icon") };
  const sp = top.speech === undefined ? {} : objectAt(top.speech, "speech", ["dailySeconds", "dailyUsd"]);
  if (sp.dailySeconds !== undefined && sp.dailySeconds !== null && !(typeof sp.dailySeconds === "number" && Number.isInteger(sp.dailySeconds) && sp.dailySeconds >= 1 && sp.dailySeconds <= 999999)) {
    throw new SettingsError("speech.dailySeconds must be a whole number of seconds from 1, such as 1800");
  }
  const speech = {
    dailySeconds: sp.dailySeconds === undefined || sp.dailySeconds === null ? d.speech.dailySeconds : (sp.dailySeconds as number),
    dailyUsd: sp.dailyUsd === undefined || sp.dailyUsd === null ? d.speech.dailyUsd : dollarsAt(sp.dailyUsd, "speech.dailyUsd", 100),
  };
  return { host, behindHttps, dataDir, server, voices, reader, tutor, tutorProviders, math, embeddings, applet, speech };
}

export interface Commands {
  readonly server: string[];
  readonly voices: string[];
}

/** The two command lines. They hold no secret: keys reach the servers only through the environment. */
export function buildCommands(settings: UpSettings, where: { readonly bun: string; readonly root: string }): Commands {
  const data = resolve(where.root, settings.dataDir);
  const access = settings.host === null ? [] : ["--allow-host", settings.host, ...(settings.behindHttps ? ["--behind-https"] : [])];
  const r = settings.reader;
  return {
    server: [
      where.bun, join(where.root, "apps", "lara-server", "src", "index.ts"), "up",
      "--port", String(settings.server.port),
      ...access,
      "--reader", r.kind,
      ...(r.model !== null ? ["--read-model", r.model] : []),
      ...r.fallbackModels.flatMap((m) => ["--read-fallback-model", m]),
      ...r.providers.flatMap((p) => ["--provider", p]),
      "--max-usd-per-day", String(r.usdPerDay),
      "--data", data,
      ...(settings.math ? [] : ["--no-math"]),
      ...(settings.voices.macVoices ? ["--mac-voices"] : []),
      ...embedFlags(settings.embeddings),
      ...(settings.applet.icon ? ["--applet-icon"] : []),
      ...(settings.speech.dailySeconds !== null ? ["--speech-daily-seconds", String(settings.speech.dailySeconds)] : []),
      ...(settings.speech.dailyUsd !== null ? ["--speech-daily-usd", String(settings.speech.dailyUsd)] : []),
    ],
    voices: [
      where.bun, join(where.root, "apps", "lara-rost", "src", "serve.ts"),
      "--port", String(settings.voices.port),
      ...access,
      "--cap", String(settings.voices.usdPerDay),
      "--data", join(data, "rost"),
      ...(settings.voices.macVoices ? ["--mac-voices"] : []),
    ],
  };
}

/** The server's flags for search by meaning; none when it is off. */
export function embedFlags(e: Embeddings): string[] {
  if (!e.on) return [];
  return [
    "--embed", "openrouter:" + e.model,
    ...e.providers.flatMap((p) => ["--embed-provider", p]),
    "--embed-dimensions", String(e.dimensions),
    "--embed-max-usd-per-day", String(e.usdPerDay),
    ...(e.usdPerMillion !== null ? ["--embed-usd-per-million", String(e.usdPerMillion)] : []),
  ];
}

export type Env = Readonly<Record<string, string | undefined>>;

/** The servers' environment: the shell's, inherited as it is, with the tutor's two settings when the file names a tutor. */
export function childEnv(settings: UpSettings, shell: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(shell)) if (v !== undefined) out[k] = v;
  if (settings.tutor !== null) {
    out.LARA_TUTOR = settings.tutor;
    if (settings.tutorProviders.length > 0) out.LARA_TUTOR_PROVIDERS = settings.tutorProviders.join(",");
  }
  return out;
}

const set = (env: Env, name: string): boolean => (env[name] ?? "").trim() !== "";

/** One plain line for each feature that is off, naming only the variables that are missing, never a value. */
export function featuresOff(settings: UpSettings, env: Env): string[] {
  const off: string[] = [];
  if (settings.reader.kind === "openrouter") {
    if (!set(env, "OPENROUTER_API_KEY")) off.push("Reading handwriting is off: OPENROUTER_API_KEY is not set.");
    else if (settings.reader.model === null) off.push("Reading handwriting is off: no reader.model in " + SETTINGS_FILE + ".");
  }
  const tutor = settings.tutor ?? (set(env, "LARA_TUTOR") ? (env.LARA_TUTOR ?? "").trim() : null);
  if (tutor === null) off.push("The tutor is off: no tutor in " + SETTINGS_FILE + " and LARA_TUTOR is not set.");
  else if (tutor.startsWith("openrouter:") && !set(env, "OPENROUTER_API_KEY")) off.push("The tutor is off: OPENROUTER_API_KEY is not set.");
  else if (tutor.startsWith("anthropic:") && !set(env, "ANTHROPIC_API_KEY")) off.push("The tutor is off: ANTHROPIC_API_KEY is not set.");
  else if (tutor.startsWith("openai:") && !set(env, "OPENAI_API_KEY")) off.push("The tutor is off: OPENAI_API_KEY is not set.");
  const voiceKeys = ["OPENAI_API_KEY", "OPENROUTER_API_KEY"].filter((k) => !set(env, k));
  if (voiceKeys.length === 2) off.push("Voices are off: OPENAI_API_KEY and OPENROUTER_API_KEY are not set." + (settings.voices.macVoices ? " The Mac's own voices work." : ""));
  else if (voiceKeys.length === 1) off.push("Some paid voices are off: " + voiceKeys[0] + " is not set.");
  if (!settings.math) off.push("Math checks are off: math is false in " + SETTINGS_FILE + ".");
  if (settings.embeddings.on && !set(env, "OPENROUTER_API_KEY")) off.push("Search by meaning is off: OPENROUTER_API_KEY is not set. Search by words works.");
  return off;
}

export interface Addresses {
  readonly notebook: string[];
  readonly voices: string[];
}

/** Where to open each server: on this Mac, and through the HTTPS proxy when there is a host. */
export function addresses(settings: UpSettings): Addresses {
  const at = (port: number): string[] => [
    "http://127.0.0.1:" + port + "/",
    ...(settings.host === null ? [] : [(settings.behindHttps ? "https://" : "http://") + settings.host + ":" + port + "/"]),
  ];
  return { notebook: at(settings.server.port), voices: at(settings.voices.port) };
}

/** The two lines the owner runs once so that "tailscale serve" proxies https on each port to the loopback server. */
export function tailscaleLines(settings: Pick<UpSettings, "server" | "voices">): string[] {
  return [settings.server.port, settings.voices.port].map((p) => "tailscale serve --bg --https=" + p + " http://127.0.0.1:" + p);
}
