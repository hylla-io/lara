/**
 * A book's exercise groups as a learner should read them. The book prints an instruction once
 * ("For the following exercises, find the slope.") and the exercises under it; the source does not
 * mark where the group ends, so the converter carries the instruction on until the next paragraph.
 * Two rules, both on the words alone, so they read the same on every conversion:
 *
 * - endGroups: an exercise that brings its own setup ends its group. Its setup is a sentence of its
 *   own (OWN_WORDS words or more outside its formulas) that shares no content word with the
 *   instruction, where the group so far was only formulas or figures, the instruction only says
 *   what to do, or the exercise gives a function of its own; never the group's first exercise. From it on, until the next instruction, no exercise carries the group's words. An
 *   instruction that sets something up the exercises share ("Let $L_n$ denote…") is never ended
 *   by a member written in sentences.
 * - continuesOf: an exercise that leans on the one before it ("What is the average velocity of the
 *   bullet…?" after the exercise that gives the bullet's velocity) continues it: it defines nothing of
 *   its own, shares two content words or more with it, and the one before gives a setup.
 */
import { type SourceItem, withoutFigureRefs } from "./cnxml.ts";

/** Words of a sentence of its own: an exercise with this many words outside its formulas brings its own setup. */
export const OWN_WORDS = 6;

/** The words of a text outside its formulas and figure placeholders, lower case, three letters or more. */
export function wordsOf(text: string): string[] {
  return withoutFigureRefs(text)
    .replace(/\$\$[\s\S]*?\$\$/gu, " ")
    .replace(/\$(?:\\\$|[^$])*\$/gu, " ")
    .replace(/\[(?:image|figure|table)[^\]]*\]/giu, " ")
    .replace(/\[T\]/gu, " ")
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((w) => w.length >= 3);
}

/** Words that say nothing of what an exercise is about. */
const PLAIN = new Set([
  "the", "and", "for", "from", "with", "that", "this", "these", "those", "what", "which", "when", "where", "how", "are", "was", "were", "has", "have", "had",
  "its", "into", "each", "following", "exercises", "exercise", "problems", "problem", "use", "using", "find", "given", "give", "show", "answer", "your", "you",
  "then", "than", "there", "their", "them", "they", "will", "can", "may", "not", "all", "any", "one", "two", "three", "both", "same", "also", "such",
  "function", "functions", "value", "values", "equation", "equations", "graph", "graphs", "number", "numbers", "round", "nearest", "decimal", "places", "exact",
  "determine", "evaluate", "compute", "calculate", "write", "explain", "state", "whether", "true", "false", "approximate", "approximately", "estimate", "consider",
]);
/** The content words of a text: its words without the plain ones, a plural made singular, each once. */
export function contentOf(text: string): Set<string> {
  return new Set(wordsOf(text).filter((w) => w.length >= 4 && !PLAIN.has(w)).map((w) => (w.length > 4 && w.endsWith("s") && !/(?:ss|us|is)$/u.test(w) ? w.slice(0, -1) : w)));
}

/**
 * A sentence of its own: it starts as a sentence does (a capital letter, or the book's [T] mark) and has OWN_WORDS
 * words or more outside its formulas. "$dV$ if a cylinder grows…" finishes the instruction's sentence: not its own.
 */
export const ownSentence = (it: SourceItem): boolean => /^\s*(?:\[T\]\s*)?[A-Z]/u.test(it.statement) && wordsOf(it.statement).length >= OWN_WORDS;

/** Words that set something up: a quantity given, modelled or defined, or a supposition. */
const SETUP = /\b(?:given by|modell?ed by|approximated by|defined by|described by|represented by|is given|are given|suppose|let|consider|assume)\b|\$[^$]*[A-Za-z]\s*\([a-z]\)\s*=/iu;
/** Whether a statement defines something of its own: a function or quantity, or a supposition. */
export const definesOwn = (text: string): boolean => SETUP.test(text);

/**
 * An instruction that only says what to do ("For the following exercises, find the slope."), not a setup the
 * exercises under it share ("The following questions consider the Gompertz equation…", "Let $L_n$ denote…").
 */
const TASK = /^\s*(?:(?:For|In)\s+(?:the\s+following|exercises|each)|(?:Use|Find|Evaluate|Compute|Solve|Graph|Sketch|Determine|Simplify|Write|Draw|Calculate|Approximate|Estimate|Identify|State|Show|Prove|Verify|Differentiate|Integrate|Express|Rewrite|Convert|Plot|Match|Answer)\b)/u;

/** A statement that gives a function or quantity of its own ("The velocity of a bullet can be approximated by $v(t)=…$"). */
const OWN_FUNCTION = /\b(?:given by|modell?ed by|approximated by|defined by|described by|represented by)\b|\$[^$]*[A-Za-z]\s*\([a-z]\)\s*=/iu;

const groupKey = (it: SourceItem): string => it.module + "|" + it.part + "|" + (it.instruction ?? "");

/**
 * The items with each group ended where an exercise brings its own setup: that exercise and those
 * after it under the same instruction lose it. Items of other kinds, and the order, are untouched;
 * run again on its own output it changes nothing.
 */
export function endGroups(items: readonly SourceItem[]): SourceItem[] {
  const out: SourceItem[] = [];
  let key = "";
  let bare = 0;
  let members = 0;
  let ended = false;
  let words = new Set<string>();
  for (const it of items) {
    if (it.kind !== "exercise" || it.instruction === undefined || it.instruction.trim() === "") {
      if (it.kind === "exercise") key = "";
      out.push(it);
      continue;
    }
    const k = groupKey(it);
    if (k !== key) {
      key = k;
      bare = 0;
      members = 0;
      ended = false;
      words = contentOf(it.instruction);
    }
    // The first exercise under an instruction is always its own: the book printed the instruction for it.
    if (!ended && members > 0 && ownSentence(it) && (bare > 0 || TASK.test(it.instruction) || OWN_FUNCTION.test(it.statement)) && ![...contentOf(it.statement)].some((w) => words.has(w))) ended = true;
    if (!ended && !ownSentence(it)) bare++;
    members++;
    if (ended) {
      const { instruction: _gone, ...rest } = it;
      out.push(rest);
    } else out.push(it);
  }
  return out;
}

/** An exercise that names the one before it as its ground. */
const NAMES_PREVIOUS = /\b(?:preceding|previous|prior|last) (?:exercise|problem)s?\b|\bexercise above\b|\bsame (?:function|region|curve|data|object|situation|table)\b/iu;
/** An exercise that asks about something without giving it: a question or a bare command. */
const ASKS = /^\s*(?:What|Find|How|Which|When|Where|Why|Is|Are|Does|Do|Compute|Estimate|Determine|Calculate|Evaluate|Show|Explain|Graph|Sketch|Use)\b/u;
/** Most words a question that leans on the exercise before it has; a longer one gives its own ground. */
const MAX_LEANING_WORDS = 25;

/**
 * For each exercise that continues the one before it, that one. Only exercises of one module and
 * part follow each other. It continues when it says so (the preceding exercise, the same
 * function), or when it asks about something the one before set up and gives nothing of its own:
 * a short question or command with no definition and no equation, sharing two content words or
 * more with the one before, which sets something up.
 */
export function continuesOf(items: readonly SourceItem[]): Map<SourceItem, SourceItem> {
  const out = new Map<SourceItem, SourceItem>();
  let prev: SourceItem | undefined;
  for (const it of items) {
    if (it.kind !== "exercise") continue;
    if (prev !== undefined && prev.module === it.module && prev.part === it.part) {
      const stmt = it.statement.replace(/^\s*\[T\]\s*/u, "");
      if (NAMES_PREVIOUS.test(stmt)) out.set(it, prev);
      else if (ASKS.test(stmt) && !definesOwn(stmt) && !/\$[^$]*=/u.test(stmt) && wordsOf(stmt).length <= MAX_LEANING_WORDS && definesOwn(prev.statement) && ownSentence(prev)) {
        const mine = contentOf(stmt);
        const theirs = contentOf(prev.statement);
        if ([...mine].filter((w) => theirs.has(w)).length >= 2) out.set(it, prev);
      }
    }
    prev = it;
  }
  return out;
}
