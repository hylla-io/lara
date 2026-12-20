/**
 * The fixing step: a chat model corrects a raw transcript against the page's terms, without changing
 * what was said. Its answer is checked, and a fix that drifts is refused in favour of the raw text.
 */
import type { PriceModel } from "./catalog.ts";
import type { CostPart } from "./request.ts";

export interface FixChange {
  readonly from: string;
  readonly to: string;
  readonly why: string;
}

export interface FixAsk {
  readonly raw: string;
  /** The page's terms, already budgeted; empty when context is off. */
  readonly terms: readonly string[];
  readonly language?: string;
}

export const FIX_SYSTEM = [
  "You correct a speech transcript. The speaker dictated it; a speech-to-text model wrote it out.",
  "Fix only what the model got wrong: names, terms and words misheard, spelling, capitals and punctuation.",
  "Use the page's terms to spell names and terms the way the page does, when the transcript clearly means them.",
  "Never change the meaning. Never add, remove or reorder ideas. Never answer the speaker, explain, summarise or add a sentence.",
  "Keep the speaker's language and words. Keep numbers, negations (not, no, never, inte, aldrig) and quantities exactly.",
  "Write mathematics as LaTeX between single dollar signs, such as $x^2 + 1$, only where the speaker clearly dictated a formula; otherwise leave words as words.",
  "If nothing needs fixing, return the transcript unchanged with no changes.",
  'Answer with JSON only, of the form {"text": "<the corrected transcript>", "changes": [{"from": "<as heard>", "to": "<as fixed>", "why": "<a few words>"}]}.',
].join("\n");

/** The JSON schema of the answer, for a client that asks for structured output. */
export const FIX_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string" },
    changes: {
      type: "array",
      items: {
        type: "object",
        properties: { from: { type: "string" }, to: { type: "string" }, why: { type: "string" } },
        required: ["from", "to", "why"],
        additionalProperties: false,
      },
    },
  },
  required: ["text", "changes"],
  additionalProperties: false,
} as const;

/** The system and user messages for one fix. */
export function fixPrompt(ask: FixAsk): { readonly system: string; readonly user: string } {
  const lines: string[] = [];
  if (ask.language !== undefined) lines.push("Language: " + ask.language);
  lines.push(ask.terms.length > 0 ? "Page terms: " + ask.terms.join(", ") : "Page terms: (none)");
  lines.push("Transcript (between the markers):", "<<<", ask.raw, ">>>");
  return { system: FIX_SYSTEM, user: lines.join("\n") };
}

export type FixCheck =
  | { readonly accepted: true; readonly text: string; readonly changes: readonly FixChange[] }
  | { readonly accepted: false; readonly reason: string; readonly text: string };

/** The bounds a fix must keep. */
export interface DriftBounds {
  /** Token edits allowed, as a share of the raw tokens. Default 0.34. */
  readonly editShare: number;
  /** Token edits always allowed. Default 2. */
  readonly minEdits: number;
  /** The fixed words' characters over the raw words' (math spans and the words they replace left out). Default [0.5, 1.6]. */
  readonly ratio: readonly [number, number];
  /** Below this many characters the ratio is not used; the difference must be at most absChars. Default 40. */
  readonly ratioFromChars: number;
  readonly absChars: number;
  /** The longest run of added words. Default 3. */
  readonly maxAddedRun: number;
}

export const DEFAULT_BOUNDS: DriftBounds = { editShare: 0.34, minEdits: 2, ratio: [0.5, 1.6], ratioFromChars: 40, absChars: 25, maxAddedRun: 3 };

interface Tok {
  readonly t: string;
  readonly sentence: number;
  readonly math: boolean;
}

const MATH_MARK = "\u0000";
const TOKENS = /\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\])+\$|[\p{L}\p{N}]+(?:['’][\p{L}]+)*|[.!?]+(?=\s|$)/gu;

/** Words, maths spans (one token each) and sentence numbers. */
export function tokensOf(text: string): Tok[] {
  const out: Tok[] = [];
  let sentence = 0;
  let sawWord = false;
  for (const m of text.normalize("NFC").matchAll(TOKENS)) {
    const s = m[0];
    if (/^[.!?]+$/u.test(s)) {
      if (sawWord) sentence += 1;
      sawWord = false;
      continue;
    }
    sawWord = true;
    if (s.startsWith("$")) out.push({ t: MATH_MARK + s.replace(/^\$+|\$+$/gu, "").replace(/\s+/gu, ""), sentence, math: true });
    else out.push({ t: s.toLowerCase().replace(/’/gu, "'"), sentence, math: false });
  }
  return out;
}

const NUMBER_WORDS: Readonly<Record<string, number>> = (() => {
  const en = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
  const sv = "noll _ två tre fyra fem sex sju åtta nio tio elva tolv tretton fjorton femton sexton sjutton arton nitton tjugo".split(" ");
  const out: Record<string, number> = { thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000, trettio: 30, fyrtio: 40, femtio: 50, hundra: 100, tusen: 1000, squared: 2, cubed: 3, kvadrat: 2 };
  en.forEach((w, i) => (out[w] = i));
  sv.forEach((w, i) => {
    if (w !== "_") out[w] = i;
  });
  return out;
})();

const MATH_WORDS = new Set(
  (
    "plus minus times over divided by equals equal is are squared cubed square root of the to power sub superscript subscript open close bracket brackets parenthesis paren " +
    "integral sum from dx dy dt d prime dot hat bar inverse transpose infinity approaches tends goes limit as derivative partial with respect fraction log ln sin cos tan exp " +
    "alpha beta gamma delta epsilon theta lambda mu pi sigma phi psi omega greater less than or and minus negative half third quarter " +
    "gånger delat med lika är upphöjt roten ur kvadrat från till derivatan integralen av"
  ).split(" "),
);

/** Edit distance between two short strings, by characters. */
function charDistance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

const bare = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "");

/** A spelling fix (lamda to lambda, rieman to Riemann), not a different word: costs half an edit. */
function nearSpelling(a: string, b: string): boolean {
  if (a.startsWith(MATH_MARK) || b.startsWith(MATH_MARK)) return false;
  const d = charDistance(bare(a), bare(b));
  return d <= 2 && d <= 0.34 * Math.max(a.length, b.length);
}

/** Whether a maths span says what these spoken words said: its letters and numbers are among them. */
function explains(span: string, run: readonly string[]): boolean {
  const body = span.slice(MATH_MARK.length).replace(/\\[A-Za-z]+/gu, " ");
  const said = new Set(run);
  const saidNumbers = new Set(run.map(numberOf).filter((v): v is number => v !== undefined));
  for (const d of body.matchAll(/\d+(?:\.\d+)?/gu)) if (!saidNumbers.has(Number(d[0]))) return false;
  for (const l of body.matchAll(/\p{L}/gu)) if (!said.has(l[0].toLowerCase())) return false;
  return true;
}

const numberOf = (t: string): number | undefined => (/^\d+(\.\d+)?$/u.test(t) ? Number(t) : NUMBER_WORDS[t]);
const mathy = (t: string): boolean => /^\d+(\.\d+)?$/u.test(t) || /^\p{L}$/u.test(t) || MATH_WORDS.has(t) || NUMBER_WORDS[t] !== undefined;
const same = (a: string, b: string): boolean => a === b || (numberOf(a) !== undefined && numberOf(a) === numberOf(b));

interface Alignment {
  readonly edits: number;
  /** For each fixed token: true when it was added (matched no raw token). */
  readonly added: readonly boolean[];
  /** Raw tokens a maths span took in. */
  readonly absorbed: readonly boolean[];
}

/** Token-level edit distance, where a maths span may stand for a run of spoken maths words at no cost. */
export function align(raw: readonly string[], fixed: readonly string[]): Alignment {
  const n = raw.length;
  const m = fixed.length;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const back: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  // back: 1 delete raw, 2 add fixed, 3 match or change, 4 two raw as one, 5 one raw as two, 10+k a maths span taking k raw tokens.
  for (let i = 1; i <= n; i++) {
    cost[i]![0] = i;
    back[i]![0] = 1;
  }
  for (let j = 1; j <= m; j++) {
    cost[0]![j] = j;
    back[0]![j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let best = cost[i - 1]![j]! + 1;
      let how = 1;
      if (cost[i]![j - 1]! + 1 < best) {
        best = cost[i]![j - 1]! + 1;
        how = 2;
      }
      const r = raw[i - 1]!;
      const f = fixed[j - 1]!;
      const sub = cost[i - 1]![j - 1]! + (same(r, f) ? 0 : nearSpelling(r, f) ? 0.5 : 1);
      if (sub < best) {
        best = sub;
        how = 3;
      }
      // Two words heard as one, or one as two ("egen värdet" for "egenvärdet"): one edit.
      if (i >= 2 && (raw[i - 2]! + r === f || nearSpelling(raw[i - 2]! + r, f)) && cost[i - 2]![j - 1]! + 1 < best) {
        best = cost[i - 2]![j - 1]! + 1;
        how = 4;
      }
      if (j >= 2 && (fixed[j - 2]! + f === r || nearSpelling(fixed[j - 2]! + f, r)) && cost[i - 1]![j - 2]! + 1 < best) {
        best = cost[i - 1]![j - 2]! + 1;
        how = 5;
      }
      if (f.startsWith(MATH_MARK)) {
        for (let k = 1; k <= Math.min(i, 40) && mathy(raw[i - k]!); k++) {
          if (cost[i - k]![j - 1]! < best && explains(f, raw.slice(i - k, i))) {
            best = cost[i - k]![j - 1]!;
            how = 10 + k;
          }
        }
      }
      cost[i]![j] = best;
      back[i]![j] = how;
    }
  }
  const added = new Array<boolean>(m).fill(false);
  const absorbed = new Array<boolean>(n).fill(false);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const how = back[i]![j]!;
    if (how === 1) i -= 1;
    else if (how === 2) {
      added[j - 1] = true;
      j -= 1;
    } else if (how === 3) {
      i -= 1;
      j -= 1;
    } else if (how === 4) {
      i -= 2;
      j -= 1;
    } else if (how === 5) {
      i -= 1;
      j -= 2;
    } else {
      const k = how - 10;
      for (let q = 1; q <= k; q++) absorbed[i - q] = true;
      i -= k;
      j -= 1;
    }
  }
  return { edits: cost[n]![m]!, added, absorbed };
}

const NEGATIONS = new Set(["not", "no", "never", "none", "nothing", "nobody", "neither", "nor", "cannot", "inte", "ej", "aldrig", "ingen", "inget", "inga", "varken"]);
const negations = (toks: readonly Tok[]): number => toks.filter((x) => !x.math && (NEGATIONS.has(x.t) || x.t.endsWith("n't"))).length;

function numbers(toks: readonly Tok[]): number[] {
  const out: number[] = [];
  for (const x of toks) {
    if (x.math) for (const d of x.t.matchAll(/\d+(?:\.\d+)?/gu)) out.push(Number(d[0]));
    else {
      const v = numberOf(x.t);
      if (v !== undefined) out.push(v);
    }
  }
  return out;
}

function readChanges(v: unknown): FixChange[] | null {
  if (!Array.isArray(v) || v.length > 60) return null;
  const out: FixChange[] = [];
  for (const c of v) {
    if (typeof c !== "object" || c === null) return null;
    const { from, to, why } = c as Record<string, unknown>;
    if (typeof from !== "string" || typeof to !== "string" || typeof why !== "string") return null;
    if (from.length > 300 || to.length > 300 || why.length > 300) return null;
    out.push({ from, to, why });
  }
  return out;
}

/** The answer's JSON: strict, with at most one code fence around it. */
export function readFixAnswer(answer: string): { readonly text: string; readonly changes: readonly FixChange[] } | null {
  const body = answer.trim().replace(/^\u0060\u0060\u0060(?:json)?\s*\n([\s\S]*)\n\u0060\u0060\u0060$/u, "$1");
  let j: unknown;
  try {
    j = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null) return null;
  const { text, changes } = j as Record<string, unknown>;
  if (typeof text !== "string") return null;
  const list = readChanges(changes ?? []);
  return list === null ? null : { text, changes: list };
}

const refuse = (raw: string, reason: string): FixCheck => ({ accepted: false, reason, text: raw });

/** Checks a fix against the raw transcript; a fix that drifts is refused and the raw text kept. */
export function checkFix(raw: string, answer: string | { readonly text: string; readonly changes: readonly FixChange[] }, bounds: DriftBounds = DEFAULT_BOUNDS): FixCheck {
  if (raw.trim() === "") return refuse(raw, "there was nothing to fix");
  const read = typeof answer === "string" ? readFixAnswer(answer) : answer;
  if (read === null) return refuse(raw, "the fix did not read");
  const fixedText = read.text.trim();
  if (fixedText === "") return refuse(raw, "the fix was empty");
  const r = tokensOf(raw);
  const f = tokensOf(fixedText);
  const a = align(
    r.map((x) => x.t),
    f.map((x) => x.t),
  );
  let run = 0;
  for (const added of a.added) {
    run = added ? run + 1 : 0;
    if (run > bounds.maxAddedRun) return refuse(raw, "the fix added words");
  }
  const sentences = new Map<number, { all: boolean }>();
  f.forEach((x, i) => {
    const s = sentences.get(x.sentence) ?? { all: true };
    s.all = s.all && a.added[i] === true;
    sentences.set(x.sentence, s);
  });
  if ([...sentences.values()].some((s) => s.all)) return refuse(raw, "the fix added a sentence");
  const allowed = Math.max(bounds.minEdits, Math.ceil(bounds.editShare * r.length));
  if (a.edits > allowed) return refuse(raw, "the fix changed too many words");
  const rawChars = r.filter((_, i) => !a.absorbed[i]).reduce((n, x) => n + x.t.length, 0);
  const fixChars = f.filter((x) => !x.math).reduce((n, x) => n + x.t.length, 0);
  if (Math.max(rawChars, fixChars) >= bounds.ratioFromChars) {
    const ratio = fixChars / Math.max(1, rawChars);
    if (ratio < bounds.ratio[0] || ratio > bounds.ratio[1]) return refuse(raw, "the fix changed the length too much");
  } else if (Math.abs(fixChars - rawChars) > bounds.absChars) return refuse(raw, "the fix changed the length too much");
  if (negations(r) !== negations(f)) return refuse(raw, "the fix changed a negation");
  const heard = new Set(numbers(r));
  if (numbers(f).some((v) => !heard.has(v))) return refuse(raw, "the fix changed a number");
  return { accepted: true, text: fixedText, changes: read.changes };
}

/** The part of a chat client the fixer uses; uttag's Model fits (its complete takes a wider request). */
export interface ChatClient {
  complete(request: {
    readonly system?: string;
    readonly messages: readonly { readonly role: "user"; readonly parts: readonly { readonly type: "text"; readonly text: string }[] }[];
    readonly json?: { readonly schema: Record<string, unknown>; readonly name?: string };
    readonly maxOutputTokens?: number;
    readonly temperature?: number;
    readonly tag?: string;
    readonly signal?: AbortSignal;
  }): Promise<{ readonly text: string; readonly json?: unknown; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly costUsd?: number }; readonly model: string }>;
}

export interface FixOutcome {
  readonly text: string;
  readonly changes: readonly FixChange[];
  /** "fixed": the fix passed; "kept": refused, the raw text kept; "failed": the call failed, the raw text kept. */
  readonly result: "fixed" | "kept" | "failed";
  readonly reason?: string;
  readonly cost: CostPart;
  readonly model?: string;
}

function costOf(usage: { readonly inputTokens: number; readonly outputTokens: number; readonly costUsd?: number } | undefined, price: PriceModel): CostPart {
  const tokens = usage === undefined ? {} : { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
  if (usage?.costUsd !== undefined) return { usd: usage.costUsd, kind: "reported", ...tokens };
  if (price.per === "subscription") return { usd: 0, kind: "subscription", ...tokens };
  if (price.per === "token" && usage !== undefined) {
    return { usd: (usage.inputTokens * price.inputPerMTokUsd + usage.outputTokens * price.outputPerMTokUsd) / 1_000_000, kind: "estimated", ...tokens };
  }
  return { usd: null, kind: "unknown", ...tokens };
}

/** Runs one fix through a chat client and checks it. Never throws; the raw text is the fallback. */
export async function runFix(client: ChatClient, ask: FixAsk, price: PriceModel, options: { readonly signal?: AbortSignal; readonly bounds?: DriftBounds } = {}): Promise<FixOutcome> {
  const p = fixPrompt(ask);
  let res: Awaited<ReturnType<ChatClient["complete"]>>;
  try {
    res = await client.complete({
      system: p.system,
      messages: [{ role: "user", parts: [{ type: "text", text: p.user }] }],
      json: { schema: FIX_SCHEMA as unknown as Record<string, unknown>, name: "speech_fix" },
      maxOutputTokens: Math.min(4000, 200 + Math.ceil(ask.raw.length / 2)),
      temperature: 0,
      tag: "speech-fix",
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
  } catch (e) {
    const spent = typeof e === "object" && e !== null ? (e as { spent?: { inputTokens: number; costUsd?: number } }).spent : undefined;
    const cost: CostPart = spent?.costUsd !== undefined ? { usd: spent.costUsd, kind: "reported" } : { usd: price.per === "subscription" || price.per === "free" ? 0 : null, kind: price.per === "subscription" ? "subscription" : "unknown" };
    return { text: ask.raw, changes: [], result: "failed", reason: "the fixing call failed", cost };
  }
  const answer = res.json !== undefined && typeof res.json === "object" && res.json !== null ? (readFixAnswer(JSON.stringify(res.json)) ?? res.text) : res.text;
  const check = checkFix(ask.raw, answer, options.bounds);
  const cost = costOf(res.usage, price);
  return check.accepted
    ? { text: check.text, changes: check.changes, result: "fixed", cost, model: res.model }
    : { text: ask.raw, changes: [], result: "kept", reason: check.reason, cost, model: res.model };
}
