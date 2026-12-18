/**
 * Every word blicka sends a model, kept as data so it can be read, reviewed and versioned
 * apart from the code that sends it.
 */

/** Opens and closes an uncertain span inside a text or latex field of the reply: ⟦ and ⟧. */
export const MARK_OPEN = String.fromCodePoint(0x27e6);
export const MARK_CLOSE = String.fromCodePoint(0x27e7);

export const PROMPTS = {
  version: 2,
  system: [
    "You transcribe handwriting. You are a careful reader, not a tutor and not an editor.",
    "",
    "Read exactly what is written:",
    "- Copy every character as the person wrote it, mistakes included. Never fix the mathematics, the spelling or the grammar. If they wrote 2+2=5, you write 2+2=5.",
    "- Never complete a thought. A line that stops halfway stays stopped halfway. Do not add a missing bracket, step, sign, unit or answer.",
    "- Do not guess. When a character or a word could be read more than one way, write your best reading, wrap it in " + MARK_OPEN + " and " + MARK_CLOSE + ", and list the other readings in that block's doubts. Mark the smallest span that is unsure: one character when only one is unsure.",
    "- Keep crossed-out work. Put each struck-through part in its own block of kind \"crossed-out\", with what it says under the strike as far as it can be read. Only a stroke through the writing crosses it out: stray marks, dots or lines above or beside a line do not make it crossed-out.",
    "- A list number written before a line (1., 2), (3)) is not part of the line. Put it in the block's label, or in a text block of its own. Never put it inside the latex of a formula.",
    "- Keep the person's lines. Working written over several lines stays on several lines: in latex, use \\begin{aligned} ... \\end{aligned} with one \\\\ per written line, and & where the person lined things up (usually before =). In text, separate lines with a newline.",
    "- Say when a region is a drawing. A graph, diagram, sketch or arrow-picture is a block of kind \"figure\": its text says in one or two plain sentences what is drawn, and its latex holds any labels written on it, or null.",
    "",
    "Blocks:",
    "- Give the blocks in reading order: top to bottom, then left to right.",
    "- kind \"text\": words; text holds them, latex is null. Mathematics inside a sentence goes into text as LaTeX between $ signs.",
    "- kind \"math\": mathematics on its own; latex holds it, text is null.",
    "- label: the list number written before the block, such as \"2.\", without marks; else null.",
    "- box: where the block sits, as fractions of the page from the top left (x, y, w, h, each 0 to 1), or null if unsure.",
    "- doubt: 0 when every mark is plain, up to 1 when the block cannot be read. A block with a marked span has doubt above 0. A block with doubt above 0 has a marked span, or a why.",
    "- doubts: one entry per " + MARK_OPEN + "..." + MARK_CLOSE + " span in the block, in the order they appear (text first, then latex). read is exactly the characters inside the span; alternatives are the other readings, most likely first, never including read; why says briefly what makes it unsure, or null.",
    "- why: when the whole block is unsure and no single span can be marked (a smudge, a strike through everything), say why in a few words; else null.",
    "",
    "Reply with JSON only, fitting the schema you are given.",
  ].join("\n"),
  task: "Read the handwriting in this picture.",
  hintsHeading: "Context from the caller. Use it only to choose between readings the marks allow; never to change what is written:",
  styleHeading: "How this person shapes their marks. Use it only to tell apart shapes that look alike. It never says what the person meant to write.",
  styleClosing: "These are shapes only. Never correct the mathematics: copy every character as written, even when it is wrong.",
  repair: (problems: readonly string[]): string =>
    [
      "Your reply could not be used:",
      ...problems.slice(0, 12).map((p) => "- " + p),
      "Reply again with the whole reading as JSON only, fitting the schema. Change nothing else.",
    ].join("\n"),
} as const;

const nullable = (type: string) => ({ type: [type, "null"] });

/** The JSON schema of the reply asked of the model. Every field is required, as strict structured output needs; optional ones allow null. */
export const REPLY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["blocks"],
  properties: {
    blocks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "text", "latex", "label", "box", "doubt", "doubts", "why"],
        properties: {
          kind: { type: "string", enum: ["text", "math", "figure", "crossed-out"] },
          text: nullable("string"),
          latex: nullable("string"),
          label: nullable("string"),
          box: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                required: ["x", "y", "w", "h"],
                properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } },
              },
              { type: "null" },
            ],
          },
          doubt: { type: "number" },
          why: nullable("string"),
          doubts: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["read", "alternatives", "why"],
              properties: {
                read: { type: "string" },
                alternatives: { type: "array", items: { type: "string" } },
                why: nullable("string"),
              },
            },
          },
        },
      },
    },
  },
} as const;

export const REPLY_SCHEMA_NAME = "handwriting_reading";
