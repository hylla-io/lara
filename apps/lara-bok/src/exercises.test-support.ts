// The sequences fixture, its graph from the read pass, and scripted exercise answers. Not part of the public surface.
import type { Graph, Source } from "karta";
import { fakeModel } from "uttag";
import type { WindowAnswer } from "./answer.ts";
import { runBook } from "./job.ts";
import type { ExercisesAnswer } from "./problems.ts";
import { answerStep } from "./sample.test-support.ts";
import { memoryStore } from "./state.ts";
import type { Book } from "./types.ts";

export const seqText = await Bun.file(new URL("../fixtures/sequences.md", import.meta.url)).text();

export function seqSource(over: Partial<Source> = {}): Source {
  return { id: "seq", title: "Sequences and Series", authors: ["Test Fixture"], licence: "public-domain", redistributable: true, ...over };
}

export function seqBook(over: Partial<Source> = {}): Book {
  return { source: seqSource(over), text: seqText };
}

const none = { concepts: [], links: [], problems: [] };

/** The read pass's answers for the five windows: 1.1, 1.2, Exercises 1, 2.1, Exercises 2. */
export const seqAnswers: WindowAnswer[] = [
  {
    ...none,
    concepts: [
      { title: "Sequence", kind: "definition", one_line: "A list of numbers made by a rule.", short: "Written a_n for the n-th term." },
      { title: "Index", kind: "notation", one_line: "The n in a_n.", short: "Counts the terms." },
    ],
  },
  {
    concepts: [{ title: "Convergence", kind: "definition", one_line: "Terms stay near L from some index on.", short: "1/n tends to 0." }],
    links: [{ from: "Sequence", kind: "prereq", to: "Convergence", sentence: "Convergence is said of a sequence." }],
    problems: [],
  },
  none,
  {
    concepts: [
      { title: "Partial sum", kind: "definition", one_line: "s_n, the sum of the first n terms.", short: "Adds a_1 to a_n." },
      { title: "Series", kind: "definition", one_line: "The terms of a sequence added up.", short: "Converges when its partial sums do." },
    ],
    links: [
      { from: "Sequence", kind: "prereq", to: "Partial sum", sentence: "A partial sum adds terms of a sequence." },
      { from: "Partial sum", kind: "prereq", to: "Series", sentence: "A series is judged by its partial sums." },
      { from: "Convergence", kind: "prereq", to: "Series", sentence: "A series converges when its partial sums converge." },
    ],
    problems: [],
  },
  none,
];

export async function seqGraph(over: Partial<Source> = {}): Promise<Graph> {
  const state = await runBook({ book: seqBook(over), model: fakeModel(seqAnswers.map(answerStep)), stateDir: "read", store: memoryStore() });
  return state.graph;
}

/** Good answers for the two exercise windows. */
export const exerciseAnswers: ExercisesAnswer[] = [
  {
    exercises: [
      { number: "1", statement: "List the first three terms of a_n = n^2.", concepts: ["Sequence"], difficulty: 1, answer: "1, 4 and 9" },
      { number: "2", statement: "Decide whether (-1)^n converges, with a reason.", concepts: ["convergence", "Sequence"], difficulty: 2, answer: null },
    ],
  },
  {
    exercises: [
      { number: "1", statement: "Compute s_3 when a_n = n.", concepts: ["Partial sum"], difficulty: 1, answer: null },
      { number: "2", statement: "Prove that the all-ones series diverges.", concepts: ["Series", "Convergence"], difficulty: 3, answer: null },
    ],
  },
];

export const exStep = (a: ExercisesAnswer): { text: string; json: ExercisesAnswer } => ({ text: JSON.stringify(a), json: a });
