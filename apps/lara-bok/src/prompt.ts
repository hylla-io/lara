import { DEFAULT_LIMITS, type Limits, type Source, sourceMayShare } from "karta";
import type { Window } from "./types.ts";

/** The instructions for every window of one book. */
export function systemPrompt(source: Source, maxQuotedWords: number, limits: Limits = DEFAULT_LIMITS): string {
  const share = sourceMayShare(source);
  return [
    "You read one window of a book at a time and return its concepts, the links between them, and its problems, as JSON.",
    "Use only what this window says. Do not add a concept, a link, a problem or an answer that the window does not state; when unsure, leave it out.",
    "Keep the book's own notation and names exactly (its symbols, its variable letters, its terms).",
    `A concept: title of at most ${limits.titleWords} words; kind one of definition, theorem, technique, example, notation; one_line of at most ${limits.oneLineChars} characters; short of at most ${limits.shortWords} words.`,
    "A concept met again under the same title is the same concept: reuse its title exactly. Concepts already seen are listed; link to them by their exact title.",
    "A link reads as a sentence from \"from\" to \"to\": prereq (from must be learned before to), uses (from uses to), example-of (from is an example of to), encompasses (from, the larger idea, includes to). Give the sentence of the window that justifies it.",
    "A problem: its statement, the titles of the concepts it exercises, difficulty 1 (easy) to 5 (hard), and the answer with where the book gives it, or null for both when the window gives none.",
    share
      ? "This book may be shared: you may keep its wording."
      : `This book may not be shared. Write every statement, explanation and sentence as a short paraphrase in your own words; the span points to the original. Never copy more than ${maxQuotedWords} words in a row from the book.`,
  ].join("\n");
}

/** The message for one window: where it is, the concepts so far, and its text. */
export function windowMessage(source: Source, window: Window, summary: string): string {
  const where = [window.span.chapter, window.span.section].filter((x) => x !== undefined).join(" / ");
  const pages = window.span.pages ? `, pages ${window.span.pages.from}-${window.span.pages.to}` : "";
  return [
    `Book: ${source.title}. Window ${window.index + 1}${where === "" ? "" : ` (${where}${pages})`}.`,
    summary === "" ? "Concepts seen so far: none." : `Concepts seen so far:\n${summary}`,
    "Window text:",
    "<<<",
    window.text,
    ">>>",
  ].join("\n");
}

/** The message that asks again after a refused answer. */
export function retryMessage(faults: readonly string[]): string {
  return [
    "That answer was refused. What is wrong:",
    ...faults.map((f) => `- ${f}`),
    "Answer again for the same window, as the whole JSON answer, with these fixed.",
  ].join("\n");
}
