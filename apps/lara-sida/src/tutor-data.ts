/**
 * The tutor page's pure parts: what a question is about (from the hash), the body it sends to
 * POST /api/tutor/ask, reading the reply (CONTRACT.md, "The tutor"), and reading GET /api/tutor:
 * whether the tutor is on, and the conversation the server keeps, so leaving and coming back
 * loses nothing.
 */
import type { CostView, TutorBlockView, TutorReplyView } from "lara-delat";
import { courseHref } from "./course-data.ts";
import { modelWords } from "./settings-data.ts";

export const API_TUTOR = "/api/tutor";
export const API_TUTOR_ASK = "/api/tutor/ask";
export const QUESTION_MAX = 2000;

/** Where a question is asked: a concept, a problem or a unit of the course; null for anything. */
export type About = { readonly concept: string } | { readonly problem: string } | { readonly unit: string } | null;

/** "#concept=c%2Flimit" asks about the concept "c/limit"; "#problem=…" about a problem; "#unit=…" about a unit; else nothing. */
export function parseAbout(hash: string): About {
  const m = /^#(concept|problem|unit)=(.+)$/.exec(hash);
  if (!m) return null;
  try {
    const id = decodeURIComponent(m[2]!);
    if (id === "") return null;
    return m[1] === "concept" ? { concept: id } : m[1] === "problem" ? { problem: id } : { unit: id };
  } catch {
    return null;
  }
}

/** The place's kind and id, or null. */
export function aboutPlace(a: About): { readonly kind: "concept" | "problem" | "unit"; readonly id: string } | null {
  if (a === null) return null;
  if ("concept" in a) return { kind: "concept", id: a.concept };
  if ("problem" in a) return { kind: "problem", id: a.problem };
  return { kind: "unit", id: a.unit };
}

export const aboutHash = (a: About): string => {
  const p = aboutPlace(a);
  return p === null ? "" : "#" + p.kind + "=" + encodeURIComponent(p.id);
};

/** GET /api/tutor for one place: that place's kept turns. */
export const statePath = (a: About): string => {
  const p = aboutPlace(a);
  return p === null ? API_TUTOR : API_TUTOR + "?" + p.kind + "=" + encodeURIComponent(p.id);
};

/** The tutor opened at a place: the place shows as a chip the person can remove. */
export const tutorPlaceHref = (a: About): string => "/tutor.html" + aboutHash(a);

/** The quiet second action under the question box: an explainer of the place, or of what is typed. Null: none. */
export function explainAction(question: string, about: About): { readonly label: string; readonly ask: { concept?: string; problem?: string; unit?: string; question?: string } } | null {
  const q = question.trim();
  const p = aboutPlace(about);
  const place = p === null ? {} : { [p.kind]: p.id };
  if (q !== "") return { label: "Show me", ask: { ...place, question: q.slice(0, QUESTION_MAX) } };
  if (p !== null) return { label: "Explain this to me", ask: place };
  return null;
}

/** The request body, or why it cannot be sent. */
export function askBody(question: string, about: About): { body: string } | { problem: string } {
  const q = question.trim();
  if (q === "") return { problem: "Write a question first." };
  if (q.length > QUESTION_MAX) return { problem: "A question is at most " + QUESTION_MAX + " characters." };
  return { body: JSON.stringify({ question: q, ...(about ?? {}) }) };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const KINDS = new Set(["text", "math", "concept", "section", "hint", "answer", "next", "check", "unsure", "remember"]);

export function asTutorReply(v: unknown): TutorReplyView | null {
  if (!isObj(v)) return null;
  if (v.on === false) return typeof v.reason === "string" ? { on: false, reason: v.reason } : null;
  if (v.on !== true || !Array.isArray(v.blocks)) return null;
  const blocks = v.blocks.filter((b): b is TutorBlockView => isObj(b) && typeof b.kind === "string" && KINDS.has(b.kind));
  const cost = asCost(v.cost);
  return { on: true, blocks, hintLevel: typeof v.hintLevel === "number" ? v.hintLevel : 0, gaveAnswer: v.gaveAnswer === true, ...(cost !== null ? { cost } : {}) };
}

/** A cost the server sent (lara-delat CostView), or null when it sent none or one that does not read. */
export function asCost(v: unknown): CostView | null {
  if (!isObj(v) || (v.kind !== "reported" && v.kind !== "list-price-subscription")) return null;
  const n = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
  if (!(v.usd === null || n(v.usd)) || !n(v.calls) || !n(v.unknownCalls)) return null;
  return { usd: v.usd, calls: v.calls, unknownCalls: v.unknownCalls, kind: v.kind };
}

/** Dollars as a person reads them: "$0.04", "under a cent", "$1.20"; never four decimals. */
export function dollars(usd: number): string {
  if (usd < 0.005) return "under a cent";
  return "$" + usd.toFixed(2);
}

/** "about $0.04", or "under a cent" (no "about" before it). */
const aboutDollars = (usd: number): string => (usd < 0.005 ? "under a cent" : "about " + dollars(usd));

/**
 * The model in a "who" line as a person reads it: an id becomes its name ("qwen/qwen3.8-27b, through OpenRouter" is
 * "Qwen 3.8 27B, through OpenRouter"); words that are already a name ("Claude Opus, through Claude Code") stay.
 */
export function humanWho(who: string): string {
  const w = who.trim();
  const m = /^(\S+?)(,?)(\s.*)?$/su.exec(w);
  if (m === null) return w;
  const first = m[1]!;
  if (!/[/:_-]/.test(first) && !/\d/.test(first)) return w;
  return modelWords(first) + m[2] + (m[3] ?? "");
}

/** Where a question goes, said once: the model by name (its route waits behind "Where it goes"), and the day's limit. */
export function goesWords(who: string | null): string {
  return "Your question and the idea it is about go to " + (who === null ? "the tutor's model" : humanWho(who)) + ". At most 50 questions a day.";
}

/**
 * The turns as shown: a question asked again with the same answer is one exchange, at the place it was last asked.
 * Pairs are compared by the question's words and the answer's blocks.
 */
export function distinctTurns(turns: readonly Turn[]): Turn[] {
  const key = (q: Turn | undefined, a: Turn | undefined): string | null =>
    q?.who === "you" && a?.who === "tutor" ? q.text.trim().toLowerCase() + "\u0000" + JSON.stringify(a.blocks) : null;
  const out: Turn[] = [];
  for (let i = 0; i < turns.length; i++) {
    const k = key(turns[i], turns[i + 1]);
    // An exchange the very next one repeats is left out: the later one stands for both.
    if (k !== null && k === key(turns[i + 2], turns[i + 3])) {
      i += 1;
      continue;
    }
    out.push(turns[i]!);
  }
  return out;
}

/** What kind of number it is, said after it: nothing for a charge the provider reported. */
const kindWords = (c: CostView): string => (c.kind === "list-price-subscription" ? " at list price, on your subscription" : "");

/**
 * The quiet line after one answer or one explainer: what its calls cost, as the ledger recorded them, and never a
 * guess. "This cost about $0.04." from a provider's reported charge; "This cost about $0.04 at list price, on your
 * subscription." from Claude Code on his subscription; a call that reported no cost is said to have none.
 * null when there were no calls to count.
 */
export function costWords(c: CostView | null | undefined): string | null {
  if (c === null || c === undefined || c.calls === 0) return null;
  if (c.usd === null) return c.calls === 1 ? "Its cost was not reported." : "Their cost was not reported.";
  const missing = c.unknownCalls === 0 ? "" : c.unknownCalls === 1 ? "; one call did not report its cost" : "; " + c.unknownCalls + " calls did not report their cost";
  if (c.usd === 0 && c.unknownCalls === 0) return "This was free.";
  return "This cost " + aboutDollars(c.usd) + kindWords(c) + missing + ".";
}

/** Today's line on the Tutor page, behind the daily limit: "Today: 3 calls, about $0.12." null with no calls yet. */
export function todayCostWords(c: CostView | null | undefined): string | null {
  if (c === null || c === undefined || c.calls === 0) return null;
  const calls = c.calls === 1 ? "1 call" : c.calls + " calls";
  if (c.usd === null) return "Today: " + calls + ", cost not reported.";
  const missing = c.unknownCalls === 0 ? "" : ", " + c.unknownCalls + " without a reported cost";
  return "Today: " + calls + ", " + aboutDollars(c.usd) + kindWords(c) + missing + ".";
}

/** Today's cost with one more answer's added: the same kind, unknown calls counted. */
export function addCost(a: CostView | null, b: CostView): CostView {
  if (a === null) return b;
  const usd = a.usd === null && b.usd === null ? null : (a.usd ?? 0) + (b.usd ?? 0);
  return { usd, calls: a.calls + b.calls, unknownCalls: a.unknownCalls + b.unknownCalls, kind: b.kind };
}

/** Where a unit's chip goes: the unit in its track ("unit/calculus-1/7" is track calculus-1, unit 7), else the course. */
export function unitHref(id: string): string {
  const m = /^unit\/(.+)\/(\d+)$/.exec(id);
  return m === null ? courseHref({ kind: "today" }) : courseHref({ kind: "track", id: m[1]!, unit: Number(m[2]) });
}

/** The words over a tutor's reply: a hint says it is not the answer. `who` names the speaker: "Agent" in the notebook's Agent sheet. */
export function tutorWho(blocks: readonly TutorBlockView[], who = "Tutor"): string {
  if (blocks.some((b) => b.kind === "answer")) return who + " · the answer";
  if (blocks.some((b) => b.kind === "hint")) return who + " · a hint, not the answer";
  return who;
}

/** After a hint on a problem or on a note that holds one, the next asks that do real work. */
export function followUps(reply: { readonly hintLevel: number; readonly gaveAnswer: boolean; readonly blocks: readonly TutorBlockView[] }, about: About | { readonly note: string }): readonly { label: string; question: string }[] {
  // A problem, or a note: a note that holds a problem gets hints from the tutor, and only then (a hint in the reply).
  if (about === null || !("problem" in about || "note" in about) || reply.gaveAnswer || !reply.blocks.some((b) => b.kind === "hint")) return [];
  const out: { label: string; question: string }[] = [];
  if (reply.hintLevel < 3) out.push({ label: "A bigger hint", question: "Please give me a bigger hint." });
  out.push({ label: "Show me the answer", question: "Please show me the answer." });
  return out;
}

export type Turn = { readonly who: "you"; readonly text: string } | { readonly who: "tutor"; readonly blocks: readonly TutorBlockView[]; readonly hintLevel: number; readonly gaveAnswer: boolean };

/** GET /api/tutor as the page uses it: on or not, the plain reason, and the kept turns in order. */
export function asTutorState(v: unknown): { on: boolean; reason: string | null; turns: Turn[]; today: CostView | null } | null {
  if (!isObj(v) || v.v !== 1 || typeof v.on !== "boolean" || !Array.isArray(v.turns)) return null;
  const reason = typeof v.reason === "string" ? v.reason : null;
  const turns: Turn[] = [];
  for (const t of v.turns) {
    if (!isObj(t) || typeof t.question !== "string") continue;
    const r = asTutorReply({ on: true, blocks: t.blocks, hintLevel: t.hintLevel, gaveAnswer: t.gaveAnswer });
    if (!r?.on) continue;
    turns.push({ who: "you", text: t.question }, { who: "tutor", blocks: r.blocks, hintLevel: r.hintLevel, gaveAnswer: r.gaveAnswer });
  }
  return { on: v.on, reason, turns, today: asCost(v.today) };
}

/** What a failed ask says. */
export function askFailure(status: number | null, body: unknown): string {
  if (status === null) return "Lära on your Mac cannot be reached. Your question is still in the box; ask again in a moment.";
  const message = isObj(body) && typeof body.message === "string" ? body.message : "";
  if (status === 404) return "That idea or problem is not in your course any more.";
  if (status === 503 && message !== "") return message;
  return "The tutor could not take the question just now. It is still in the box; try again in a moment.";
}

/**
 * A math block that is really a sentence, as "\\text{The integer } x \\text{ is even.}", as text with its few
 * symbols as inline math ("The integer $x$ is even."), so it reads in the page's own type; null when the
 * mathematics outweighs the words and the block is a formula.
 */
export function proseOfMath(latex: string): string | null {
  const parts: { text: boolean; s: string }[] = [];
  const re = /\\(?:text|textrm|mbox|textnormal)\s*\{/g;
  let at = 0;
  for (let m = re.exec(latex); m !== null; m = re.exec(latex)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < latex.length && depth > 0; i += 1) {
      if (latex[i] === "\\") i += 1;
      else if (latex[i] === "{") depth += 1;
      else if (latex[i] === "}") depth -= 1;
    }
    if (depth !== 0) return null;
    parts.push({ text: false, s: latex.slice(at, m.index) }, { text: true, s: latex.slice(m.index + m[0].length, i - 1) });
    at = i;
    re.lastIndex = i;
  }
  parts.push({ text: false, s: latex.slice(at) });
  const words = parts.filter((p) => p.text).map((p) => p.s).join("");
  const symbols = parts.filter((p) => !p.text).map((p) => p.s.replace(/\\[,;:! ]|\\q?quad|~|\s|[{}]/g, "").replace(/\\[a-zA-Z]+/g, "#")).join("");
  // A sentence: at least two words, and more letters of words than characters of mathematics.
  if (!/\p{L}{2,}\s+\p{L}/u.test(words) || words.replace(/[^\p{L}]/gu, "").length <= symbols.length) return null;
  if (/[$]/.test(words)) return null;
  return parts
    .map((p) => {
      if (p.text) return p.s;
      const math = p.s.replace(/\\[,;:! ]|\\q?quad|~/g, " ").trim();
      if (math === "") return p.s.replace(/\\[,;:! ]|\\q?quad|~/g, " ").replace(/\s+/g, " ");
      const lead = /^\s/.test(p.s) ? " " : "";
      const tail = /\s$/.test(p.s) ? " " : "";
      // A bare number is set as text: "$2$" would read as money.
      return lead + (/^[\d.,]+$/.test(math) ? math : "$" + math + "$") + tail;
    })
    .join("")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

/** What a reply shows, in order: its blocks, with a book pointer and the idea it opens joined into one line. */
export type TutorPiece =
  | { readonly kind: "block"; readonly block: TutorBlockView }
  | { readonly kind: "pointer"; readonly conceptId: string | null; readonly text: string; readonly where: string | null };

export function tutorPieces(blocks: readonly TutorBlockView[], names: { readonly concept: (id: string) => string | undefined; readonly book: (id: string) => string | undefined }): TutorPiece[] {
  const out: TutorPiece[] = [];
  const concepts = blocks.filter((b): b is Extract<TutorBlockView, { kind: "concept" }> => b.kind === "concept");
  const sections = blocks.filter((b): b is Extract<TutorBlockView, { kind: "section" }> => b.kind === "section");
  const whereOf = (s: Extract<TutorBlockView, { kind: "section" }>): string => [names.book(s.source) ?? s.source, s.chapter, s.section].filter((x) => x).join(", ");
  const nameOf = (c: Extract<TutorBlockView, { kind: "concept" }>): string => (c.text && c.text.trim() !== "" ? c.text.trim() : names.concept(c.conceptId) ?? "Open the idea");
  // Each book section is paired with one idea, in order; what is left over stands alone.
  const pairs = Math.min(concepts.length, sections.length);
  for (const b of blocks) {
    if (b.kind === "concept") {
      const i = concepts.indexOf(b);
      if (i < pairs) {
        const s = sections[i];
        out.push({ kind: "pointer", conceptId: b.conceptId, text: nameOf(b), where: s ? whereOf(s) + (s.text ? ". " + s.text : "") : null });
      } else out.push({ kind: "pointer", conceptId: b.conceptId, text: nameOf(b), where: null });
    } else if (b.kind === "section") {
      const i = sections.indexOf(b);
      if (i >= pairs) out.push({ kind: "pointer", conceptId: null, text: whereOf(b) + (b.text ? ". " + b.text : ""), where: null });
    } else out.push({ kind: "block", block: b });
  }
  return out;
}
