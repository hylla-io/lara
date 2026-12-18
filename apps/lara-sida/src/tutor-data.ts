/**
 * The tutor page's pure parts: what a question is about (from the hash), the body it sends to
 * POST /api/tutor/ask, reading the reply (CONTRACT.md, "The tutor"), and reading GET /api/tutor:
 * whether the tutor is on, and the conversation the server keeps, so leaving and coming back
 * loses nothing.
 */
import type { TutorBlockView, TutorReplyView } from "lara-delat";

export const API_TUTOR = "/api/tutor";
export const API_TUTOR_ASK = "/api/tutor/ask";
export const QUESTION_MAX = 2000;

export type About = { readonly concept: string } | { readonly problem: string } | null;

/** "#concept=c%2Flimit" asks about the concept "c/limit"; "#problem=…" about a problem; else nothing. */
export function parseAbout(hash: string): About {
  const m = /^#(concept|problem)=(.+)$/.exec(hash);
  if (!m) return null;
  try {
    const id = decodeURIComponent(m[2]!);
    if (id === "") return null;
    return m[1] === "concept" ? { concept: id } : { problem: id };
  } catch {
    return null;
  }
}

export const aboutHash = (a: About): string => (a === null ? "" : "concept" in a ? "#concept=" + encodeURIComponent(a.concept) : "#problem=" + encodeURIComponent(a.problem));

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
  return { on: true, blocks, hintLevel: typeof v.hintLevel === "number" ? v.hintLevel : 0, gaveAnswer: v.gaveAnswer === true };
}

/** The words over a tutor's reply: a hint says it is not the answer. */
export function tutorWho(blocks: readonly TutorBlockView[]): string {
  if (blocks.some((b) => b.kind === "answer")) return "Tutor · the answer";
  if (blocks.some((b) => b.kind === "hint")) return "Tutor · a hint, not the answer";
  return "Tutor";
}

/** After a hint on a problem, the next asks that do real work. */
export function followUps(reply: { readonly hintLevel: number; readonly gaveAnswer: boolean; readonly blocks: readonly TutorBlockView[] }, about: About): readonly { label: string; question: string }[] {
  if (about === null || !("problem" in about) || reply.gaveAnswer || !reply.blocks.some((b) => b.kind === "hint")) return [];
  const out: { label: string; question: string }[] = [];
  if (reply.hintLevel < 3) out.push({ label: "A bigger hint", question: "Please give me a bigger hint." });
  out.push({ label: "Show me the answer", question: "Please show me the answer." });
  return out;
}

export type Turn = { readonly who: "you"; readonly text: string } | { readonly who: "tutor"; readonly blocks: readonly TutorBlockView[]; readonly hintLevel: number; readonly gaveAnswer: boolean };

/** GET /api/tutor as the page uses it: on or not, the plain reason, and the kept turns in order. */
export function asTutorState(v: unknown): { on: boolean; reason: string | null; turns: Turn[] } | null {
  if (!isObj(v) || v.v !== 1 || typeof v.on !== "boolean" || !Array.isArray(v.turns)) return null;
  const reason = typeof v.reason === "string" ? v.reason : null;
  const turns: Turn[] = [];
  for (const t of v.turns) {
    if (!isObj(t) || typeof t.question !== "string") continue;
    const r = asTutorReply({ on: true, blocks: t.blocks, hintLevel: t.hintLevel, gaveAnswer: t.gaveAnswer });
    if (!r?.on) continue;
    turns.push({ who: "you", text: t.question }, { who: "tutor", blocks: r.blocks, hintLevel: r.hintLevel, gaveAnswer: r.gaveAnswer });
  }
  return { on: v.on, reason, turns };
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
