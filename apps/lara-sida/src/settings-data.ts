/**
 * The openness facts of the Settings page, read from GET /api/config: the reader (its kind, model
 * and providers, or why it is not ready), the math service, and today's spend against the cap.
 * Only what the server sent is shown; a missing part reads as unknown, never as a made-up value.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 300): string => (typeof v === "string" ? v.slice(0, max) : "");
const money = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

export type ReaderFacts =
  | { readonly ready: true; readonly kind: string; readonly model: string; readonly providers: readonly string[] }
  | { readonly ready: false; readonly kind: string; readonly why: string };

/** Where today's cost of search by meaning comes from, as the server says. */
export type PriceFacts = "reported" | "from-settings" | "not-known" | "not-yet";

export type EmbeddingFacts =
  | {
      readonly ready: true;
      readonly on: boolean;
      readonly model: string;
      readonly via: string;
      readonly providers: readonly string[];
      readonly dimensions: number | null;
      readonly limits: { readonly maxUsdPerDay: number; readonly spentUsdToday: number; readonly price: PriceFacts } | null;
      readonly indexed: { readonly notes: number; readonly concepts: number; readonly pictures: "sent" | "left-out" | "none" } | null;
    }
  | { readonly ready: false; readonly on: boolean; readonly why: string };

export interface Openness {
  readonly reader: ReaderFacts | null;
  readonly math: { readonly ready: true } | { readonly ready: false; readonly why: string } | null;
  readonly limits: { readonly maxUsdPerDay: number; readonly spentUsdToday: number } | null;
  /** Search by meaning; null when the server says nothing of it. */
  readonly embeddings?: EmbeddingFacts | null;
}

const PRICES: readonly PriceFacts[] = ["reported", "from-settings", "not-known", "not-yet"];
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);

function parseEmbeddings(e: unknown): EmbeddingFacts | null {
  if (!isObj(e)) return null;
  const on = e.on === true;
  if (e.ready !== true) return { ready: false, on, why: text(e.why) };
  if (typeof e.model !== "string") return null;
  const l = e.limits;
  const cap = isObj(l) ? money(l.maxUsdPerDay) : null;
  const spent = isObj(l) ? money(l.spentUsdToday) : null;
  const price = isObj(l) && (PRICES as readonly unknown[]).includes(l.price) ? (l.price as PriceFacts) : "not-known";
  const ix = e.indexed;
  const pictures = isObj(ix) && (ix.pictures === "sent" || ix.pictures === "left-out") ? ix.pictures : "none";
  return {
    ready: true,
    on,
    model: text(e.model, 200),
    via: text(e.via, 40),
    providers: Array.isArray(e.providers) ? e.providers.filter((p): p is string => typeof p === "string").map((p) => p.slice(0, 80)) : [],
    dimensions: typeof e.dimensions === "number" && Number.isInteger(e.dimensions) && e.dimensions > 0 ? e.dimensions : null,
    limits: cap !== null && spent !== null ? { maxUsdPerDay: cap, spentUsdToday: spent, price } : null,
    indexed: isObj(ix) ? { notes: count(ix.notes), concepts: count(ix.concepts), pictures } : null,
  };
}

export function parseOpenness(value: unknown): Openness {
  const o = isObj(value) ? value : {};
  const r = o.reader;
  let reader: ReaderFacts | null = null;
  if (isObj(r)) {
    const kind = text(r.kind, 40);
    if (r.ready === true && typeof r.model === "string")
      reader = { ready: true, kind, model: text(r.model, 200), providers: Array.isArray(r.providers) ? r.providers.filter((p): p is string => typeof p === "string").map((p) => p.slice(0, 80)) : [] };
    else if (r.ready === false) reader = { ready: false, kind, why: text(r.why) };
  }
  const m = o.math;
  const math = isObj(m) ? (m.ready === true ? { ready: true as const } : { ready: false as const, why: text(m.why) }) : null;
  const l = o.limits;
  const cap = isObj(l) ? money(l.maxUsdPerDay) : null;
  const spent = isObj(l) ? money(l.spentUsdToday) : null;
  return { reader, math, limits: cap !== null && spent !== null ? { maxUsdPerDay: cap, spentUsdToday: spent } : null, embeddings: parseEmbeddings(o.embeddings) };
}

/** Dollars as a person reads them: cents, or four places when the sum is under a cent (for the exact figures behind a Details). */
export function dollars(usd: number): string {
  if (usd > 0 && usd < 0.01) return "$" + usd.toFixed(4);
  return "$" + usd.toFixed(2);
}

/**
 * A cost as said at the top of a page: "free" for nothing, "under a cent" below one cent, else cents ("$0.04") or
 * dollars ("$1.20"). Never "$0.0000": the exact figure waits behind a Details.
 */
export function costWords(usd: number): string {
  if (usd <= 0) return "free";
  if (usd < 0.01) return "under a cent";
  return "$" + usd.toFixed(2);
}

/** A price phrase made plain: each "$0.0045" under a cent says "under a cent" ("$0.0045 a minute" is "under a cent a minute"). */
export function plainPrice(words: string): string {
  return words.replace(/\$(\d+(?:\.\d+)?)/g, (all, n: string) => (Number(n) > 0 && Number(n) < 0.01 ? "under a cent" : all));
}

export interface SpendFacts {
  readonly spent: string;
  readonly cap: string;
  /** How much of the cap is used, 0 to 100. */
  readonly percent: number;
}

export function spendFacts(limits: { readonly maxUsdPerDay: number; readonly spentUsdToday: number }): SpendFacts {
  const { maxUsdPerDay: cap, spentUsdToday: spent } = limits;
  const percent = cap > 0 ? Math.min(100, Math.round((spent / cap) * 100)) : 100;
  // At the top of the page a sum under a cent says so ("Under a cent of $1.00"), never "$0.0005".
  return { spent: spent > 0 && spent < 0.01 ? "Under a cent" : dollars(spent), cap: dollars(cap), percent };
}

/**
 * The one table of names, used everywhere a model, a provider or a connection is shown: a person reads
 * "DeepSeek V4.1 Flash", "OpenRouter", "Google AI Studio", never an id or a slug. A name not in the table is made from
 * its id by the rules below (modelWords, providerWords).
 */
export const MODEL_NAMES: Readonly<Record<string, string>> = {
  "qwen/qwen3.8-27b": "Qwen 3.8 27B",
  "deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "google/gemini-embedding-2": "Gemini Embedding 2",
  "openai/whisper-large-v3": "Whisper large v3",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};
export const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  openrouter: "OpenRouter",
  "claude-code": "Claude Code",
  anthropic: "Anthropic",
  openai: "OpenAI",
  wafer: "Wafer",
  "sail-research": "Sail Research",
  together: "Together",
  "google-vertex": "Google Vertex",
  "google-ai-studio": "Google AI Studio",
  google: "Google",
};
/** Makers' own spelling of their names, for a model or provider not in the tables. */
const BRANDS: Readonly<Record<string, string>> = { deepseek: "DeepSeek", openai: "OpenAI", openrouter: "OpenRouter", gpt: "GPT", ai: "AI", tts: "TTS", api: "API" };

const KIND_WORDS: Readonly<Record<string, string>> = { openrouter: "OpenRouter", "claude-code": "Claude Code" };

/** The kind as a name: OpenRouter, Claude Code, or the server's own word for a kind this page does not know. */
export const kindName = (kind: string): string => KIND_WORDS[kind] ?? kind;

const cap = (w: string): string => (w === "" ? w : (BRANDS[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1)));

/**
 * A model id as a person reads it: "qwen/qwen3.8-27b" is "Qwen 3.8 27B", "deepseek/deepseek-v4.1-flash" is
 * "DeepSeek V4.1 Flash", "google/gemini-2.5-flash" is "Gemini 2.5 Flash", "haiku" is "Haiku". The table above first;
 * else the maker before the slash and a ":variant" are left out.
 */
export function modelWords(id: string): string {
  const known = MODEL_NAMES[id] ?? MODEL_NAMES[id.toLowerCase()];
  if (known !== undefined) return known;
  const name = (id.split("/").pop() ?? id).split(":")[0] ?? "";
  const words = name
    .split(/[-_\s]+/)
    .filter((w) => w !== "")
    .flatMap((w) => {
      // A size such as 27b or 8x7b reads in capitals.
      if (/^\d+(\.\d+)?(x\d+)?[bmk]$/i.test(w)) return [w.toUpperCase().replace("X", "x")];
      // A version as v4.1 is one word: "V4.1".
      if (/^v\d[\d.]*$/i.test(w)) return ["V" + w.slice(1)];
      // Letters then a version, as qwen3.8: two words.
      const m = /^([a-z]+)(\d[\d.]*)$/i.exec(w);
      return m ? [cap(m[1]!), m[2]!] : [cap(w)];
    });
  // Two numbers in a row are one version: "claude-haiku-5-5" is "Claude Haiku 5.5".
  const merged: string[] = [];
  for (const w of words) {
    const last = merged[merged.length - 1];
    if (last !== undefined && /^\d+$/.test(w) && /^\d+(\.\d+)*$/.test(last)) merged[merged.length - 1] = last + "." + w;
    else merged.push(w);
  }
  return merged.length > 0 ? merged.join(" ") : id;
}

/** A provider's routing name as a name: "wafer" is "Wafer", "google-ai-studio" is "Google AI Studio". */
export const providerWords = (slug: string): string =>
  PROVIDER_NAMES[slug] ??
  PROVIDER_NAMES[slug.toLowerCase()] ??
  slug
    .split(/[-_\s/]+/)
    .filter((w) => w !== "")
    .map(cap)
    .join(" ");

/** A connection in ro by its name: a known provider's name as the company writes it ("openrouter" is "OpenRouter"), else the person's own name for it. */
export const connectionWords = (name: string): string => PROVIDER_NAMES[name.toLowerCase()] ?? name;

/** "a", "a and b", "a, b and c". */
const listWords = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? "") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1]);

export interface Row {
  readonly mark: "ok" | "bad";
  readonly markText: string;
  readonly title: string;
  readonly note: string;
}

/** Said for anything the Mac has not been set up for; the exact reason waits under "For setting up". */
export const NOT_SET_UP = "Not set up on your Mac yet.";

/** Who reads the handwriting, in a person's words: "Qwen 3.8 27B through OpenRouter, on Wafer". */
export function readerName(reader: { readonly kind: string; readonly model: string; readonly providers: readonly string[] }): string {
  const via = reader.kind === "" ? "" : " through " + kindName(reader.kind);
  const on = reader.providers.length > 0 ? ", on " + listWords(reader.providers.map(providerWords)) : "";
  return modelWords(reader.model) + via + on;
}

export function readerRow(reader: ReaderFacts): Row {
  if (!reader.ready) return { mark: "bad", markText: "off", title: "Reading your handwriting", note: NOT_SET_UP + " Writing and search by words still work." };
  return { mark: "ok", markText: "ready", title: "Reading your handwriting", note: readerName(reader) + ". Your writing is sent as a picture." };
}

export function mathRow(math: { readonly ready: true } | { readonly ready: false; readonly why: string }): Row {
  const title = "Checking your steps";
  if (math.ready) return { mark: "ok", markText: "ready", title, note: "The math service on your Mac says whether each line follows." };
  // The server's reasons name settings; a person hears only what it means for them.
  const why = math.why.toLowerCase();
  const note = why.includes("refused") ? "The math service on your Mac turned Lära away. It needs setting up again." : why.includes("answer") ? "The math service on your Mac is not answering right now." : NOT_SET_UP;
  return { mark: "bad", markText: "off", title, note };
}

/** The companies behind provider slugs: "google-vertex" and "google-ai-studio" are both Google. */
export function companies(providers: readonly string[]): string[] {
  return [...new Set(providers.map((p) => cap(p.split(/[-_/\s]+/)[0] ?? p)).filter((w) => w !== ""))];
}

/** What search by meaning says on Settings: one switch, what is sent and to whom, and today's spend or "Price not known". */
export interface MeaningFacts {
  readonly title: string;
  readonly note: string;
  /** Today's spend against the cap, or that the price is not known; null when not set up. */
  readonly spend: string | null;
  /** The switch shows only when the Mac is set up for it. */
  readonly switchable: boolean;
  readonly on: boolean;
  /** The note inside its Models row, which already says what goes where: what it does, without saying it twice. */
  readonly inRow: string;
}

export function meaningFacts(e: EmbeddingFacts): MeaningFacts {
  const title = "Search by meaning";
  if (!e.ready) {
    const note = NOT_SET_UP + " Search by words still works.";
    return { title, note, spend: null, switchable: false, on: false, inRow: note };
  }
  const who = companies(e.providers);
  const to = who.length > 0 ? listWords(who) : "the provider it picks";
  const through = e.via === "openai" ? "OpenAI" : "OpenRouter";
  const sent = e.via === "openai" ? "go to OpenAI" : "go to " + to + " through " + through;
  const pictures = e.indexed?.pictures === "left-out" ? " Pictures are not accepted, so the sections you keep as pictures are found by their captions." : "";
  const note =
    "Finds notes and concepts by what they mean, not only by their words. Your concept texts, your converted text and the sections you keep as pictures " +
    sent +
    ". Your handwriting itself is never sent for search." +
    pictures;
  let spend: string | null = null;
  if (e.limits !== null) {
    spend = e.limits.price === "not-known" ? "Price not known, so nothing more is sent today." : dollars(e.limits.spentUsdToday) + " of " + dollars(e.limits.maxUsdPerDay) + " today.";
  }
  const inRow = "Finds notes and concepts by what they mean, not only by their words. Your handwriting itself is never sent for search." + pictures;
  return { title, note, spend, switchable: true, on: e.on, inRow };
}

/** One line under "For setting up": the exact words the server sent, for the person who sets the Mac up. */
export interface SetupLine {
  readonly term: string;
  readonly detail: string;
}

/** The exact facts and reasons, setting names included; shown only inside the closed "For setting up" row. */
export function setupLines(o: Openness): readonly SetupLine[] {
  const out: SetupLine[] = [];
  const r = o.reader;
  if (r) {
    if (r.kind !== "") out.push({ term: "Reader", detail: r.kind });
    if (r.ready) {
      out.push({ term: "Model", detail: r.model });
      if (r.providers.length > 0) out.push({ term: "Providers", detail: r.providers.join(", ") });
    } else out.push({ term: "Reader off", detail: r.why.trim() || "no reason given" });
  }
  if (o.math && !o.math.ready) out.push({ term: "Math service off", detail: o.math.why.trim() || "no reason given" });
  const e = o.embeddings;
  if (e) {
    if (e.ready) {
      out.push({ term: "Search model", detail: e.model });
      if (e.providers.length > 0) out.push({ term: "Search providers", detail: e.providers.join(", ") });
      if (e.dimensions !== null) out.push({ term: "Vector size", detail: String(e.dimensions) });
      if (e.indexed) out.push({ term: "Indexed", detail: e.indexed.notes + " notes, " + e.indexed.concepts + " concepts" });
    } else out.push({ term: "Search by meaning off", detail: e.why.trim() || "no reason given" });
  }
  return out;
}
