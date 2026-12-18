// Scripted model answers for the fixture book. Not part of the public surface.
import type { Source } from "karta";
import type { WindowAnswer } from "./answer.ts";
import type { Book } from "./types.ts";

export const fixtureText = await Bun.file(new URL("../fixtures/limits-and-derivatives.md", import.meta.url)).text();

export function calcSource(over: Partial<Source> = {}): Source {
  return { id: "calc", title: "Limits and Derivatives", authors: ["Test Fixture"], licence: "public-domain", redistributable: true, ...over };
}

export function calcBook(over: Partial<Source> = {}): Book {
  return { source: calcSource(over), text: fixtureText };
}

const none = { concepts: [], links: [], problems: [] };

/** One good answer for each of the six windows of the fixture. */
export const goodAnswers: WindowAnswer[] = [
  {
    ...none,
    concepts: [{ title: "Limit", kind: "definition", one_line: "The value f(x) nears as x nears a.", short: "Written lim_{x->a} f(x) = L; the value at a plays no part." }],
  },
  {
    concepts: [
      { title: "One-sided limit", kind: "definition", one_line: "A limit using values from one side of a only.", short: "Left uses x < a, right uses x > a." },
      { title: "Step function", kind: "example", one_line: "s(x) is 0 left of 0 and 1 from 0 on.", short: "Its one-sided limits at 0 differ." },
    ],
    links: [
      { from: "Limit", kind: "prereq", to: "One-sided limit", sentence: "One-sided limits restrict the limit to one side." },
      { from: "Step function", kind: "example-of", to: "One-sided limit", sentence: "The step function has different side limits at 0." },
    ],
    problems: [],
  },
  {
    concepts: [{ title: "Continuity", kind: "definition", one_line: "f is continuous at a when its limit there is f(a).", short: "No jump or hole at a." }],
    links: [{ from: "Limit", kind: "prereq", to: "Continuity", sentence: "Continuity is defined through the limit." }],
    problems: [
      { statement: "Find lim_{x->3} (x^2 - 9)/(x - 3).", concepts: ["Limit"], difficulty: 2, answer: "6", answer_where: "right after Exercise 1.1, page 2" },
    ],
  },
  {
    ...none,
    concepts: [{ title: "Difference quotient", kind: "definition", one_line: "(f(a + h) - f(a))/h, the slope of a secant.", short: "Average rate of change over a step h." }],
  },
  {
    concepts: [
      { title: "Derivative", kind: "definition", one_line: "f'(a), the limit of the difference quotient as h nears 0.", short: "Slope of the tangent line." },
      { title: "limit", kind: "definition", one_line: "The value f(x) nears.", short: "Used again here." },
    ],
    links: [
      { from: "Limit", kind: "prereq", to: "Derivative", sentence: "Limits must be known before derivatives." },
      { from: "Derivative", kind: "uses", to: "Difference quotient", sentence: "The derivative is a limit of difference quotients." },
    ],
    problems: [],
  },
  {
    concepts: [{ title: "Differentiable implies continuous", kind: "theorem", one_line: "A function with a derivative at a is continuous at a.", short: "|x| shows the reverse fails." }],
    links: [{ from: "Continuity", kind: "prereq", to: "Differentiable implies continuous", sentence: "The theorem concludes continuity." }],
    problems: [
      { statement: "Differentiate f(x) = 3x at a point a.", concepts: ["Derivative"], difficulty: 1, answer: null, answer_where: null },
      { statement: "Show that s is not differentiable at 0.", concepts: ["Derivative", "Step function"], difficulty: 2, answer: null, answer_where: null },
    ],
  },
];

export const answerStep = (a: WindowAnswer): { text: string; json: WindowAnswer } => ({ text: JSON.stringify(a), json: a });
