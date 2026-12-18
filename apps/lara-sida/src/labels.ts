/**
 * Accessible names for the reading panel, as plain words: a quoted reading is set in typographic
 * quotes (never JSON's escaped ones), and a piece of LaTeX is given in its spoken form.
 */
import type { Field } from "./doubts.ts";
import { latexSpeech } from "./latex-speech.ts";

/** A piece of a field as a screen reader should say it. */
export function spokenPiece(text: string, field: Field): string {
  const said = field === "latex" ? latexSpeech(text) : text.replace(/\s+/g, " ").trim();
  return said === "" ? "nothing" : "“" + said + "”";
}

export function doubtLabel(options: { readonly text: string; readonly field: Field; readonly others: number; readonly why?: string | undefined }): string {
  const { others } = options;
  const why = options.why?.trim();
  return "Unsure: " + spokenPiece(options.text, options.field) + ", " + others + (others === 1 ? " other reading" : " other readings") + (why ? ". " + why : "");
}

export function othersLabel(text: string, field: Field): string {
  return "Other readings of " + spokenPiece(text, field);
}

/** The name of the "in my hand" picture of a block. */
export function handLabel(block: { readonly text?: string; readonly latex?: string }): string {
  if (block.text !== undefined) return "In my hand: " + block.text;
  return "In my hand: " + (block.latex === undefined ? "" : latexSpeech(block.latex));
}
