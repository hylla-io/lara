/** What blicka has learnt about how one person shapes their marks, as plain data. */
import { type Hunk, MEANINGLESS, significantHunks } from "./diff.ts";
import { latexTokenSpans, normaliseLatex, normaliseText } from "./normalise.ts";
import { PROMPTS } from "./prompts.ts";
import { type Block, blockContent, type Reading } from "./reading.ts";

export const STYLE_VERSION = 2;

/** Marks this person writes alike, and how they tell them apart. */
export interface Confusable {
  /** The characters or short strings that look alike, for example ["1", "7"]. */
  readonly marks: readonly string[];
  /** How this person writes them, for example "his 1 has a flag, his 7 has a bar". */
  readonly how: string;
}

/**
 * "glyph": one shape mistaken for another. "value": a change of a number or a relation in a
 * line that holds a relation, which could as well be the person fixing their own result, so
 * it reaches the prompt only once repeated or once the reader had doubted that place.
 */
export type CorrectionKind = "glyph" | "value";

/** A misreading: `read` was put where the person wrote `was`. */
export interface Correction {
  readonly read: string;
  readonly was: string;
  /** A few characters around the place, as written, never across a relation sign. */
  readonly context?: string;
  /** How many times it was seen. */
  readonly count: number;
  readonly kind: CorrectionKind;
  /** The reader had marked this place as a doubt at least once. */
  readonly doubted?: boolean;
}

export interface StyleSheet {
  readonly version: typeof STYLE_VERSION;
  readonly confusables: readonly Confusable[];
  readonly corrections: readonly Correction[];
  /** Free notes about shapes, for example "writes x as two back-to-back curves". */
  readonly notes?: readonly string[];
}

export function emptyStyle(): StyleSheet {
  return { version: STYLE_VERSION, confusables: [], corrections: [] };
}

/** What makes a correction worth learning, and when it may reach the prompt. */
export interface LearningRules {
  /** The longest side of a correction, in characters; a single LaTeX command may be longer. */
  readonly maxSpan: number;
  /** A block with more changes than this was rewritten, not misread: nothing is learnt from it. */
  readonly maxChangesPerBlock: number;
  /** Characters of context kept on each side. */
  readonly context: number;
  /** A "value" correction reaches the prompt once seen this many times (or once doubted). */
  readonly promoteAfter: number;
  readonly maxCorrections: number;
  /** Relation signs, as characters and LaTeX commands: equality, inequalities, arrows, sets. */
  readonly relations: readonly string[];
  /**
   * The most math tokens (numbers, LaTeX commands, operator and relation signs) a free-text
   * field, a note or a confusable's description, may hold and still reach the prompt. A field
   * over it could spell out working, so it is left out whole.
   */
  readonly maxMathTokens: number;
}

export const LEARNING: LearningRules = {
  maxSpan: 4,
  maxChangesPerBlock: 3,
  context: 3,
  promoteAfter: 2,
  maxCorrections: 60,
  maxMathTokens: 4,
  relations: [
    "=", "<", ">", "≤", "≥", "≠", "≈", "≡", "≪", "≫", "≅", "≃", "∼", "∝", "⩽", "⩾",
    "→", "←", "↔", "⇒", "⇐", "⇔", "⟶", "⟵", "⟷", "⟹", "⟸", "⟺", "↦",
    "∈", "∉", "⊂", "⊃", "⊆", "⊇",
    "<=", ">=", "!=", "==", ":=", "->", "-->", "=>", "==>", "<-", "<--", "<->", "<=>",
    "\\le", "\\leq", "\\leqslant", "\\ge", "\\geq", "\\geqslant", "\\ne", "\\neq", "\\approx", "\\equiv",
    "\\lt", "\\gt", "\\ll", "\\gg", "\\sim", "\\simeq", "\\cong", "\\propto",
    "\\to", "\\gets", "\\rightarrow", "\\leftarrow", "\\leftrightarrow", "\\Rightarrow", "\\Leftarrow",
    "\\Leftrightarrow", "\\longrightarrow", "\\longleftarrow", "\\Longrightarrow", "\\Longleftarrow",
    "\\Longleftrightarrow", "\\implies", "\\impliedby", "\\iff", "\\mapsto",
    "\\in", "\\notin", "\\subset", "\\subseteq", "\\supset", "\\supseteq",
  ],
};

/** Why the person changed a reading: only a misreading teaches anything about their hand. */
export type CorrectionReason = "misread" | "my-change";

const rules = (r: Partial<LearningRules> | undefined): LearningRules => ({ ...LEARNING, ...r });

/** Where relation signs sit in s, as [start, end) ranges; a command must not run on into a letter. */
function relationRanges(s: string, relations: readonly string[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < s.length; i++) {
    let best = 0;
    for (const r of relations) {
      if (r.length > best && s.startsWith(r, i) && !(r.startsWith("\\") && /[a-zA-Z]/.test(s[i + r.length] ?? ""))) best = r.length;
    }
    if (best > 0) {
      out.push([i, i + best]);
      i += best - 1;
    }
  }
  return out;
}

const hasRelation = (s: string, relations: readonly string[]) => relationRanges(s, relations).length > 0;
const NUMBER = /^[0-9.,+\-−]+$/;
const COMMAND = /^\\[a-zA-Z]+$/;

/** Short enough to be one misread shape: a few characters, or one LaTeX command. */
const short = (s: string, max: number) => s.length <= max || COMMAND.test(s);

/** Context around [start, end) of s, cut at the nearest relation sign on each side. */
function contextAround(s: string, start: number, end: number, r: LearningRules): string {
  const rel = relationRanges(s, r.relations);
  let from = Math.max(0, start - r.context);
  let to = Math.min(s.length, end + r.context);
  for (const [a, b] of rel) {
    if (b <= start) from = Math.max(from, b);
    if (a >= end) to = Math.min(to, a);
  }
  return s.slice(from, to);
}

/** Hunks between two LaTeX strings found token by token, so a command is never cut, as character offsets. */
function latexHunks(a: string, b: string): Hunk[] {
  const ta = latexTokenSpans(a);
  const tb = latexTokenSpans(b);
  const at = (ts: typeof ta, s: string, from: number, to: number): [number, number] =>
    to > from ? [ts[from]!.start, ts[to - 1]!.end] : [ts[from]?.start ?? s.length, ts[from]?.start ?? s.length];
  return significantHunks(
    ta.map((t) => t.token),
    tb.map((t) => t.token),
    MEANINGLESS,
  ).map((h) => {
    const [aStart, aEnd] = at(ta, a, h.aStart, h.aEnd);
    const [bStart, bEnd] = at(tb, b, h.bStart, h.bEnd);
    return { aStart, aEnd, bStart, bEnd };
  });
}

/**
 * The plausible misreadings between a reading's content and its corrected form: each side
 * short and non-empty, at most `maxChangesPerBlock` changes. `marked` are the reader's doubt
 * spans in `read`; a correction that overlaps one is "doubted".
 */
export function corrections(options: {
  read: string;
  corrected: string;
  latex?: boolean;
  marked?: ReadonlyArray<readonly [number, number]>;
  rules?: Partial<LearningRules>;
}): Correction[] {
  const r = rules(options.rules);
  const a = options.read;
  const b = options.corrected;
  const norm = options.latex === false ? normaliseText : normaliseLatex;
  if (norm(a) === norm(b)) return [];
  const hs = options.latex === false ? significantHunks(a, b, MEANINGLESS) : latexHunks(a, b);
  if (hs.length > r.maxChangesPerBlock) return [];
  const equation = hasRelation(a, r.relations) || hasRelation(b, r.relations);
  const out: Correction[] = [];
  for (const h of hs) {
    const read = a.slice(h.aStart, h.aEnd);
    const was = b.slice(h.bStart, h.bEnd);
    if (read.trim() === "" || was.trim() === "") continue;
    if (!short(read, r.maxSpan) || !short(was, r.maxSpan)) continue;
    const relational = hasRelation(read, r.relations) || hasRelation(was, r.relations);
    const value = relational || (equation && NUMBER.test(read) && NUMBER.test(was));
    const doubted = (options.marked ?? []).some(([s, e]) => s < h.aEnd && h.aStart < e);
    const context = relational ? "" : contextAround(b, h.bStart, h.bEnd, r);
    out.push({
      read,
      was,
      ...(context.length > was.length ? { context } : {}),
      count: 1,
      kind: value ? "value" : "glyph",
      ...(doubted ? { doubted } : {}),
    });
  }
  return out;
}

/** Two sightings of one confusion: counts add, glyph evidence and doubt stick, newest context wins. */
function merge(old: Correction, next: Correction): Correction {
  const doubted = old.doubted === true || next.doubted === true;
  const context = next.context ?? old.context;
  return {
    read: next.read,
    was: next.was,
    ...(context !== undefined ? { context } : {}),
    count: old.count + next.count,
    kind: old.kind === "glyph" || next.kind === "glyph" ? "glyph" : "value",
    ...(doubted ? { doubted } : {}),
  };
}

/**
 * The style sheet updated with what a correction taught. Only a "misread" teaches: a
 * "my-change" is the person changing their own work and returns the sheet unchanged. Blocks
 * are paired by position. Pure.
 */
export function learnFrom(options: {
  style: StyleSheet;
  reading: Pick<Reading, "blocks">;
  corrected: { readonly blocks: readonly Pick<Block, "text" | "latex">[] };
  reason: CorrectionReason;
  rules?: Partial<LearningRules>;
}): StyleSheet {
  if (options.reason !== "misread" && options.reason !== "my-change") {
    throw new RangeError('blicka learnFrom: reason must be "misread" or "my-change"');
  }
  if (options.reason === "my-change") return options.style;
  const r = rules(options.rules);
  const merged = new Map<string, Correction>();
  const key = (c: Pick<Correction, "read" | "was">) => JSON.stringify([c.read, c.was]);
  for (const c of options.style.corrections) merged.set(key(c), c);
  const n = Math.min(options.reading.blocks.length, options.corrected.blocks.length);
  for (let i = 0; i < n; i++) {
    const block = options.reading.blocks[i]!;
    const latex = block.latex !== undefined;
    const field = latex ? "latex" : "text";
    const fixed = options.corrected.blocks[i]!;
    const found = corrections({
      read: blockContent(block),
      corrected: latex ? (fixed.latex ?? fixed.text ?? "") : (fixed.text ?? fixed.latex ?? ""),
      latex,
      marked: block.doubts.filter((m) => m.in === field).map((m) => m.at),
      rules: r,
    });
    for (const c of found) {
      const old = merged.get(key(c));
      merged.delete(key(c)); // re-inserted last, so the newest sorts after older ties
      merged.set(key(c), old ? merge(old, c) : c);
    }
  }
  const all = [...merged.values()];
  const kept = all
    .map((c, i) => ({ c, i }))
    .sort((x, y) => y.c.count - x.c.count || y.i - x.i)
    .slice(0, r.maxCorrections)
    .sort((x, y) => x.i - y.i)
    .map((x) => x.c);
  return { ...options.style, corrections: kept };
}

/** The default size of the section's lines, in characters, heading and closing line apart. */
export const STYLE_SECTION_LIMIT = 1200;

export const STYLE_HEADING = PROMPTS.styleHeading;
export const STYLE_CLOSING = PROMPTS.styleClosing;

/** Whitespace of any width, invisible joiners, and LaTeX spacing commands: none of them parts two operands. */
const SPACING = /[\s\u{A0}\u{2000}-\u{200D}\u{2060}\u{FEFF}~]|\\[,;:! ]|\\(?:q?quad|enspace|(?:neg)?(?:thin|med|thick)space)(?![a-zA-Z])|\\[hm]space\*?\{[^}]*\}/gu;
/** What can end the left side of a relation, once spacing is gone. */
const LEFT_OPERAND = /[\p{L}\p{N})}\]$|'!*^_]$/u;
/** What can begin the right side of a relation, once spacing is gone. */
const RIGHT_OPERAND = /^[\p{L}\p{N}({\\[$|+\-−.]/u;

/**
 * A whole relation between two things, such as 2+2=4, x  <  1 or a \to b: never sent in the
 * style section. Spacing is removed first, so no amount of it hides the relation.
 */
export function holdsEquation(s: string, relations: readonly string[] = LEARNING.relations): boolean {
  const t = squeeze(s);
  return relationRanges(t, relations).some(([a, b]) => LEFT_OPERAND.test(t.slice(0, a)) && RIGHT_OPERAND.test(t.slice(b).replace(/^ /, "")));
}

/** s with all spacing gone, but for one space where a LaTeX command would otherwise run into a letter. */
function squeeze(s: string): string {
  return s.replace(SPACING, " ").replace(/ +/g, (run, at: number, all: string) =>
    /\\[a-zA-Z]+$/.test(all.slice(0, at)) && /^[a-zA-Z]/.test(all.slice(at + run.length)) ? " " : "",
  );
}

/** Numbers, LaTeX commands, and operator and relation signs; a hyphen between two letters is a word's. */
const MATH_TOKEN = /\\[a-zA-Z]+|<=>|<->|<=|>=|!=|==|:=|-+>|=+>|<-+|\p{N}+(?:[.,]\p{N}+)*|[=<>+*/^_|≤≥≠≈≡≪≫≅≃∼∝⩽⩾→←↔⇒⇐⇔⟶⟵⟷⟹⟸⟺↦∈∉⊂⊃⊆⊇−±×÷√∑∏∫]|(?<!\p{L})-|-(?!\p{L})/gu;

/** How many math tokens s holds. */
export function mathTokens(s: string): number {
  return s.match(MATH_TOKEN)?.length ?? 0;
}

/** A correction the prompt may carry: glyph-level, and a value change only once confirmed. */
function sendable(c: Correction, r: LearningRules): boolean {
  if (!short(c.read, r.maxSpan) || !short(c.was, r.maxSpan) || c.read.trim() === "" || c.was.trim() === "") return false;
  return c.kind === "glyph" || c.count >= r.promoteAfter || c.doubted === true;
}

/**
 * The style sheet as a prompt section about shapes: a heading, then notes, confusables and
 * corrections most seen first, then a line that says the mathematics is never corrected.
 * Whole lines only, the lines together under `maxChars`; empty when there is nothing to say.
 * No line carries a whole equation: contexts are cut at relation signs, a line that holds a
 * relation with an operand on each side (whatever the spacing) is left out, and so is a note or
 * a confusable whose description holds more than `maxMathTokens` math tokens.
 */
export function styleSection(options: { style: StyleSheet; maxChars?: number; rules?: Partial<LearningRules> }): string {
  const r = rules(options.rules);
  const max = options.maxChars ?? STYLE_SECTION_LIMIT;
  const { style } = options;
  const q = (s: string) => JSON.stringify(s);
  const lines: string[] = [
    ...(style.notes ?? []).filter((n) => mathTokens(n) <= r.maxMathTokens).map((n) => `- ${n}`),
    ...style.confusables
      .filter((c) => c.marks.every((m) => short(m, r.maxSpan)) && mathTokens(c.how) <= r.maxMathTokens)
      .map((c) => `- ${c.marks.map(q).join(" / ")}: ${c.how}`),
    ...[...style.corrections]
      .filter((c) => sendable(c, r))
      .sort((a, b) => b.count - a.count)
      .map((c) => {
        const context = c.context ?? "";
        const safe = context.length <= c.was.length + 2 * r.context && !hasRelation(context, r.relations) ? context : "";
        const where = safe.length > c.was.length ? ` (in ${q(safe)})` : "";
        return `- a shape read as ${q(c.read)} was this person's ${q(c.was)}${where}${c.count > 1 ? `, ${c.count} times` : ""}`;
      }),
  ].filter((line) => !holdsEquation(line, r.relations));
  let body = "";
  for (const line of lines) {
    const next = body.length === 0 ? line : `${body}\n${line}`;
    if (next.length > max) break;
    body = next;
  }
  return body.length === 0 ? "" : [STYLE_HEADING, body, STYLE_CLOSING].join("\n");
}
