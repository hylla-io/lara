import type { Problem } from "karta";
import { type BlockKind, blockText, REPLY_SCHEMA, type TutorBlock } from "./blocks.ts";
import type { JsonSchema } from "uttag/core";

/**
 * The hint ladder as data. While he works a problem, each turn may climb at most one level
 * above the highest hint already given for it, and a full answer comes only when he asks for it
 * plainly. The system prompt says the same; enforce() holds it in code.
 */
export const HINT_RULES = {
  levels: [
    { level: 1, name: "nudge", says: "Name the idea or the concept that unlocks the problem. No steps." },
    { level: 2, name: "next step", says: "Say the next step to take, not its result." },
    { level: 3, name: "worked step", says: "Work the next step, or a like example, and stop before the final answer." },
  ],
  climbPerTurn: 1,
  answerOnlyWhenAskedPlainly: true,
} as const;

export type HintLevel = 0 | 1 | 2 | 3;

/** What this turn may hold. */
export interface TurnRules {
  /** The problem he is working, or null for a free question (no limits then). */
  problemId: string | null;
  /** Highest hint level allowed this turn. */
  maxHint: HintLevel;
  answerAllowed: boolean;
}

const ASKS = [
  /\b(give|tell|show)\s+me\s+(the\s+)?(full\s+|whole\s+|final\s+|complete\s+)?(answer|solution)\b/i,
  /\bwhat\s+is\s+the\s+(final\s+)?answer\b/i,
  /\bjust\s+(give|tell|show)\s+me\b/i,
  /\b(full|complete|whole|worked)\s+solution\b/i,
  /\bsolve\s+it\s+for\s+me\b/i,
  /\bi\s+give\s+up\b/i,
];
const NOT = /\b(don'?t|do\s+not|never|no|without)\b[^.?!]{0,30}\b(answer|solution|tell|give|show)\b/i;

/** True when the question asks plainly for the answer, and does not say the opposite. */
export function asksForAnswer(question: string): boolean {
  if (NOT.test(question)) return false;
  return ASKS.some((r) => r.test(question));
}

const DEFINES = /\b(?:defin(?:e|ed|es|ition)|is\s+called|are\s+called|we\s+say|means\s+that|denotes?)\b|:=|≔|\\coloneqq/iu;
const ASKS_TO_WORK = /\b(?:prove|show\s+that|find|solve|compute|calculate|evaluate|determine|simplify|factor(?:ise|ize)?|differentiate|integrate|how\s+many|what\s+is\s+the\s+value)\b/iu;
// An equation with an unknown in it: a letter beside a "=" that is not a definition ("2^x = 8", "x^2 - 5x + 6 = 0").
const EQUATION = /(?:^|[^A-Za-z\\])[a-z](?:[^A-Za-z]|$)[^=\n]{0,80}(?<![<>!:≤≥])=(?!=)|(?<![<>!:≤≥])=(?!=)[^=\n]{0,80}(?:^|[^A-Za-z\\])[a-z](?:[^A-Za-z]|$)/u;

/**
 * True when a note holds a problem to work, not an idea to read: it asks to prove, show, find, solve or
 * work something out, or holds an equation with an unknown, and it is not a definition. Such a note is
 * tutored like a course problem (hints first, the answer when he asks plainly); any other note is a free question.
 */
export function problemLike(text: string): boolean {
  const t = text.trim();
  if (t === "" || DEFINES.test(t)) return false;
  if (ASKS_TO_WORK.test(t)) return true;
  // An equation alone is one to solve; one inside a sentence ("f(x) = x^2 is an even function") states something.
  const words = t.replace(/\$[^$]*\$/gu, " ").match(/[A-Za-z]{2,}/gu) ?? [];
  return EQUATION.test(t.replace(/\$/gu, " ")) && words.length <= 2;
}

/** The rules for one turn, from the problem he works, the highest hint given so far, and his words. */
export function turnRules(input: { problemId: string | null; given: number; question: string }): TurnRules {
  if (input.problemId === null) return { problemId: null, maxHint: 3, answerAllowed: true };
  const answerAllowed = asksForAnswer(input.question);
  const maxHint = Math.min(3, Math.max(0, input.given) + HINT_RULES.climbPerTurn) as HintLevel;
  return { problemId: input.problemId, maxHint: answerAllowed ? 3 : maxHint, answerAllowed };
}

/** The final-answer strings that must not appear before he asks: an expression, or a number of three or more characters. */
export function answerValues(problem: Problem | undefined): string[] {
  if (problem === undefined) return [];
  const a = problem.answer;
  if (a.kind === "expr") return squash(a.value).length >= 3 ? [a.value] : [];
  if (a.kind === "number") return String(a.value).length >= 3 ? [String(a.value)] : [];
  return [];
}

const squash = (s: string): string => s.replace(/\s+/g, "");

/**
 * While he works a problem and has not asked plainly for the solution, a reply is held to this
 * shape by structure, whatever the problem's answer kind: only these block kinds, each under its
 * cap, at most LOCKED_CAPS.blocks blocks and one hint. There is no answer block, and text and math
 * are short, so a worked solution has no room. A check block's own answer is never kept.
 */
export const LOCKED_KINDS: readonly BlockKind[] = ["hint", "concept", "section", "check", "text", "math", "next", "unsure", "remember"];

/** Character caps while locked. A hint's cap is by the level the session stamps on it. */
export const LOCKED_CAPS = {
  hint: { 1: 200, 2: 320, 3: 500 } as Readonly<Record<1 | 2 | 3, number>>,
  /** A question back, or a short line. */
  text: 160,
  math: 80,
  /** The words of a concept, section or next pointer. */
  pointer: 160,
  check: 200,
  unsure: 160,
  remember: 200,
  blocks: 5,
  hints: 1,
} as const;

/** True when the turn is on a problem and he has not asked plainly for the solution. */
export function locked(rules: TurnRules): boolean {
  return rules.problemId !== null && !rules.answerAllowed;
}

/** The reply schema of a locked turn: REPLY_SCHEMA narrowed to the allowed kinds, the allowed level, no check answer, and the caps. */
export function lockedReplySchema(maxHint: HintLevel): JsonSchema {
  const blocks = (REPLY_SCHEMA.properties as Record<string, JsonSchema>)["blocks"]!;
  const item = blocks.items as JsonSchema;
  const props = item.properties as Record<string, JsonSchema>;
  const level = Math.max(1, maxHint) as 1 | 2 | 3;
  return {
    ...REPLY_SCHEMA,
    properties: {
      blocks: {
        ...blocks, maxItems: LOCKED_CAPS.blocks,
        items: {
          ...item,
          properties: {
            ...props,
            kind: { type: "string", enum: [...LOCKED_KINDS] },
            text: { type: ["string", "null"], maxLength: LOCKED_CAPS.hint[level] },
            latex: { type: ["string", "null"], maxLength: LOCKED_CAPS.math },
            level: { type: ["integer", "null"], enum: [level, null] },
            question: { type: ["string", "null"], maxLength: LOCKED_CAPS.check },
            answer: { type: "null" },
          },
        },
      },
    },
  };
}

function capOf(b: TutorBlock, level: 1 | 2 | 3): { length: number; cap: number } | null {
  switch (b.kind) {
    case "hint": return { length: b.text.length, cap: LOCKED_CAPS.hint[level] };
    case "text": return { length: b.text.length, cap: LOCKED_CAPS.text };
    case "math": return { length: b.latex.length, cap: LOCKED_CAPS.math };
    case "concept": case "section": return { length: b.text?.length ?? 0, cap: LOCKED_CAPS.pointer };
    case "next": return { length: b.text.length, cap: LOCKED_CAPS.pointer };
    case "check": return { length: b.question.length, cap: LOCKED_CAPS.check };
    case "unsure": return { length: b.text.length, cap: LOCKED_CAPS.unsure };
    case "remember": return { length: b.text.length, cap: LOCKED_CAPS.remember };
    default: return null;
  }
}

/** What breaks the rules in these blocks, one line each; empty when they keep them. */
export function ruleProblems(blocks: readonly TutorBlock[], rules: TurnRules, values: readonly string[] = []): string[] {
  if (!locked(rules)) return [];
  const level = Math.max(1, rules.maxHint) as 1 | 2 | 3;
  const out: string[] = [];
  let hints = 0;
  blocks.forEach((b, i) => {
    if (b.kind === "answer") out.push(`$.blocks[${i}]: he did not ask for the answer; give a hint instead`);
    else if (!LOCKED_KINDS.includes(b.kind)) out.push(`$.blocks[${i}]: a ${b.kind} block is not allowed while he works a problem`);
    if (b.kind === "hint" && b.level > rules.maxHint) out.push(`$.blocks[${i}]: hint level ${b.level} is above the ${rules.maxHint} allowed this turn`);
    else if (b.kind === "hint" && ++hints > LOCKED_CAPS.hints) out.push(`$.blocks[${i}]: give one hint a turn`);
    const c = capOf(b, level);
    if (c !== null && c.length > c.cap) out.push(`$.blocks[${i}]: a ${b.kind} block may hold at most ${c.cap} characters now`);
    if (b.kind !== "answer" && leaks(b, values)) out.push(`$.blocks[${i}]: it gives away the final answer`);
  });
  if (blocks.length > LOCKED_CAPS.blocks) out.push(`$.blocks: at most ${LOCKED_CAPS.blocks} blocks while he works a problem`);
  return out;
}

function leaks(b: TutorBlock, values: readonly string[]): boolean {
  const t = squash(blockText(b));
  return values.some((v) => squash(v) !== "" && t.includes(squash(v)));
}

/**
 * Holds the rules on blocks a model still broke them in. While locked: only LOCKED_KINDS under
 * their caps, the first hint only, a hint labelled above the allowed level dropped, blocks that
 * give the answer away dropped, a check block's answer removed, at most LOCKED_CAPS.blocks
 * blocks; and the hint kept is stamped with the allowed level, whatever the model called it. A
 * line says how to get more when anything was dropped.
 */
export function enforce(blocks: readonly TutorBlock[], rules: TurnRules, values: readonly string[] = []): TutorBlock[] {
  if (!locked(rules)) return [...blocks];
  const level = Math.max(1, rules.maxHint) as 1 | 2 | 3;
  let hints = 0;
  const kept: TutorBlock[] = [];
  let dropped = false;
  for (const b of blocks) {
    const c = capOf(b, level);
    const bad =
      !LOCKED_KINDS.includes(b.kind) || (b.kind === "hint" && (b.level > rules.maxHint || hints >= LOCKED_CAPS.hints)) ||
      (c !== null && c.length > c.cap) || leaks(b, values) || kept.length >= LOCKED_CAPS.blocks;
    if (bad) {
      dropped = true;
      continue;
    }
    if (b.kind === "hint") {
      hints++;
      kept.push(b.level === level ? b : { ...b, level });
    } else if (b.kind === "check" && b.answer !== undefined) {
      kept.push({ kind: "check", question: b.question });
    } else kept.push(b);
  }
  if (!dropped) return kept;
  return [...kept, { kind: "text", text: NEXT_HINT_LINE }];
}

/** The line shown when blocks were held back. */
export const NEXT_HINT_LINE = "Ask for the next hint, or ask plainly for the answer if you want it.";

/** Shown in place of a reply that had the shape of a worked solution. */
export const SPOILER_HELD = "That reply would have worked the problem out for you, so I held it back.";

const CONCLUSION =
  /\b(?:therefore|hence|qed|thus\s+(?:the\s+)?(?:answer|result|solution)|so\s+the\s+(?:answer|result)|the\s+(?:final\s+)?(?:answer|result|solution)\s+is|final\s+answer|as\s+required|this\s+(?:completes|proves)|which\s+(?:completes|proves))\b|\\therefore|\\boxed|\\blacksquare|\\qed|\u{220e}/iu;
const RELATION = /\\(?:equiv|iff|implies|Rightarrow|Longrightarrow)(?![a-z])|\u{21d2}|\u{27f9}|(?<![<>!=:\\])=(?!=)/gu;

/**
 * A rule-based look for the shape of a worked solution, whatever the problem's answer kind:
 * three or more equalities or implications chained across the reply, or a concluding form
 * (therefore, hence, QED, "thus the answer", "the answer is", a boxed result). Returns why, or
 * null when the reply does not look like one.
 */
export function solutionShape(blocks: readonly TutorBlock[]): string | null {
  const all = blocks.map((b) => blockText(b)).join("\n");
  const relations = all.match(RELATION)?.length ?? 0;
  if (relations >= 3) return `${relations} equalities or implications in a row`;
  const end = CONCLUSION.exec(all);
  if (end !== null) return `it states a conclusion ("${end[0].slice(0, 30)}")`;
  return null;
}

/** The highest hint level in these blocks, 0 when none. */
export function hintLevelOf(blocks: readonly TutorBlock[]): HintLevel {
  return blocks.reduce<HintLevel>((m, b) => (b.kind === "hint" && b.level > m ? b.level : m), 0);
}
