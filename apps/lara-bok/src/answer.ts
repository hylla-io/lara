import { CONCEPT_KINDS, type ConceptKind } from "karta";
import { checkJson, type JsonSchema } from "uttag";

export const LINK_KINDS = ["prereq", "uses", "example-of", "encompasses"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export interface ConceptAnswer {
  title: string;
  kind: ConceptKind;
  one_line: string;
  short: string;
}

/** A link names its ends by concept title. */
export interface LinkAnswer {
  from: string;
  kind: LinkKind;
  to: string;
  /** The sentence of the window that justifies the link (paraphrased when the source may not be shared). */
  sentence: string;
}

export interface ProblemAnswer {
  statement: string;
  /** Titles of the concepts the problem exercises. */
  concepts: string[];
  difficulty: number;
  /** The answer when the book gives one, else null. */
  answer: string | null;
  /** Where the book gives the answer (for example "right after the exercise" or "page 212"), else null. */
  answer_where: string | null;
}

/** What the model returns for one window. */
export interface WindowAnswer {
  concepts: ConceptAnswer[];
  links: LinkAnswer[];
  problems: ProblemAnswer[];
}

/** The longest concept title, in characters; karta also limits it to a few words. */
export const MAX_TITLE_CHARS = 80;

const str: JsonSchema = { type: "string" };
const strOrNull: JsonSchema = { type: ["string", "null"] };

export const WINDOW_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["concepts", "links", "problems"],
  properties: {
    concepts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "kind", "one_line", "short"],
        properties: { title: { type: "string", maxLength: MAX_TITLE_CHARS }, kind: { type: "string", enum: [...CONCEPT_KINDS] }, one_line: str, short: str },
      },
    },
    links: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from", "kind", "to", "sentence"],
        properties: { from: str, kind: { type: "string", enum: [...LINK_KINDS] }, to: str, sentence: str },
      },
    },
    problems: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["statement", "concepts", "difficulty", "answer", "answer_where"],
        properties: {
          statement: str,
          concepts: { type: "array", items: str },
          difficulty: { type: "integer", enum: [1, 2, 3, 4, 5] },
          answer: strOrNull,
          answer_where: strOrNull,
        },
      },
    },
  },
};

/** The answer, or a list of what is wrong with its shape. */
export function readWindowAnswer(json: unknown): { ok: true; value: WindowAnswer } | { ok: false; faults: string[] } {
  const faults = checkJson(WINDOW_SCHEMA, json);
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: json as WindowAnswer };
}

/** The response's checked json, or the text parsed as JSON; undefined when neither holds JSON. */
export function jsonOf(response: { text: string; json?: unknown }): unknown {
  if (response.json !== undefined) return response.json;
  try {
    return JSON.parse(response.text) as unknown;
  } catch {
    return undefined;
  }
}
