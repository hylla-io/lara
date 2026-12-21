// The data model of karta. Everything here is plain JSON-safe data.

export const FORMAT = "karta" as const;
export const FORMAT_VERSION = 1 as const;

/** apache-2.0: text written for this repository under its own licence, such as the course's topic list. */
export const LICENCES = ["owned-private", "public-domain", "cc-by", "cc-by-sa", "cc-by-nc", "cc-by-nc-sa", "apache-2.0", "unknown"] as const;
export type Licence = (typeof LICENCES)[number];

/** A book or document. `redistributable` says whether text taken from it may be shared. */
export interface Source {
  id: string;
  title: string;
  authors: string[];
  licence: Licence;
  redistributable: boolean;
  /**
   * The credit a licence asks for, carried to every page that shows text from the source: the licence's full
   * name and address as the source states them, the source's own address, its publisher, and what was changed
   * in turning it into a course. Each is absent when not recorded; a page never invents one.
   */
  licenceName?: string;
  licenceUrl?: string;
  url?: string;
  publisher?: string;
  changes?: string;
}

export interface PageRange {
  from: number;
  to: number;
}

/** Where something appears in a source. */
export interface Span {
  source: string;
  chapter?: string;
  section?: string;
  pages?: PageRange;
}

export const BLOCK_KINDS = ["text", "list", "table", "steps", "math", "quote", "scene", "figure"] as const;
export type Block =
  | { kind: "text"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "steps"; steps: string[] }
  | { kind: "math"; latex: string; display?: boolean }
  | { kind: "quote"; text: string; by?: string; span?: Span }
  | { kind: "scene"; scene: string; caption?: string }
  | FigureBlock;

/**
 * A picture of the book a text sits beside: its media file by name (in the book's media folder, never a path), the
 * book's own words for it (alt), and its caption and printed number when it has them ("3", "2.14"). Whether the file
 * is on this Mac is not said here: whoever serves the block looks.
 */
/** A figure's media file name: letters, digits, dot, hyphen and underscore, no folder, a picture's ending. */
export const FIGURE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(?:jpe?g|png|gif)$/iu;
export const isFigureFile = (name: string): boolean => FIGURE_FILE.test(name) && !name.includes("..");

export interface FigureBlock {
  kind: "figure";
  file: string;
  alt: string;
  caption?: string;
  number?: string;
}

export const CONCEPT_KINDS = ["definition", "theorem", "technique", "example", "notation"] as const;
export type ConceptKind = (typeof CONCEPT_KINDS)[number];

/**
 * How a fact is known. source: read in a span of a source. checked: a person checked it.
 * inferred: an agent proposed it and nobody checked it. not-proven: open or disputed.
 */
export const EVIDENCE = ["source", "checked", "inferred", "not-proven"] as const;
export type Evidence = (typeof EVIDENCE)[number];

export interface Concept {
  id: string;
  title: string;
  aliases?: string[];
  kind: ConceptKind;
  one_line: string;
  short: string;
  deep: Block[];
  spans: Span[];
  evidence: Evidence;
  /** True when this concept's text is quoted from its sources and is meant to be shared. */
  redistributable?: boolean;
  /** Set on a canonical concept made by a same-as join: the ids of the joined originals. */
  mergedFrom?: string[];
  /** The book's own label of a numbered result ("Theorem 6.4"), kept when the concept took a descriptive name, or when it has none. */
  label?: string;
  /** True when the concept's only name is its book's label: a page leaves it out of Surprise and ranks it below named concepts. */
  numbered?: boolean;
}

/**
 * Edge direction, read as a sentence "from <kind> to":
 * prereq: from must be learned before to. encompasses: from (advanced) includes to.
 * example-of: from is an example of to. uses: from uses to. next-step: to follows from.
 */
export const EDGE_KINDS = ["prereq", "encompasses", "same-as", "example-of", "uses", "contrasts", "next-step"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

export const ASSERTER_KINDS = ["source", "agent", "person"] as const;
/** Who asserted an edge or a join: a source by its id, an agent or a person by name. */
export interface Asserter {
  by: (typeof ASSERTER_KINDS)[number];
  id: string;
}

export interface Edge {
  from: string;
  to: string;
  kind: EdgeKind;
  label?: string;
  /** In (0, 1]. On encompasses edges it is the credit fraction that flows along the edge. */
  weight?: number;
  /**
   * Everyone who asserted this edge, at least one, each once. When two assertions of the same
   * from, kind and to meet (a union or a join), they become one edge holding every asserter.
   */
  assertedBy: Asserter[];
}

export type Answer =
  | { kind: "expr"; value: string; check: { method: "symbolic-equal" | "numeric-sample"; variables?: string[] } }
  | { kind: "number"; value: number; check: { method: "tolerance"; absolute?: number; relative?: number } }
  | { kind: "choice"; value: string[]; options: { id: string; blocks: Block[] }[]; check: { method: "exact-set" } }
  | { kind: "proof"; value: Block[]; check: { method: "person" | "rubric"; rubric?: string[] } }
  | { kind: "free"; value: string; check: { method: "person" | "rubric"; rubric?: string[] } };

export const ANSWER_KINDS = ["expr", "number", "choice", "proof", "free"] as const;

/** A problem's licence is its span's source licence (see problemLicence). */
export interface Problem {
  id: string;
  statement: Block[];
  concepts: string[];
  /** An integer from 1 (easy) to 5 (hard). */
  difficulty: number;
  answer: Answer;
  /** Ordered: show hint 0 first. Each hint is a list of blocks. */
  hints: Block[][];
  solution: Block[];
  span?: Span;
  redistributable?: boolean;
  /** For a problem of a problem set: where its text sits in the learner's own copy. */
  local?: LocalText;
  /** For a problem posed from its book's structured source: the numbered item of the book it is. */
  item?: BookItem;
}

export const BOOK_ITEM_KINDS = ["example", "try-it", "checkpoint", "exercise"] as const;
export type BookItemKind = (typeof BOOK_ITEM_KINDS)[number];

/**
 * The numbered item of a book a problem is (an example, a Try It, a checkpoint, an exercise), as its
 * structured source names it: where it is, what the book prints as its label, and two marks a page
 * reads to rank and list it.
 */
export interface BookItem {
  /** The item's place in the source, the same at every conversion: its module and element id ("m49301#fs-id1165"). */
  ref: string;
  kind: BookItemKind;
  /** As the book prints it: "Example 7", "Try It #3", "Checkpoint 1.12", "Exercise 54". */
  label: string;
  /** Where it is, as a credit line says it: "section 1.1" or "chapter 3". */
  where: string;
  /** The course's reading of the book did not list it: a page shows it only on request. */
  added?: boolean;
  /** Its statement leans on a figure the course does not hold: practice picks it last. */
  figure?: boolean;
  /**
   * It continues the item before it ("What is the average velocity of the bullet…?" after the exercise that gives
   * the bullet's velocity): that item's label and its words, which a page shows closed, opened on request.
   */
  context?: { label: string; text: string };
}

/**
 * A pointer to a problem's text in a local file, never the text: the set (its source id), the
 * problem's key in the set ("1976#2", "#12"), the file as the course file names it, the 1-based
 * line where the problem starts, and the heading it sits under when the file has one. A reader
 * on the learner's own machine reads the text at view time; the graph stays shareable.
 */
export interface LocalText {
  set: string;
  key: string;
  file: string;
  line: number;
  heading?: string;
}

export interface Scene {
  id: string;
  title: string;
}

export type LessonStep =
  | { kind: "concept"; concept: string }
  | { kind: "problem"; problem: string }
  | { kind: "scene"; scene: string }
  | { kind: "text"; blocks: Block[] };

export interface Lesson {
  id: string;
  title: string;
  one_line: string;
  steps: LessonStep[];
}

export interface Tour {
  id: string;
  title: string;
  one_line: string;
  /** Concept ids in order. */
  steps: string[];
}

/** One same-as join kept whole, so that it can be undone. */
export interface MergeRecord {
  canonical: string;
  /** The joined concepts exactly as they were before the join. */
  members: Concept[];
  /** For each member, the id of the concept just before it in graph order at join time (null: first). */
  placedAfter: (string | null)[];
  pairs: { a: string; b: string; assertedBy: Asserter }[];
  /** Every edge that touched a member before the join, as it was. */
  edges: Edge[];
  /** Problems, lessons and tours whose references the join rewrote, as they were. */
  problems: Problem[];
  lessons: Lesson[];
  tours: Tour[];
}

export interface Graph {
  format: typeof FORMAT;
  version: typeof FORMAT_VERSION;
  sources: Source[];
  concepts: Concept[];
  edges: Edge[];
  problems: Problem[];
  lessons: Lesson[];
  tours: Tour[];
  scenes: Scene[];
  merges: MergeRecord[];
}

export function emptyGraph(): Graph {
  return {
    format: FORMAT, version: FORMAT_VERSION,
    sources: [], concepts: [], edges: [], problems: [], lessons: [], tours: [], scenes: [], merges: [],
  };
}

/** A fault names the id it is about and says what is wrong in plain words. */
export interface Fault {
  code: string;
  id: string;
  message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; faults: Fault[] };
