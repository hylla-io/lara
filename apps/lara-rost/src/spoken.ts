/**
 * What a voice is sent for a caption: the words a teacher says aloud. A caption may hold mathematics between dollar
 * signs ("the graph of $y = x^2$"); a voice gets "the graph of y equals x squared", never the dollar signs or LaTeX.
 * This is the one place that decides it: the plan's characters and price, the cache keys, a sample and a make all
 * use it, so the price shown is for the text actually sent. It is kvot's textToSpeech in the teacher style, reached
 * through paj's withSaidWords, the same function that gives paj's explainer scenes their spoken words, so the words a
 * page sends and the words decided here agree. Plain words are kept as they are; the spoken words of a caption give
 * themselves back.
 */
import { withSaidWords } from "@hylla-io/paj/math";

/** The words a voice is sent for one caption. */
export function spokenText(caption: string): string {
  const text = caption.trim();
  return withSaidWords({ sentences: [text] }).spoken?.[0] ?? text;
}
