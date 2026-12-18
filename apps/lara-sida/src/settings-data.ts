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

export interface Openness {
  readonly reader: ReaderFacts | null;
  readonly math: { readonly ready: true } | { readonly ready: false; readonly why: string } | null;
  readonly limits: { readonly maxUsdPerDay: number; readonly spentUsdToday: number } | null;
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
  return { reader, math, limits: cap !== null && spent !== null ? { maxUsdPerDay: cap, spentUsdToday: spent } : null };
}

/** Dollars as a person reads them: cents, or four places when the sum is under a cent. */
export function dollars(usd: number): string {
  if (usd > 0 && usd < 0.01) return "$" + usd.toFixed(4);
  return "$" + usd.toFixed(2);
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
  return { spent: dollars(spent), cap: dollars(cap), percent };
}

const KIND_WORDS: Readonly<Record<string, string>> = { openrouter: "OpenRouter", "claude-code": "Claude Code" };

/** The kind as a name: OpenRouter, Claude Code, or the server's own word for a kind this page does not know. */
export const kindName = (kind: string): string => KIND_WORDS[kind] ?? kind;

const cap = (w: string): string => (w === "" ? w : w.charAt(0).toUpperCase() + w.slice(1));

/**
 * A model id as a person reads it: "qwen/qwen3.8-27b" is "Qwen 3.8 27B", "google/gemini-2.5-flash"
 * is "Gemini 2.5 Flash", "haiku" is "Haiku". The maker before the slash and a ":variant" are left out.
 */
export function modelWords(id: string): string {
  const name = (id.split("/").pop() ?? id).split(":")[0] ?? "";
  const words = name
    .split(/[-_\s]+/)
    .filter((w) => w !== "")
    .flatMap((w) => {
      // A size such as 27b or 8x7b reads in capitals.
      if (/^\d+(\.\d+)?(x\d+)?[bmk]$/i.test(w)) return [w.toUpperCase().replace("X", "x")];
      // Letters then a version, as qwen3.8: two words.
      const m = /^([a-z]+)(\d[\d.]*)$/i.exec(w);
      return m ? [cap(m[1]!), m[2]!] : [cap(w)];
    });
  return words.length > 0 ? words.join(" ") : id;
}

/** A provider's routing name as a name: "wafer" is "Wafer", "google-vertex" is "Google Vertex". */
export const providerWords = (slug: string): string =>
  slug
    .split(/[-_\s/]+/)
    .filter((w) => w !== "")
    .map(cap)
    .join(" ");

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
  return out;
}
