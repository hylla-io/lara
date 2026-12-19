/**
 * The course and tutor answers as the page reads them (CONTRACT.md, "Course and tutor"). Plain
 * JSON types only: the server builds them, every view of a page draws them. Text in them is
 * model output and goes into a page as text, never as HTML.
 */

/** The reason every course answer gives while the course is not built. */
export const COURSE_NOT_BUILT = "The course is still being built from your books";
/** The reason when the graph is built but the course plan is not. */
export const COURSE_NO_PLAN = "The course plan is still being made";
/** The reason the tutor gives when the server runs without a tutor model, in a learner's words. */
export const TUTOR_OFF = "The tutor is not switched on on your Mac yet";
/** The reason when a tutor model is chosen but cannot be used; the why goes to the server's log. */
export const TUTOR_BROKEN = "The tutor cannot start on your Mac just now";

/** karta's block, as sent: text, list, table, steps, math, quote or scene. */
export type CourseBlock =
  | { kind: "text"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "steps"; steps: string[] }
  | { kind: "math"; latex: string; display?: boolean }
  | { kind: "quote"; text: string; by?: string }
  | { kind: "scene"; scene: string; caption?: string };

export const MASTERY_STATES = ["new", "learning", "mastered"] as const;
export type MasteryState = (typeof MASTERY_STATES)[number];

export interface MasteryView {
  state: MasteryState;
  /** Recall strength now, 0 to 1. */
  strength: number;
  /** Epoch ms of the next review; null for a concept never reviewed. */
  due: number | null;
}

/** Where a concept or a reading is in a book. */
export interface BookRef {
  /** The source id. */
  book: string;
  /** "Chapter / Section", the chapter alone, or null. */
  section: string | null;
  /** The book's title. */
  title: string;
}

export interface ProblemRef {
  id: string;
  /** The start of the statement's text, at most 80 characters. */
  title: string;
  done: boolean;
}

export interface Named {
  id: string;
  title: string;
}

export interface CourseHead {
  v: 1;
  ready: boolean;
  reason: string | null;
}

export const TRACK_GROUPS = ["relearn", "new", "fun"] as const;
export type TrackGroup = (typeof TRACK_GROUPS)[number];

export interface TrackLine {
  id: string;
  group: TrackGroup;
  name: string;
  units: number;
  concepts: number;
  mastered: number;
  /** 0 to 1. */
  progress: number;
}

export interface NextThing {
  kind: "review" | "concept" | "problem";
  id: string;
  title: string;
  track: string | null;
  unit: string | null;
  why: string;
}

export const GAME_FORMS = ["what-does-this-need", "spot-the-wrong-step", "match-statement-to-name", "daily-puzzle", "olympiad-of-the-week"] as const;
export type GameForm = (typeof GAME_FORMS)[number];

export interface CourseView extends CourseHead {
  books: { id: string; title: string; built: boolean }[];
  tracks: TrackLine[];
  /** Tracks of the plan with nothing in them yet, because their books are not read. */
  waiting: number;
  today: { next: NextThing | null; reviews: { id: string; title: string; due: number }[] };
  /** One entry a kind of game, never one a game: a course may hold thousands. Each game names the next of its kind (GameView.next). */
  games: GameKind[];
}

/** A kind of game on the course home: how many there are and the id of the first to play. */
export interface GameKind {
  form: GameForm;
  count: number;
  first: string;
}

export interface UnitView {
  id: string;
  title: string;
  /** numbered: the title is only the book's number ("Theorem 8.2"), so it is not offered as a surprise. */
  concepts: { id: string; title: string; gist: string; mastery: MasteryView; numbered?: boolean }[];
  problems: ProblemRef[];
  readings: BookRef[];
}

export interface TrackView extends CourseHead {
  track: { id: string; group: TrackGroup; name: string; progress: number; units: UnitView[] } | null;
}

export interface ConceptBody {
  id: string;
  title: string;
  kind: string;
  /** One sentence. */
  gist: string;
  /** A short paragraph. */
  summary: string;
  /** The deep parts, in order. */
  deep: CourseBlock[];
  books: BookRef[];
  needs: Named[];
  opens: Named[];
  problems: ProblemRef[];
  mastery: MasteryView;
  track: { id: string; unit: string } | null;
}

export interface ConceptView extends CourseHead {
  concept: ConceptBody | null;
}

export const MAP_EDGE_KINDS = ["prereq", "uses", "encompasses", "example-of", "next-step", "contrasts"] as const;
export type MapEdgeKind = (typeof MAP_EDGE_KINDS)[number];

export interface GraphView extends CourseHead {
  nodes: { id: string; title: string; gist: string; state: MasteryState; track: string | null; numbered?: boolean }[];
  edges: { from: string; to: string; kind: MapEdgeKind }[];
}

export interface ProblemBody {
  id: string;
  title: string;
  statement: CourseBlock[];
  concepts: Named[];
  difficulty: number;
  answer: { kind: string; options?: { id: string; blocks: CourseBlock[] }[] };
  hintCount: number;
  book: BookRef | null;
  done: boolean;
  tries: number;
}

export interface ProblemView extends CourseHead {
  problem: ProblemBody | null;
}

export type GameBody =
  | { form: "what-does-this-need"; id: string; concept: Named; options: Named[] }
  | { form: "match-statement-to-name"; id: string; statements: string[]; names: string[] }
  | { form: "spot-the-wrong-step"; id: string; concept: Named; claim: string; steps: string[] }
  | { form: "daily-puzzle"; id: string; day: number; problem: ProblemRef }
  | { form: "olympiad-of-the-week"; id: string; week: number; problem: ProblemRef; hintCount: number };

export interface GameView extends CourseHead {
  game: GameBody | null;
  /** The id of the next game of the same kind, in the course's order and round to the first; null when it is the only one, or not ready. */
  next: string | null;
}

export interface AnswerReply {
  verdict: "right" | "wrong" | "cannot-check";
  why?: string;
  /** For a game: how its answer is known. */
  checked?: "rule" | "model";
  mastery: Record<string, MasteryView>;
  done?: boolean;
  next: NextThing | null;
}

export interface HintReply {
  n: number;
  hint: CourseBlock[];
  hintCount: number;
}

/** lara-larare's tutor block, as sent. */
export type TutorBlockView =
  | { kind: "text"; text: string }
  | { kind: "math"; latex: string; display?: boolean }
  | { kind: "concept"; conceptId: string; text?: string }
  | { kind: "section"; source: string; chapter?: string; section?: string; text?: string }
  | { kind: "hint"; level: 1 | 2 | 3; text: string }
  | { kind: "answer"; text: string }
  | { kind: "next"; text: string; conceptId?: string }
  | { kind: "check"; question: string; answer?: string }
  | { kind: "unsure"; text: string }
  | { kind: "remember"; note: string; text: string; conceptId?: string; noteId?: string };

export type TutorReplyView = { on: true; blocks: TutorBlockView[]; hintLevel: number; gaveAnswer: boolean } | { on: false; reason: string };

/** One kept turn of the conversation: his question and the tutor's reply. */
export interface TutorTurnView {
  question: string;
  /** What it was asked about, when it was. */
  about: { concept: string } | { problem: string } | null;
  blocks: TutorBlockView[];
  hintLevel: number;
  gaveAnswer: boolean;
}

/** GET /api/tutor: whether the tutor can be asked, and the kept conversation, oldest first. */
export interface TutorStateView {
  v: 1;
  on: boolean;
  /** null when on; else one plain sentence for a learner. */
  reason: string | null;
  turns: TutorTurnView[];
}
