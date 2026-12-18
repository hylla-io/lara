/** The reading of a page: versioned plain data. */
import type { Usage } from "./model.ts";

export const READING_VERSION = 1;

export const BLOCK_KINDS = ["text", "math", "figure", "crossed-out"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** A region of the page; every number is a fraction of the page, 0..1, from the top left. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One place the reader is not sure of. */
export interface DoubtMark {
  /** Which field `at` points into. */
  readonly in: "text" | "latex";
  /** Start and end, as UTF-16 offsets, end exclusive. */
  readonly at: readonly [number, number];
  /** What was read there: the field's own characters at `at`. */
  readonly read: string;
  /** Other readings of the same marks, most likely first. */
  readonly alternatives: readonly string[];
  readonly why?: string;
}

export interface Block {
  readonly kind: BlockKind;
  /** Words as written; for a figure, a short description of the drawing. Lines split by "\n". */
  readonly text?: string;
  /** LaTeX as written; multi-line working keeps its lines, in an aligned environment. */
  readonly latex?: string;
  /** The list number written before the block ("2."), kept out of text and latex. */
  readonly label?: string;
  readonly box?: Box;
  /** 0 sure .. 1 unreadable. Above 0 only with a mark in `doubts` or a `why`. */
  readonly doubt: number;
  readonly doubts: readonly DoubtMark[];
  /** Why the block as a whole is unsure, when no single span says it. */
  readonly why?: string;
  /** What blicka's own checks changed in this block, for example a doubt it lowered. */
  readonly notes?: readonly string[];
}

export interface Reading {
  readonly version: typeof READING_VERSION;
  readonly blocks: readonly Block[];
  readonly usage: Usage;
  readonly model: string;
}

/** The block's content as one string: its LaTeX when it has some, else its text. */
export function blockContent(block: Pick<Block, "text" | "latex">): string {
  return block.latex ?? block.text ?? "";
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
