import { checkJson, type JsonSchema } from "uttag/core";

/** What a remembered note is about. */
export const NOTE_KINDS = ["misconception", "worked", "preference"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/**
 * One piece of a tutor answer. Every kind is plain data a page renders on its own:
 * text; math as LaTeX (checked with kvot); a pointer to a concept or a book section; a hint of
 * level 1 to 3; a full answer (only when he asked plainly); a suggested next step; a small
 * check question; a sign that the tutor is unsure; a note the tutor asks to remember.
 */
export type TutorBlock =
  | { kind: "text"; text: string; /** Set when this was a math block whose LaTeX did not parse. */ unparsedMath?: true }
  | { kind: "math"; latex: string; display?: boolean }
  | { kind: "concept"; conceptId: string; text?: string }
  | { kind: "section"; source: string; chapter?: string; section?: string; text?: string }
  | { kind: "hint"; level: 1 | 2 | 3; text: string }
  | { kind: "answer"; text: string }
  | { kind: "next"; text: string; conceptId?: string }
  | { kind: "check"; question: string; answer?: string }
  | { kind: "unsure"; text: string }
  | { kind: "remember"; note: NoteKind; text: string; conceptId?: string; /** Set once the note is saved. */ noteId?: string };

export const BLOCK_KINDS = ["text", "math", "concept", "section", "hint", "answer", "next", "check", "unsure", "remember"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

const MAX_TEXT = 4000;
const nullable = (type: "string" | "boolean" | "integer"): JsonSchema => ({ type: [type, "null"] });
const FIELDS = ["text", "latex", "display", "conceptId", "source", "chapter", "section", "level", "question", "answer", "note"] as const;

/**
 * The reply schema the model fills. Every field is present and null when unused, because the
 * strict structured-output modes of OpenAI-style endpoints need every property required.
 */
export const REPLY_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["blocks"],
  properties: {
    blocks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", ...FIELDS],
        properties: {
          kind: { type: "string", enum: [...BLOCK_KINDS] },
          text: nullable("string"),
          latex: nullable("string"),
          display: nullable("boolean"),
          conceptId: nullable("string"),
          source: nullable("string"),
          chapter: nullable("string"),
          section: nullable("string"),
          level: nullable("integer"),
          question: nullable("string"),
          answer: nullable("string"),
          note: { type: ["string", "null"], enum: [...NOTE_KINDS, null] },
        },
      },
    },
  },
};

export interface ParsedReply {
  blocks: TutorBlock[];
  /** One line per fault; empty when the reply fits. */
  problems: string[];
}

/**
 * Reads a model reply into blocks. A field left out counts as null, so a looser model that
 * drops nulls is still read. Blocks with a fault are left out and named in problems.
 */
export function parseReply(value: unknown): ParsedReply {
  const problems: string[] = [];
  if (typeof value !== "object" || value === null || !Array.isArray((value as { blocks?: unknown }).blocks)) {
    return { blocks: [], problems: ["$: expected an object with a blocks array"] };
  }
  const blocks: TutorBlock[] = [];
  (value as { blocks: unknown[] }).blocks.forEach((raw, i) => {
    const filled = typeof raw === "object" && raw !== null ? { ...Object.fromEntries(FIELDS.map((f) => [f, null])), ...raw } : raw;
    const shape = checkJson((REPLY_SCHEMA.properties as Record<string, JsonSchema>)["blocks"]!.items as JsonSchema, filled, `$.blocks[${i}]`);
    if (shape.length > 0) {
      problems.push(...shape);
      return;
    }
    const r = toBlock(filled as Record<string, unknown>);
    if (typeof r === "string") problems.push(`$.blocks[${i}]: ${r}`);
    else blocks.push(r);
  });
  if (problems.length === 0 && blocks.length === 0) problems.push("$.blocks: the reply holds no block");
  return { blocks, problems };
}

function toBlock(b: Record<string, unknown>): TutorBlock | string {
  const str = (k: string): string | undefined => (typeof b[k] === "string" && (b[k] as string).trim() !== "" ? (b[k] as string) : undefined);
  const need = (k: string): string => {
    const v = str(k);
    if (v === undefined) throw new Fault(`a ${String(b["kind"])} block needs ${k}`);
    if (v.length > MAX_TEXT) throw new Fault(`${k} is longer than ${MAX_TEXT} characters`);
    return v;
  };
  const opt = <K extends string>(k: K): Partial<Record<K, string>> => {
    const v = str(k);
    return v === undefined ? {} : ({ [k]: v } as Record<K, string>);
  };
  try {
    switch (b["kind"] as BlockKind) {
      case "text": return { kind: "text", text: need("text") };
      case "math": return { kind: "math", latex: need("latex"), ...(typeof b["display"] === "boolean" ? { display: b["display"] } : {}) };
      case "concept": return { kind: "concept", conceptId: need("conceptId"), ...opt("text") };
      case "section": return { kind: "section", source: need("source"), ...opt("chapter"), ...opt("section"), ...opt("text") };
      case "hint": {
        const level = b["level"];
        if (level !== 1 && level !== 2 && level !== 3) return "a hint block needs level 1, 2 or 3";
        return { kind: "hint", level, text: need("text") };
      }
      case "answer": return { kind: "answer", text: need("text") };
      case "next": return { kind: "next", text: need("text"), ...opt("conceptId") };
      case "check": return { kind: "check", question: need("question"), ...opt("answer") };
      case "unsure": return { kind: "unsure", text: need("text") };
      case "remember": {
        const note = b["note"];
        if (!NOTE_KINDS.includes(note as NoteKind)) return "a remember block needs note: misconception, worked or preference";
        return { kind: "remember", note: note as NoteKind, text: need("text"), ...opt("conceptId") };
      }
    }
  } catch (e) {
    if (e instanceof Fault) return e.message;
    throw e;
  }
  return "unknown block kind";
}

class Fault extends Error {}

/** The plain words of a block, for a short transcript line or a leak check. */
export function blockText(b: TutorBlock): string {
  switch (b.kind) {
    case "math": return b.latex;
    case "concept": return [b.conceptId, b.text].filter(Boolean).join(" ");
    case "section": return [b.source, b.chapter, b.section, b.text].filter(Boolean).join(" ");
    case "check": return [b.question, b.answer].filter(Boolean).join(" ");
    default: return b.text;
  }
}
