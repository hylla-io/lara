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
export const TUTOR_OFF = "The tutor is not switched on yet";
/** The reason when a tutor model is chosen but cannot be used; the why goes to the server's log. */
export const TUTOR_BROKEN = "The tutor cannot start on your Mac just now";

/**
 * karta's block, as sent: text, list, table, steps, math, quote, scene or a book's figure. A figure is sent with the
 * address its picture is served at (GET /api/course/figure/...), or src null when the picture is not on the Mac: the
 * page then says the figure is not shown.
 */
export type CourseBlock =
  | { kind: "text"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "steps"; steps: string[] }
  | { kind: "math"; latex: string; display?: boolean }
  | { kind: "quote"; text: string; by?: string }
  | { kind: "scene"; scene: string; caption?: string }
  | { kind: "figure"; src: string | null; alt: string; caption?: string; number?: string };

export const MASTERY_STATES = ["new", "learning", "mastered"] as const;
export type MasteryState = (typeof MASTERY_STATES)[number];

export interface MasteryView {
  state: MasteryState;
  /** Recall strength now, 0 to 1. */
  strength: number;
  /** Epoch ms of the next review; null for a concept never reviewed. */
  due: number | null;
}

/**
 * Who to credit for a book's text and under what terms, as its licence record states them (karta's Source, filled
 * by lara-bok course credit). A field not recorded is null: a page shows "Licence not recorded" for an unknown
 * licence and never invents a name or an address. Sent only for a book whose licence asks for credit: not for his
 * own private book, nor Lära's own text.
 */
export interface CreditView {
  /** The source id. */
  book: string;
  title: string;
  authors: string[];
  publisher: string | null;
  /** karta's licence id: "cc-by-nc-sa", "public-domain", "unknown"… */
  licence: string;
  /** The licence's full name, as the book states it. */
  licenceName: string | null;
  licenceUrl: string | null;
  /** The book's own address. */
  url: string | null;
  /** What was changed in turning the book into the course's text: "Converted from CNXML to Markdown with LaTeX…". */
  changes: string | null;
}

/** Where a concept or a reading is in a book. */
export interface BookRef {
  /** The source id. */
  book: string;
  /** "Chapter / Section", the chapter alone, or null. */
  section: string | null;
  /** The book's title. */
  title: string;
  /** The book's credit, on a concept's and a problem's page (not on a unit's readings); absent when it asks for none. */
  credit?: CreditView;
}

export interface ProblemRef {
  id: string;
  /** The start of the statement's text, at most 80 characters; a problem set's problem is named by its place: "IMO 1976 · Problem 2". */
  title: string;
  done: boolean;
  /** A problem of a problem set: its kind, so a page can list puzzles and olympiad problems apart from a book's problems. */
  set?: "puzzle" | "olympiad";
  /** An item of its book the course's reading did not list: a page lists it apart, only on request ("More from the book"). */
  extra?: boolean;
  /** It leans on a figure of the book the course does not hold: listed after the others, and said on its row. */
  figure?: boolean;
}

/** Where a problem set's problem comes from, and whether its text was read from his own copy. */
export interface SetSource {
  /** The source's title. */
  title: string;
  link: string | null;
  /**
   * shared: the source may be copied and its text is in the course; own: read from his own copy on
   * the Mac at view time, never stored; missing: that file is not on the Mac; changed: the file no
   * longer holds this problem.
   */
  copy: "shared" | "own" | "missing" | "changed";
  /** The file under the data folder: "sets/imo.md". */
  file: string;
  /** His copy of this statement shows signs of lost exponents or fractions (lara-bok's likelyDamaged). */
  damaged?: boolean;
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
  /** credit: as BookRef's, so a tutor's pointer to a book can credit it. */
  books: { id: string; title: string; built: boolean; credit?: CreditView }[];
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

/**
 * A unit of a track. A big track sends its units closed: problems, readings and ties absent, the
 * counts there, and a page reads a unit's rows when it opens (UnitRowsView, GET
 * /api/course/unit/<track>/<unit>). A small track sends them inline.
 */
export interface UnitView {
  id: string;
  title: string;
  /**
   * numbered: the title is only the book's number ("Theorem 8.2"), so it is not offered as a surprise.
   * A teaching track's ideas stay in its answer: its Walk, Map and Surprise go through all of them.
   */
  concepts: { id: string; title: string; gist: string; mastery: MasteryView; numbered?: boolean }[];
  /** How many problems the unit has, and how many are done: always there, so a closed row says it. */
  count: number;
  done: number;
  problems?: ProblemRef[];
  readings?: BookRef[];
  /** A fun track's unit: the contest or book it belongs to; a page may group units by it. */
  group?: string;
  /** A fun track's unit: the concepts its problems are tied to, most often first; it teaches none of them. */
  ties?: Named[];
  /** A contest-year unit whose year is not whole in his copy: "2 of 6 problems are in your copy." Absent when none is missing. */
  copyNote?: string;
}

/** One unit's rows, read when it opens; unit null when not ready. */
export interface UnitRowsView extends CourseHead {
  unit: { problems: ProblemRef[]; readings: BookRef[]; ties?: Named[]; copyNote?: string } | null;
}

/** Where "Continue" goes on a track: the first idea not yet known, else the first problem not done. */
export interface TrackNext {
  kind: "concept" | "problem";
  id: string;
  title: string;
}

/**
 * A fun track's problems tied to one concept. problems is absent when the track's topics would make
 * its answer too big: a page shows count, and reads the problems when the group is opened
 * (TopicProblemsView, GET /api/course/topic/<track>/<concept>).
 */
export interface TopicGroupView {
  concept: Named;
  /** A topic of the course's list, not only a concept many problems use. */
  topic: boolean;
  count: number;
  done: number;
  problems?: ProblemRef[];
}

/** A fun track's problems in no topic group; problems absent as in TopicGroupView (GET /api/course/topic/<track>). */
export interface TopiclessView {
  count: number;
  done: number;
  problems?: ProblemRef[];
}

export interface TrackView extends CourseHead {
  track: {
    id: string; group: TrackGroup; name: string; progress: number; units: UnitView[];
    /** The track's ideas and problems, learned and done, counted over every unit. */
    totals: { concepts: number; mastered: number; problems: number; done: number };
    next: TrackNext | null;
    /** A fun track of olympiad problems (grouped by contest), not puzzles (by book). */
    contest?: boolean;
    /** A fun track's problems by topic, most problems first: a second view of the same problems. Absent for a teaching track. */
    topics?: TopicGroupView[];
    topicless?: TopiclessView;
    /** The books whose ideas the track's gists are written from, each once: its walk and surprise credit them. */
    credits?: CreditView[];
  } | null;
}

/** One topic group's problems, read when the group is opened; null when not ready. */
export interface TopicProblemsView extends CourseHead {
  problems: ProblemRef[] | null;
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
  /**
   * A book's problem posed in the book's own words: where it is in the book ("section 1.1, Example 7"). Its credit is
   * the page's credit line, so the statement holds no attribution of its own. Absent when Lära wrote the statement
   * from the book.
   */
  quoted?: { where: string };
  /** It leans on a figure of the book the course does not hold: a page says so once, where the statement has no figure note of its own. */
  figure?: boolean;
  /**
   * It continues the book's item before it ("What is the average velocity of the bullet…?"): that item's label and
   * words, which a page shows closed ("Continues Exercise 462"), opened on request.
   */
  context?: { label: string; statement: CourseBlock[] };
  done: boolean;
  tries: number;
  /** A problem set's problem: its source, and where its statement was read. */
  from?: SetSource;
  /** A set problem's place in the course, for its trail: "Olympiad problems › IMO 1990 › Problem 6". */
  place?: { track: string; trackName: string; unit: number; unitTitle: string };
}

export interface ProblemView extends CourseHead {
  problem: ProblemBody | null;
}

export type GameBody =
  | { form: "what-does-this-need"; id: string; concept: Named; options: Named[] }
  | { form: "match-statement-to-name"; id: string; statements: string[]; names: string[] }
  | { form: "spot-the-wrong-step"; id: string; concept: Named; claim: string; steps: string[] }
  | { form: "daily-puzzle"; id: string; day: number; problem: ProblemRef; statement?: CourseBlock[]; from?: SetSource }
  | { form: "olympiad-of-the-week"; id: string; week: number; problem: ProblemRef; hintCount: number; statement?: CourseBlock[]; from?: SetSource };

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

/** credits: the books the reply points at or quotes (a problem's statement), each once; absent when none asks for credit. */
export type TutorReplyView = { on: true; blocks: TutorBlockView[]; hintLevel: number; gaveAnswer: boolean; cost?: CostView; credits?: CreditView[] } | { on: false; reason: string };

/**
 * What model calls cost, from the tutor's ledger (data/ledger-tutor.jsonl), never estimated: usd is the sum of the
 * costs the calls reported, null when none reported one; unknownCalls counts the calls that reported none. kind says
 * what the number is: "reported", the charge the provider reported (OpenRouter); "list-price-subscription", the list
 * price Claude Code reports for a call made on the person's subscription, which is not billed per call.
 */
export interface CostView {
  usd: number | null;
  calls: number;
  unknownCalls: number;
  kind: CostKind;
}
export type CostKind = "reported" | "list-price-subscription";

/** One kept turn of the conversation: his question and the tutor's reply. */
export interface TutorTurnView {
  question: string;
  /** What it was asked about, when it was. */
  about: { concept: string } | { problem: string } | null;
  blocks: TutorBlockView[];
  hintLevel: number;
  gaveAnswer: boolean;
  /** As TutorReplyView's. */
  credits?: CreditView[];
}

/** GET /api/tutor: whether the tutor can be asked, and the kept conversation, oldest first. */
export interface TutorStateView {
  v: 1;
  on: boolean;
  /** null when on; else one plain sentence for a learner. */
  reason: string | null;
  turns: TutorTurnView[];
  /** Today's tutor calls and what they cost, explainers included; absent when the server keeps no ledger. */
  today?: CostView;
}
