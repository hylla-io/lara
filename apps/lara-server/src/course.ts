/**
 * The course, read from what lara-bok's course pipeline wrote into <data>/course/, and the
 * learner's progress through it, kept in <data>/course-progress.json. CONTRACT.md, "Course and
 * tutor", is the contract. Each answer is one compact shape a page draws in several views.
 *
 * Nothing is invented: while the course graph is absent or does not check, every answer is the
 * same empty shape with a plain reason. Answers, hints and solutions never leave here but one
 * hint at a time; a game's answer never leaves at all.
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  type Block, type BookItem, checkGraph, frontier, type Graph, type Grade, type Problem, readGraph, type ReviewEvent, reviewEvents, type Scheduler, type Span,
} from "karta";
import { courseFiles, likelyDamaged, publicGame, type PublicGame, type SetItem, TOPICS_SOURCE, yearCopyNote, type YearDamage, yearDamage } from "lara-bok";
import {
  type AnswerReply, type BookRef, type ConceptView, type CreditView, COURSE_NO_PLAN, COURSE_NOT_BUILT, type CourseBlock, type CourseHead, type CourseView,
  type GameBody, type GameKind, type GameView, type GraphView, type HintReply, isRecord, MAP_EDGE_KINDS, type MapEdgeKind, type MasteryView, type Named,
  type NextThing, type ProblemRef, type ProblemView, type SetSource, type TopicGroupView, type TopiclessView, type TopicProblemsView, TRACK_GROUPS, type TrackGroup, type TrackNext, type TrackView, type UnitRowsView, type UnitView,
} from "lara-delat";
import { creditsOf, quotedStatement } from "./credit.ts";
import { API_COURSE_FIGURE, figureLookup, figureResponse, type FigureShelf } from "./course-figures.ts";
import { privateTextFile, type TextFile } from "./files.ts";
import { readSetEntries, type SetEntry, setTextOf, shownSetName, setTextReader, type SetTexts, sentenceCase, statementBlocks } from "./set-text.ts";
import type { MathDoor } from "./math.ts";
import { checkAnswer } from "./study-api.ts";
import { GRADES, type GradeName, isGradeName } from "./study.ts";

export const API_COURSE = "/api/course";
export const API_COURSE_TRACK = "/api/course/track/";
export const API_COURSE_CONCEPT = "/api/course/concept/";
export const API_COURSE_GRAPH = "/api/course/graph";
export const API_COURSE_PROBLEM = "/api/course/problem/";
export const API_COURSE_GAME = "/api/course/game/";
export const API_COURSE_ANSWER = "/api/course/answer";
export const API_COURSE_HINT = "/api/course/hint";
/** POST { problem, statement }: a claim typed in proof practice, checked by Lean (convert.ts checkTypedClaim). */
export const API_COURSE_LEAN = "/api/course/lean";
/** GET /api/course/topic/<track>/<concept>: one topic group's problems; /api/course/topic/<track>: the topicless ones. */
export const API_COURSE_TOPIC = "/api/course/topic/";
export const API_COURSE_UNIT = "/api/course/unit/";
/** A fun track's topics are sent with their problems while that part of the answer stays under this many bytes; else as counts. */
export const TOPICS_INLINE_BYTES = 60_000;
/** A track's units are sent with their rows while that stays this small, else closed (UnitRowsView read on open). */
export const UNITS_INLINE_BYTES = 24_000;

export const PROGRESS_VERSION = 1;
export const MAX_PROGRESS_BYTES = 8 * 1024 * 1024;
const MASTERED_AT = 0.8;
const MAX_REVIEWS_LISTED = 20;
const MAX_TITLE = 80;
const MAX_ANSWER = 2000;
const MAX_LIST = 64;

/** The course folder's files, read by name ("course.json", "books/<id>.json"). */
export interface CourseFiles {
  /** The text, or null when the file does not exist. */
  read(name: string): Promise<string | null>;
  /** Changes whenever the file changes; null when it does not exist. */
  stamp(name: string): Promise<string | null>;
}

export function nodeCourseFiles(dir: string): CourseFiles {
  return {
    read: (name) => privateTextFile(join(dir, name)).read(),
    async stamp(name) {
      try {
        const s = await stat(join(dir, name));
        return s.mtimeMs + ":" + s.size;
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT" || (e as { code?: string }).code === "ENOTDIR") return null;
        throw e;
      }
    },
  };
}

/** The progress file does not read; the server answers 500 store and leaves it as it is. */
export class CourseStoreError extends Error {
  override name = "CourseStoreError";
}

/** The progress file would pass its cap; 507 full. */
export class CourseFullError extends Error {
  override name = "CourseFullError";
}

// ---- What lara-bok wrote, read and checked ----

interface Reading {
  source: string;
  chapter: string | null;
  section: string | null;
}

interface Unit {
  id: string;
  title: string;
  concepts: string[];
  readings: Reading[];
  problems: string[];
  /** A fun track's unit: its contest or book. */
  group?: string;
  /** A fun track's unit: the concepts its problems are tied to. */
  ties?: string[];
}

/** A fun track's problems tied to one concept: a second way to group the same problems as its units. */
interface TopicGroup {
  concept: string;
  /** In the track's order. */
  problems: string[];
  /** A topic of the course's list (lara-bok's topics.ts), not only a concept many problems use. */
  topic: boolean;
}

interface Track {
  id: string;
  group: TrackGroup;
  name: string;
  units: Unit[];
  /** A fun track's problems by topic, most problems first; absent for a teaching track. */
  topics?: TopicGroup[];
  /** A fun track's problems in no topic group, in the track's order. */
  topicless?: string[];
}

/**
 * A game as a page may see it, from lara-bok's publicGame: no answer ever reaches this server's
 * memory. A spot-the-wrong-step game is left out: without its wrong step nothing here can check
 * it, and a game that cannot say right or wrong leads nowhere.
 */
type PlayGame = Exclude<PublicGame, { form: "spot-the-wrong-step" }>;

/** The course folder's file names, as lara-bok writes them. */
const NAMED = courseFiles("");

/** The course as built: null graph when it is not built yet. */
export interface Built {
  books: { id: string; title: string; built: boolean }[];
  graph: Graph | null;
  /** null when the plan (curriculum.json) is not there. */
  tracks: Track[] | null;
  /** Tracks of the plan with nothing in them yet: their books are not read. */
  waiting: number;
  games: PlayGame[];
  /** The problem sets course.json lists, by source id. */
  sets: ReadonlyMap<string, SetEntry>;
  /** Each set's problems read from his own copy on this Mac (null: the file is not here). Never stored. */
  setTexts: SetTexts;
}

const isString = (v: unknown): v is string => typeof v === "string";
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
const parseJson = (text: string | null): unknown => {
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function readBooks(value: unknown): { id: string; title: string }[] {
  if (!isRecord(value) || !Array.isArray(value.books)) return [];
  return value.books.flatMap((b) => {
    const s = isRecord(b) && isRecord(b.source) ? b.source : null;
    return s !== null && isString(s.id) && isString(s.title) ? [{ id: s.id, title: s.title }] : [];
  });
}

/** The plan's tracks, each id kept only when the graph has it; a track with no unit left is dropped and counted as waiting. */
function readTracks(value: unknown, graph: Graph): { tracks: Track[]; waiting: number } | null {
  if (!isRecord(value) || value.format !== "lara-bok-curriculum" || !Array.isArray(value.tracks)) return null;
  const planned = value.tracks.filter((t) => isRecord(t) && isString(t.id)).length;
  const concepts = new Set(graph.concepts.map((c) => c.id));
  const problems = new Set(graph.problems.map((p) => p.id));
  const sources = new Set(graph.sources.map((s) => s.id));
  const nullable = (v: unknown): string | null => (isString(v) ? v : null);
  const tracks = value.tracks.flatMap((t): Track[] => {
    if (!isRecord(t) || !isString(t.id) || !isString(t.name) || !(TRACK_GROUPS as readonly unknown[]).includes(t.group) || !Array.isArray(t.units)) return [];
    const units = t.units.flatMap((u): Unit[] => {
      if (!isRecord(u) || !isString(u.id) || !isString(u.title)) return [];
      const unit: Unit = {
        id: u.id,
        title: u.title,
        concepts: isStrings(u.concepts) ? u.concepts.filter((c) => concepts.has(c)) : [],
        problems: isStrings(u.problems) ? u.problems.filter((p) => problems.has(p)) : [],
        ...(isString(u.group) ? { group: u.group } : {}),
        ...(isStrings(u.ties) ? { ties: u.ties.filter((c) => concepts.has(c)) } : {}),
        readings: Array.isArray(u.readings)
          ? u.readings.flatMap((r) => (isRecord(r) && isString(r.source) && sources.has(r.source) ? [{ source: r.source, chapter: nullable(r.chapter), section: nullable(r.section) }] : []))
          : [],
      };
      return unit.concepts.length + unit.problems.length > 0 ? [unit] : [];
    });
    if (units.length === 0) return [];
    const track: Track = { id: t.id, group: t.group as TrackGroup, name: t.name, units };
    return [Array.isArray(t.topics) || isStrings(t.topicless) ? { ...track, ...readTopics(t.topics, t.topicless, concepts, problems) } : track];
  });
  return { tracks, waiting: Math.max(0, planned - tracks.length) };
}

/**
 * A fun track's topic groups, each id kept only when the graph holds it: a group whose concept is
 * not in the graph is dropped and its problems in no other group join the topicless; a group left
 * with no problem is dropped. Most problems first again, as the counts may have changed.
 */
export function readTopics(topics: unknown, topicless: unknown, concepts: ReadonlySet<string>, problems: ReadonlySet<string>): { topics: TopicGroup[]; topicless: string[] } {
  const groups = (Array.isArray(topics) ? topics : []).flatMap((g): (TopicGroup & { known: boolean })[] => {
    if (!isRecord(g) || !isString(g.concept) || !isStrings(g.problems)) return [];
    return [{ concept: g.concept, problems: [...new Set(g.problems.filter((p) => problems.has(p)))], topic: g.topic === true, known: concepts.has(g.concept) }];
  });
  const kept = groups.filter((g) => g.known && g.problems.length > 0).map(({ known: _, ...g }) => g);
  const grouped = new Set(kept.flatMap((g) => g.problems));
  const orphans = groups.filter((g) => !g.known).flatMap((g) => g.problems);
  const rest = [...new Set([...(isStrings(topicless) ? topicless.filter((p) => problems.has(p)) : []), ...orphans])].filter((p) => !grouped.has(p));
  return { topics: kept.sort((a, b) => b.problems.length - a.problems.length), topicless: rest };
}

/**
 * The games whose every id the graph holds, each through lara-bok's publicGame, so its answer is
 * dropped as it is read; one that does not read is left out, and so is a spot-the-wrong-step game.
 */
function readGames(value: unknown, graph: Graph): PlayGame[] {
  if (!isRecord(value) || !Array.isArray(value.games)) return [];
  const concepts = new Set(graph.concepts.map((c) => c.id));
  const problems = new Set(graph.problems.map((p) => p.id));
  const seen = new Set<string>();
  return value.games.flatMap((g): PlayGame[] => {
    if (!isRecord(g) || !isString(g.id) || seen.has(g.id)) return [];
    const fits =
      (g.form === "what-does-this-need" && isString(g.concept) && concepts.has(g.concept) && isStrings(g.options) && g.options.length > 1 && g.options.every((o) => concepts.has(o)))
      || (g.form === "match-statement-to-name" && Array.isArray(g.pairs) && g.pairs.length > 1 && g.pairs.every((p) => isRecord(p) && isString(p.statement) && isString(p.name)))
      || (g.form === "daily-puzzle" && Number.isSafeInteger(g.day) && isString(g.problem) && problems.has(g.problem))
      || (g.form === "olympiad-of-the-week" && Number.isSafeInteger(g.week) && isString(g.problem) && problems.has(g.problem) && isStrings(g.hints));
    if (!fits) return [];
    const shown = publicGame(g as unknown as Parameters<typeof publicGame>[0]);
    if (shown.form === "spot-the-wrong-step") return [];
    seen.add(shown.id);
    return [shown];
  });
}

/** The games as kinds, in the order the course lists them: how many of each and the first to play. */
export function gameKinds(games: readonly PlayGame[]): GameKind[] {
  const out: GameKind[] = [];
  for (const g of games) {
    const k = out.find((x) => x.form === g.form);
    if (k) k.count += 1;
    else out.push({ form: g.form, count: 1, first: g.id });
  }
  return out;
}

/** Reads the course folder again only when one of its files changed. */
export function courseReader(files: CourseFiles): () => Promise<Built> {
  const NAMES = ["course.json", NAMED.graph, NAMED.curriculum, NAMED.games] as const;
  let key: string | null = null;
  let cached: Omit<Built, "books" | "setTexts"> & { books: { id: string; title: string }[] } = { books: [], graph: null, tracks: null, waiting: 0, games: [], sets: new Map() };
  const setTexts = setTextReader(files);
  return async () => {
    const stamps = await Promise.all(NAMES.map((n) => files.stamp(n)));
    const now = JSON.stringify(stamps);
    if (now !== key) {
      const [course, graphText, curriculum, games] = await Promise.all(NAMES.map((n) => files.read(n)));
      const courseJson = parseJson(course ?? null);
      const books = readBooks(courseJson);
      const read = readGraph(parseJson(graphText ?? null));
      const graph = read.ok && read.value.concepts.length > 0 && checkGraph(read.value).length === 0 ? read.value : null;
      const plan = graph === null ? null : readTracks(parseJson(curriculum ?? null), graph);
      cached = {
        books,
        graph,
        tracks: plan?.tracks ?? null,
        waiting: plan?.waiting ?? 0,
        games: graph === null ? [] : readGames(parseJson(games ?? null), graph),
        sets: readSetEntries(courseJson),
      };
      key = now;
    }
    const built = await Promise.all(cached.books.map(async (b) => SAFE_NAME.test(b.id) && (await files.stamp(NAMED.bookGraph(b.id))) !== null));
    const texts = cached.graph === null ? new Map() : await setTexts(cached.sets);
    return { ...cached, books: cached.books.map((b, i) => ({ ...b, built: built[i]! })), setTexts: texts };
  };
}

// ---- Progress ----

interface Attempt {
  at: number;
  problem: string;
  right: boolean;
}

export interface Progress {
  reviews: Map<string, ReviewEvent[]>;
  attempts: Attempt[];
  hints: Record<string, number>;
}

const isEvent = (v: unknown): v is ReviewEvent =>
  isRecord(v) && Number.isFinite(v.at) && [1, 2, 3, 4].includes(v.grade as number) && typeof v.credit === "number" && Number.isFinite(v.credit);

export function parseProgress(text: string | null): Progress {
  const out: Progress = { reviews: new Map(), attempts: [], hints: {} };
  if (text === null) return out;
  const doc = parseJson(text);
  if (!isRecord(doc) || doc.v !== PROGRESS_VERSION || !isRecord(doc.reviews) || !Array.isArray(doc.attempts) || !isRecord(doc.hints))
    throw new CourseStoreError("course-progress.json is not of version " + PROGRESS_VERSION);
  for (const [id, events] of Object.entries(doc.reviews)) {
    if (!Array.isArray(events) || !events.every(isEvent)) throw new CourseStoreError("course-progress.json holds a review that does not read");
    out.reviews.set(id, events.map((e) => ({ at: e.at, grade: e.grade, credit: e.credit })));
  }
  for (const a of doc.attempts) {
    if (!isRecord(a) || !Number.isFinite(a.at) || !isString(a.problem) || typeof a.right !== "boolean") throw new CourseStoreError("course-progress.json holds an attempt that does not read");
    out.attempts.push({ at: a.at as number, problem: a.problem, right: a.right });
  }
  for (const [id, n] of Object.entries(doc.hints)) {
    if (!Number.isSafeInteger(n) || (n as number) < 0) throw new CourseStoreError("course-progress.json holds a hint count that does not read");
    out.hints[id] = n as number;
  }
  return out;
}

export function progressText(p: Progress): string {
  return JSON.stringify({ v: PROGRESS_VERSION, reviews: Object.fromEntries(p.reviews), attempts: p.attempts, hints: p.hints }) + "\n";
}

// ---- Views ----

/** A formula that opens a title may run on to this length whole; a longer one is cut before, never inside. */
const MAX_TITLE_FORMULA = 140;

/**
 * A title of at most MAX_TITLE characters, cut at the end with an ellipsis, never inside a formula ($…$): a formula
 * the cut would split is left out whole, unless it opens the title's words and fits MAX_TITLE_FORMULA.
 */
export function cutTitle(line: string): string {
  if (line.length <= MAX_TITLE) return line;
  let cut = MAX_TITLE - 1;
  for (const m of line.matchAll(/(?<!\\)\$(?:\\\$|[^$])+\$/gu)) {
    const a = m.index;
    const b = a + m[0].length;
    if (a >= cut) break;
    if (b > cut) {
      cut = a < 24 && b <= MAX_TITLE_FORMULA ? b : a;
      break;
    }
  }
  // An odd $ left before the cut (a formula with no end) would open one: cut before it.
  const head = line.slice(0, cut);
  const open = [...head.matchAll(/(?<!\\)\$/gu)].length % 2 === 1 ? head.lastIndexOf("$") : -1;
  return (open >= 0 ? head.slice(0, open) : head).trimEnd().replace(/[:,;]$/u, "") + "…";
}

/**
 * A problem posed from its book's item is named by its label and its own words ("Exercise 7: $y=x^{2}$"), not by the
 * group's instruction above them, which a list's rows would all repeat. null for any other problem.
 */
export function itemTitle(p: Pick<Problem, "item" | "statement">): string | null {
  if (p.item === undefined) return null;
  const own = p.statement.find((b): b is Extract<Block, { kind: "text" }> => b.kind === "text" && b.text.startsWith(p.item!.label + ":"));
  return own === undefined ? null : cutTitle(own.text.replace(FIGURE_PLACEHOLDER, " ").replace(/\s+/g, " ").trim());
}

/** Rows of one list that would read the same are told apart by where they are ("… · section 1.2"). */
export function tellApart<T extends { readonly id: string; readonly title: string }>(rows: readonly T[], problems: ReadonlyMap<string, Problem>): T[] {
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(r.title, (seen.get(r.title) ?? 0) + 1);
  return rows.map((r) => {
    if ((seen.get(r.title) ?? 0) < 2) return r;
    const where = problems.get(r.id)?.item?.where;
    return where === undefined ? r : { ...r, title: r.title + " · " + where };
  });
}

/** A statement's placeholder for a picture the course does not hold: "[image: …]", "[Figure 3: …]". */
const FIGURE_PLACEHOLDER = /\[(?:image|figure(?:\s+[\w.\-]+)?)\s*:[^\]]*\]/giu;

/** The start of a problem's statement as one plain line. */
/** Problems in their order, those that lean on a figure the course does not hold after the rest: practice picks the workable first. */
export function workableFirst<T extends { readonly item?: BookItem | undefined }>(ps: readonly T[]): T[] {
  return [...ps.filter((p) => p.item?.figure !== true), ...ps.filter((p) => p.item?.figure === true)];
}
/** The same for ids, read through the graph's problems; an id not there keeps its place among the workable. */
export const workableIds = (ids: readonly string[], problems: ReadonlyMap<string, Problem>): string[] =>
  workableFirst(ids.map((id) => ({ id, item: problems.get(id)?.item }))).map((x) => x.id);

export function problemTitle(statement: readonly Block[]): string {
  const parts = statement.map((b) => {
    switch (b.kind) {
      case "text": case "quote": return b.text;
      case "math": return b.latex;
      case "list": return b.items.join("; ");
      case "steps": return b.steps.join("; ");
      case "table": return b.header.join(", ");
      case "scene": return b.caption ?? "";
      case "figure": return "";
    }
  });
  // A figure the course does not hold ("[image: …]") is no part of a name.
  const line = parts.join(" ").replace(FIGURE_PLACEHOLDER, " ").replace(/\s+/g, " ").trim();
  return cutTitle(line);
}

const sectionLine = (chapter: string | null | undefined, section: string | null | undefined): string | null => {
  const parts = [chapter, section].filter((p): p is string => typeof p === "string" && p !== "");
  return parts.length > 0 ? parts.join(" / ") : null;
};

/** No figure's picture is here. */
const noFigures = (): string | null => null;

/**
 * A block as sent: karta's block without a quote's span; a figure with the address its picture is served at, or src
 * null when its book's media folder does not hold it (figureLookup).
 */
function sentBlock(b: Block, figure: (file: string) => string | null = noFigures): CourseBlock {
  if (b.kind === "quote") return { kind: "quote", text: b.text, ...(b.by !== undefined ? { by: b.by } : {}) };
  if (b.kind === "figure") return { kind: "figure", src: figure(b.file), alt: b.alt, ...(b.caption !== undefined ? { caption: b.caption } : {}), ...(b.number !== undefined ? { number: b.number } : {}) };
  return b;
}

export interface CourseDeps {
  readonly built: () => Promise<Built>;
  readonly progressFile: TextFile;
  readonly scheduler: Scheduler;
  /** Epoch milliseconds. */
  readonly now: () => number;
  readonly math?: MathDoor | null;
  readonly maxProgressBytes?: number;
  /** TOPICS_INLINE_BYTES unless a test sets it. */
  readonly topicsInlineBytes?: number;
  /** UNITS_INLINE_BYTES unless a test sets it. */
  readonly unitsInlineBytes?: number;
  /** The books' figures (course-figures.ts); without it every figure is sent as not here. */
  readonly figures?: FigureShelf;
}

export type AnswerInput =
  | { problem: string; answer: unknown }
  | { concept: string; grade: GradeName }
  | { game: string; answer: unknown };

/** What a write found: a reply, or why not. */
export type WriteResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 409; error: string; message: string };

export interface Course {
  built(): Promise<Built>;
  overview(): Promise<CourseView>;
  track(id: string): Promise<TrackView | null>;
  concept(id: string): Promise<ConceptView | null>;
  graph(): Promise<GraphView>;
  problem(id: string): Promise<ProblemView | null>;
  game(id: string): Promise<GameView | null>;
  /** A fun track's topic group's problems (concept null: those in no group); null when the track or the group is not there. */
  topic(track: string, concept: string | null): Promise<TopicProblemsView | null>;
  /** One unit's rows, for a track sent with its units closed; null for an unknown track or unit. */
  unit(track: string, unit: string): Promise<UnitRowsView | null>;
  answer(input: AnswerInput): Promise<WriteResult<AnswerReply>>;
  hint(input: { problem: string; n: number } | { game: string; n: number }): Promise<WriteResult<HintReply>>;
  /** Recall strength now per concept, for the tutor. */
  strengths(): Promise<Record<string, number>>;
}

export function createCourse(deps: CourseDeps): Course {
  const maxBytes = deps.maxProgressBytes ?? MAX_PROGRESS_BYTES;
  let cache: Progress | null = null;
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = turn.then(work);
    turn = run.catch(() => undefined);
    return run;
  };
  const progress = async (): Promise<Progress> => (cache ??= parseProgress(await deps.progressFile.read()));
  const keep = async (p: Progress): Promise<void> => {
    const text = progressText(p);
    if (new TextEncoder().encode(text).length > maxBytes) throw new CourseFullError("the course progress is full (" + maxBytes + " bytes)");
    await deps.progressFile.write(text);
    cache = p;
  };

  const head = (b: Built): CourseHead => ({
    v: 1,
    ready: b.graph !== null,
    reason: b.graph === null ? COURSE_NOT_BUILT : b.tracks === null ? COURSE_NO_PLAN : null,
  });

  const masteryOf = (p: Progress, id: string, now: number): MasteryView => {
    const history = p.reviews.get(id) ?? [];
    if (history.length === 0) return { state: "new", strength: 0, due: null };
    const s = deps.scheduler.state({ history, now });
    // Right after a miss the placeholder scheduler still says strength 1; a miss is not mastery.
    const missed = history.reduce((a, b) => (b.at >= a.at ? b : a)).grade === 1;
    return { state: s.strength >= MASTERED_AT && !missed ? "mastered" : "learning", strength: Math.round(s.strength * 1000) / 1000, due: s.due };
  };

  /** Everything a view needs to look up, built once per answer. */
  const lookups = (b: Built, graph: Graph, p: Progress) => {
    const now = deps.now();
    const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
    const problems = new Map(graph.problems.map((x) => [x.id, x]));
    const sources = new Map(graph.sources.map((s) => [s.id, s]));
    const done = new Set(p.attempts.filter((a) => a.right).map((a) => a.problem));
    const named = (id: string): Named => ({ id, title: concepts.get(id)?.title ?? id });
    const mastery = (id: string) => masteryOf(p, id, now);
    /** A problem set's problem: its set and its text from his copy; null for a book's problem. */
    const setText = (x: Problem) => setTextOf(x, b.sets, b.setTexts);
    /** A set problem is named by its place ("IMO 1976 · Problem 2"), and a puzzle's printed title after it; never by a sentence about its text. */
    const ref = (id: string): ProblemRef => {
      const x = problems.get(id);
      const t = x === undefined ? null : setText(x);
      // A problem in its book's own words is named by its words, not by the attribution after them.
      if (x === undefined || t === null)
        return {
          id, title: (x === undefined ? null : itemTitle(x)) ?? problemTitle(x === undefined ? [] : (quotedStatement(x, x.span === undefined ? undefined : sources.get(x.span.source))?.statement ?? x.statement)), done: done.has(id),
          ...(x?.item?.added === true ? { extra: true } : {}), ...(x?.item?.figure === true ? { figure: true } : {}),
        };
      const place = [x.span?.chapter, x.span?.section].filter((s): s is string => typeof s === "string" && s !== "").join(" · ");
      const printed = t.item?.title;
      return { id, title: cutTitle(printed !== undefined ? place + ": " + sentenceCase(printed) : place), done: done.has(id), set: t.entry.kind };
    };
    /** A set problem's statement and source: the text from his own copy, else the graph's when it may be shared, else none (the page says where it is). */
    const setView = (x: Problem): { statement: CourseBlock[]; from: SetSource } | null => {
      const t = setText(x);
      if (t === null) return null;
      const statement: CourseBlock[] = t.item !== null ? statementBlocks(t.item.statement) : t.copy === "shared" ? x.statement.map((b) => sentBlock(b)) : [];
      const damaged = t.item !== null && likelyDamaged(t.item.statement);
      return { statement, from: { title: shownSetName(t.entry.title), link: t.entry.link, copy: t.copy, file: t.file, ...(damaged ? { damaged: true } : {}) } };
    };
    const credits = creditsOf(graph);
    /** With credit, as a concept's and a problem's page show the book: a unit's readings go without. */
    const bookRef = (source: string, chapter: string | null | undefined, section: string | null | undefined, withCredit = false): BookRef => {
      const credit = withCredit ? credits.get(source) : undefined;
      return { book: source, section: sectionLine(chapter, section), title: sources.get(source)?.title ?? source, ...(credit !== undefined ? { credit } : {}) };
    };
    const placeOf = (id: string): { track: Track; unit: Unit } | null => {
      for (const track of b.tracks ?? []) for (const unit of track.units) if (unit.concepts.includes(id)) return { track, unit };
      return null;
    };
    /** A contest-year unit's note when its year is not whole in his copy; null for any other unit. */
    const copyNote = (ids: readonly string[]): string | null => {
      const ts = ids.map((id) => { const x = problems.get(id); return x === undefined ? null : setText(x); });
      const first = ts[0];
      if (first === undefined || first === null || first.item?.year === undefined || ts.some((t) => t === null || t.entry.id !== first.entry.id || t.item?.year !== first.item?.year)) return null;
      const year = yearsOf(first.entry.id, b.setTexts.get(first.entry.id) ?? null).get(first.item.year);
      return year === undefined ? null : yearCopyNote(year);
    };
    /** A list's rows: each problem's name, those that would read the same told apart by where they are. */
    const refs = (ids: readonly string[]): ProblemRef[] => tellApart(ids.map(ref), problems);
    return { now, concepts, problems, sources, credits, done, named, mastery, ref, refs, setView, bookRef, placeOf, copyNote };
  };
  type Look = ReturnType<typeof lookups>;

  /**
   * A fun track's topics as sent: with every group's problems while that stays small, else counts
   * only (the page reads a group's problems when it is opened), so a big track's answer does not grow.
   */
  const topicViews = (t: Track, look: Look): { topics?: TopicGroupView[]; topicless?: TopiclessView } => {
    if (t.topics === undefined) return {};
    const full = (ids: readonly string[]) => ({ count: ids.length, done: ids.filter((x) => look.done.has(x)).length, problems: look.refs(ids) });
    const topics: TopicGroupView[] = t.topics.map((g) => ({ concept: look.named(g.concept), topic: g.topic, ...full(g.problems) }));
    const topicless: TopiclessView = full(t.topicless ?? []);
    const bytes = new TextEncoder().encode(JSON.stringify({ topics, topicless })).length;
    if (bytes <= (deps.topicsInlineBytes ?? TOPICS_INLINE_BYTES)) return { topics, topicless };
    const counted = <T extends { problems?: ProblemRef[] }>({ problems: _, ...rest }: T): Omit<T, "problems"> => rest;
    return { topics: topics.map(counted), topicless: counted(topicless) };
  };

  /** The credits of the books a track's ideas come from, each once, in the order first met. */
  const trackCredits = (t: Track, look: Look): { credits?: CreditView[] } => {
    const out = new Map<string, CreditView>();
    for (const u of t.units) for (const id of u.concepts) for (const s of look.concepts.get(id)?.spans ?? []) {
      const c = look.credits.get(s.source);
      if (c !== undefined && !out.has(s.source)) out.set(s.source, c);
    }
    return out.size === 0 ? {} : { credits: [...out.values()] };
  };

  /** A unit's rows: its problems, readings and ties, and the note when its contest year is not whole in his copy. */
  const unitRows = (look: Look) => (u: Track["units"][number]): { problems: ProblemRef[]; readings: BookRef[]; ties?: Named[]; copyNote?: string } => {
    const note = look.copyNote(u.problems);
    return {
      problems: look.refs(workableIds(u.problems, look.problems)),
      readings: u.readings.map((x) => look.bookRef(x.source, x.chapter, x.section)),
      ...(u.ties !== undefined && u.ties.length > 0 ? { ties: u.ties.map(look.named) } : {}),
      ...(note !== null ? { copyNote: note } : {}),
    };
  };

  /** A set problem's place for its trail: its fun track and the unit (contest and year) that holds it. */
  const placeOfSet = (b: Built, id: string): { place?: { track: string; trackName: string; unit: number; unitTitle: string } } => {
    for (const t of b.tracks ?? []) {
      const unit = t.units.findIndex((u) => u.problems.includes(id));
      if (unit >= 0) return { place: { track: t.id, trackName: t.name, unit, unitTitle: t.units[unit]!.title } };
    }
    return {};
  };

  /** "Continue" on a track: the first idea not yet known, else the first problem not done; null when all are. */
  const trackNext = (t: Track, look: Look): TrackNext | null => {
    for (const u of t.units) for (const c of u.concepts) if (look.mastery(c).state !== "mastered") return { kind: "concept", id: c, title: look.named(c).title };
    for (const u of t.units) for (const x of workableIds(u.problems, look.problems)) if (!look.done.has(x)) return { kind: "problem", id: x, title: look.ref(x).title };
    return null;
  };

  const trackConcepts = (t: Track): string[] => [...new Set(t.units.flatMap((u) => u.concepts))];
  const trackProgress = (t: Track, look: Look): { concepts: number; mastered: number; progress: number } => {
    const cs = trackConcepts(t);
    const mastered = cs.filter((c) => look.mastery(c).state === "mastered").length;
    if (cs.length > 0) return { concepts: cs.length, mastered, progress: mastered / cs.length };
    const ps = [...new Set(t.units.flatMap((u) => u.problems))];
    return { concepts: 0, mastered: 0, progress: ps.length === 0 ? 0 : ps.filter((x) => look.done.has(x)).length / ps.length };
  };

  const dueReviews = (graph: Graph, p: Progress, look: Look) =>
    [...p.reviews]
      .filter(([id, h]) => look.concepts.has(id) && h.length > 0)
      .map(([id]) => ({ id, title: look.named(id).title, due: look.mastery(id).due! }))
      .filter((r) => r.due <= look.now)
      .sort((a, b) => a.due - b.due || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const nextThing = (b: Built, graph: Graph, p: Progress, look: Look): NextThing | null => {
    const due = dueReviews(graph, p, look)[0];
    if (due !== undefined) {
      const at = look.placeOf(due.id);
      return { kind: "review", id: due.id, title: due.title, track: at?.track.id ?? null, unit: at?.unit.id ?? null, why: "Due for review" };
    }
    if (b.tracks === null) {
      const mastered = graph.concepts.map((c) => c.id).filter((id) => look.mastery(id).state === "mastered");
      const first = frontier(graph, mastered)[0];
      return first === undefined ? null : { kind: "concept", id: first, title: look.named(first).title, track: null, unit: null, why: "Next in the course" };
    }
    const begun = (t: Track) => t.units.some((u) => u.concepts.some((c) => p.reviews.has(c)) || u.problems.some((x) => p.attempts.some((a) => a.problem === x)));
    const order = [...b.tracks.filter(begun), ...b.tracks.filter((t) => !begun(t))];
    for (const t of order)
      for (const u of t.units) {
        const c = u.concepts.find((id) => look.mastery(id).state !== "mastered");
        if (c !== undefined) return { kind: "concept", id: c, title: look.named(c).title, track: t.id, unit: u.id, why: "Next in " + t.name };
        const x = workableIds(u.problems, look.problems).find((id) => !look.done.has(id));
        if (x !== undefined) return { kind: "problem", id: x, title: look.ref(x).title, track: t.id, unit: u.id, why: "Next in " + t.name };
      }
    return null;
  };

  const ready = async (): Promise<{ b: Built; graph: Graph; p: Progress; look: Look } | { b: Built; graph: null }> => {
    const b = await deps.built();
    if (b.graph === null) return { b, graph: null };
    const p = await progress();
    return { b, graph: b.graph, p, look: lookups(b, b.graph, p) };
  };

  const answerProblem = async (graph: Graph, problem: Problem, answer: unknown, b: Built): Promise<AnswerReply> => {
    const verdict = await checkAnswer(problem, answer, deps.math ?? null);
    return inTurn(async () => {
      const before = await progress();
      const at = deps.now();
      let p = before;
      if (verdict.verdict !== "cannot-check") {
        const right = verdict.verdict === "right";
        const reviews = new Map([...before.reviews].map(([k, v]) => [k, [...v]]));
        for (const c of problem.concepts)
          for (const { conceptId, event } of reviewEvents(graph, { reviewed: c, grade: right ? 3 : 1, at })) reviews.set(conceptId, [...(reviews.get(conceptId) ?? []), event]);
        p = { reviews, attempts: [...before.attempts, { at, problem: problem.id, right }], hints: before.hints };
        await keep(p);
      }
      const look = lookups(b, graph, p);
      return {
        ...verdict,
        mastery: Object.fromEntries(problem.concepts.map((c) => [c, look.mastery(c)])),
        done: look.done.has(problem.id),
        next: nextThing(b, graph, p, look),
      };
    });
  };

  const review = (graph: Graph, concept: string, grade: GradeName, b: Built): Promise<AnswerReply> =>
    inTurn(async () => {
      const before = await progress();
      const reviews = new Map([...before.reviews].map(([k, v]) => [k, [...v]]));
      for (const { conceptId, event } of reviewEvents(graph, { reviewed: concept, grade: GRADES[grade] as Grade, at: deps.now() }))
        reviews.set(conceptId, [...(reviews.get(conceptId) ?? []), event]);
      const p: Progress = { ...before, reviews };
      await keep(p);
      const look = lookups(b, graph, p);
      return { verdict: grade === "again" ? "wrong" : "right", mastery: { [concept]: look.mastery(concept) }, next: nextThing(b, graph, p, look) };
    });

  /**
   * A game's answer graded by rule from the graph, never from a stored answer: what a concept
   * needs is its direct prerequisites, and a statement belongs to the concept whose one line it
   * is. Not kept.
   */
  const gradeGame = (graph: Graph, g: PlayGame, answer: unknown): { verdict: "right" | "wrong"; checked: "rule" } | null => {
    if (g.form === "what-does-this-need") {
      if (!isStrings(answer) || answer.length > MAX_LIST) return null;
      const given = new Set(answer);
      const needed = new Set(graph.edges.filter((e) => e.kind === "prereq" && e.to === g.concept && g.options.includes(e.from)).map((e) => e.from));
      return { verdict: given.size === needed.size && [...needed].every((a) => given.has(a)) ? "right" : "wrong", checked: "rule" };
    }
    if (g.form === "match-statement-to-name") {
      const n = g.statements.length;
      if (!Array.isArray(answer) || answer.length > MAX_LIST || !answer.every((x) => Array.isArray(x) && x.length === 2 && x.every((i) => Number.isSafeInteger(i) && i >= 0 && i < n))) return null;
      const pairs = answer as [number, number][];
      const belongs = (s: number, m: number): boolean => graph.concepts.some((c) => c.one_line === g.statements[s] && c.title === g.names[m]);
      const right = pairs.length === n && new Set(pairs.map((x) => x[0])).size === n && new Set(pairs.map((x) => x[1])).size === n && pairs.every(([s, m]) => belongs(s, m));
      return { verdict: right ? "right" : "wrong", checked: "rule" };
    }
    return null;
  };

  /** Each set's years as yearDamage reads them, kept while the set's parsed file is the same. */
  const yearCache = new WeakMap<ReadonlyMap<string, SetItem>, Map<number, YearDamage>>();
  const yearsOf = (_set: string, items: ReadonlyMap<string, SetItem> | null): Map<number, YearDamage> => {
    if (items === null) return new Map();
    let years = yearCache.get(items);
    if (years === undefined) {
      years = new Map(yearDamage([...items.values()]).map((y) => [y.year, y]));
      yearCache.set(items, years);
    }
    return years;
  };

  const notReady = { ok: false as const, status: 409 as const, error: "not-ready", message: COURSE_NOT_BUILT };
  const notFound = (what: string) => ({ ok: false as const, status: 404 as const, error: "not-found", message: "no " + what + " has this id" });
  const bad = (message: string) => ({ ok: false as const, status: 400 as const, error: "bad-request", message });

  return {
    built: () => deps.built(),
    async overview() {
      const r = await ready();
      const empty: CourseView = { ...head(r.b), books: r.b.books, tracks: [], waiting: 0, today: { next: null, reviews: [] }, games: [] };
      if (r.graph === null) return empty;
      const { b, graph, p, look } = r;
      return {
        ...empty,
        // Each book's credit, so a tutor's pointer to it can say it.
        books: b.books.map((x) => { const credit = look.credits.get(x.id); return credit === undefined ? x : { ...x, credit }; }),
        tracks: (b.tracks ?? []).map((t) => ({ id: t.id, group: t.group, name: t.name, units: t.units.length, ...trackProgress(t, look) })),
        today: { next: nextThing(b, graph, p, look), reviews: dueReviews(graph, p, look).slice(0, MAX_REVIEWS_LISTED) },
        waiting: b.waiting,
        games: gameKinds(b.games),
      };
    },
    async track(id) {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), track: null };
      const t = (r.b.tracks ?? []).find((x) => x.id === id);
      if (t === undefined) return null;
      const look = r.look;
      const closed: UnitView[] = t.units.map((u) => ({
        id: u.id,
        title: u.title,
        concepts: u.concepts.map((c) => ({ id: c, title: look.named(c).title, gist: look.concepts.get(c)!.one_line, mastery: look.mastery(c), ...(look.concepts.get(c)!.numbered === true ? { numbered: true } : {}) })),
        count: u.problems.length,
        done: u.problems.filter((x) => look.done.has(x)).length,
        ...(u.group !== undefined ? { group: u.group } : {}),
      }));
      // Start high and never slow: a big track's units go closed, their rows read when one opens. The rows
      // are made only while they still fit, so a big track never builds the rows it does not send.
      const budget = deps.unitsInlineBytes ?? UNITS_INLINE_BYTES;
      const size = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
      let bytes = size(closed);
      const rows = unitRows(look);
      const full: UnitView[] = [];
      for (const [i, u] of t.units.entries()) {
        if (bytes > budget) break;
        const own = rows(u);
        bytes += size(own);
        full.push({ ...closed[i]!, ...own });
      }
      const units = bytes <= budget ? full : closed;
      const progress = trackProgress(t, look);
      const allProblems = t.units.flatMap((u) => u.problems);
      const totals = { concepts: progress.concepts, mastered: progress.mastered, problems: new Set(allProblems).size, done: new Set(allProblems.filter((x) => look.done.has(x))).size };
      // By contest when its problems are an olympiad's: read from the set each names, never from its text.
      const contest = t.group === "fun" && allProblems.some((x) => { const set = look.problems.get(x)?.local?.set; return set !== undefined && r.b.sets.get(set)?.kind === "olympiad"; });
      return {
        ...head(r.b),
        track: { id: t.id, group: t.group, name: t.name, progress: progress.progress, units, totals, next: trackNext(t, look), ...(contest ? { contest: true } : {}), ...topicViews(t, look), ...trackCredits(t, look) },
      };
    },
    async unit(trackId, unitId) {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), unit: null };
      const u = (r.b.tracks ?? []).find((x) => x.id === trackId)?.units.find((x) => x.id === unitId);
      if (u === undefined) return null;
      const own = unitRows(r.look)(u);
      return { ...head(r.b), unit: { problems: own.problems, readings: own.readings, ...(own.ties !== undefined ? { ties: own.ties } : {}), ...(own.copyNote !== undefined ? { copyNote: own.copyNote } : {}) } };
    },
    async topic(trackId, concept) {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), problems: null };
      const t = (r.b.tracks ?? []).find((x) => x.id === trackId);
      if (t === undefined || t.topics === undefined) return null;
      const ids = concept === null ? (t.topicless ?? []) : t.topics.find((g) => g.concept === concept)?.problems;
      return ids === undefined ? null : { ...head(r.b), problems: r.look.refs(ids) };
    },
    async concept(id) {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), concept: null };
      const c = r.look.concepts.get(id);
      if (c === undefined) return null;
      const { graph, look } = r;
      // The topics' own list is no book of his: a topic node is in his books only where a book holds it.
      const books = [...new Map(c.spans.filter((s: Span) => s.source !== TOPICS_SOURCE.id).map((s: Span) => { const x = look.bookRef(s.source, s.chapter, s.section, true); return [JSON.stringify(x), x] as const; })).values()];
      const at = look.placeOf(id);
      const edges = (dir: "from" | "to") => [...new Set(graph.edges.filter((e) => e.kind === "prereq" && e[dir === "from" ? "to" : "from"] === id).map((e) => e[dir]))].map(look.named);
      return {
        ...head(r.b),
        concept: {
          id, title: c.title, kind: c.kind, gist: c.one_line, summary: c.short, deep: c.deep.map((b) => sentBlock(b)), books,
          needs: edges("from"), opens: edges("to"),
          problems: look.refs(workableFirst(graph.problems.filter((x) => x.concepts.includes(id))).map((x) => x.id)),
          mastery: look.mastery(id),
          track: at === null ? null : { id: at.track.id, unit: at.unit.id },
        },
      };
    },
    async graph() {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), nodes: [], edges: [] };
      const { graph, look } = r;
      const ids = new Set(graph.concepts.map((c) => c.id));
      return {
        ...head(r.b),
        nodes: graph.concepts.map((c) => ({ id: c.id, title: c.title, gist: c.one_line, state: look.mastery(c.id).state, track: look.placeOf(c.id)?.track.id ?? null, ...(c.numbered === true ? { numbered: true } : {}) })),
        edges: graph.edges
          .filter((e) => (MAP_EDGE_KINDS as readonly string[]).includes(e.kind) && ids.has(e.from) && ids.has(e.to))
          .map((e) => ({ from: e.from, to: e.to, kind: e.kind as MapEdgeKind })),
      };
    },
    async problem(id) {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), problem: null };
      const x = r.look.problems.get(id);
      if (x === undefined) return null;
      const a = x.answer;
      const set = r.look.setView(x);
      // In the book's own words: the page's credit line names the book once, so the statement's attribution goes.
      const quoted = set === null && x.span !== undefined ? quotedStatement(x, r.look.sources.get(x.span.source)) : null;
      const fig = await figureLookup(deps.figures, x.span?.source);
      const sent = (b: Block): CourseBlock => sentBlock(b, fig);
      return {
        ...head(r.b),
        problem: {
          id, title: r.look.ref(id).title, statement: set?.statement ?? (quoted?.statement ?? x.statement).map(sent), concepts: x.concepts.map(r.look.named), difficulty: x.difficulty,
          answer: a.kind === "choice" ? { kind: a.kind, options: a.options.map((o) => ({ id: o.id, blocks: o.blocks.map(sent) })) } : { kind: a.kind },
          hintCount: x.hints.length,
          book: x.span === undefined ? null : r.look.bookRef(x.span.source, x.span.chapter, x.span.section, set === null),
          ...(quoted !== null ? { quoted: { where: quoted.where } } : {}),
          ...(x.item?.figure === true ? { figure: true } : {}),
          ...(x.item?.context !== undefined ? { context: { label: x.item.context.label, statement: [{ kind: "text" as const, text: x.item.context.text }] } } : {}),
          done: r.look.done.has(id),
          tries: r.p.attempts.filter((t) => t.problem === id).length,
          ...(set !== null ? { from: set.from } : {}),
          ...(set !== null ? placeOfSet(r.b, id) : {}),
        },
      };
    },
    async game(id) {
      const r = await ready();
      if (r.graph === null) return { ...head(r.b), game: null, next: null };
      const g = r.b.games.find((x) => x.id === id);
      if (g === undefined) return null;
      const same = r.b.games.filter((x) => x.form === g.form);
      // A puzzle or olympiad game shows its problem's real statement, read from his own copy as the problem page reads it.
      const setOf = (id: string): { statement?: CourseBlock[]; from?: SetSource } => {
        const x = r.look.problems.get(id);
        const s = x === undefined ? null : r.look.setView(x);
        return s === null ? {} : { statement: s.statement, from: s.from };
      };
      const after = same[(same.indexOf(g) + 1) % same.length]!;
      const look = r.look;
      let game: GameBody;
      switch (g.form) {
        case "what-does-this-need": game = { form: g.form, id: g.id, concept: look.named(g.concept), options: g.options.map(look.named) }; break;
        case "match-statement-to-name": game = { form: g.form, id: g.id, statements: [...g.statements], names: [...g.names] }; break;
        case "daily-puzzle": game = { form: g.form, id: g.id, day: g.day, problem: look.ref(g.problem), ...setOf(g.problem) }; break;
        case "olympiad-of-the-week": game = { form: g.form, id: g.id, week: g.week, problem: look.ref(g.problem), hintCount: g.hints.length, ...setOf(g.problem) }; break;
      }
      return { ...head(r.b), game, next: after.id === g.id ? null : after.id };
    },
    async answer(input) {
      const b = await deps.built();
      const graph = b.graph;
      if (graph === null) return notReady;
      if ("grade" in input) {
        if (!graph.concepts.some((c) => c.id === input.concept)) return notFound("concept");
        return { ok: true, value: await review(graph, input.concept, input.grade, b) };
      }
      if ("problem" in input) {
        const x = graph.problems.find((q) => q.id === input.problem);
        if (x === undefined) return notFound("problem");
        if (typeof input.answer === "string" && input.answer.length > MAX_ANSWER) return bad("an answer is at most " + MAX_ANSWER + " characters");
        return { ok: true, value: await answerProblem(graph, x, input.answer, b) };
      }
      const g = b.games.find((x) => x.id === input.game);
      if (g === undefined) return notFound("game");
      if (g.form === "daily-puzzle" || g.form === "olympiad-of-the-week") return bad("answer this game's problem with { problem, answer }");
      const graded = gradeGame(graph, g, input.answer);
      if (graded === null) return bad("this answer does not fit the game");
      const p = await progress();
      return { ok: true, value: { ...graded, mastery: {}, next: nextThing(b, graph, p, lookups(b, graph, p)) } };
    },
    async hint(input) {
      const b = await deps.built();
      if (b.graph === null) return notReady;
      if ("game" in input) {
        const g = b.games.find((x) => x.id === input.game);
        if (g === undefined) return notFound("game");
        if (g.form !== "olympiad-of-the-week") return bad("only an olympiad game has hints");
        const h = g.hints[input.n];
        if (h === undefined) return { ok: false, status: 404, error: "not-found", message: "this game has " + g.hints.length + " hint(s)" };
        return { ok: true, value: { n: input.n, hint: [{ kind: "text", text: h }], hintCount: g.hints.length } };
      }
      const x = b.graph.problems.find((q) => q.id === input.problem);
      if (x === undefined) return notFound("problem");
      const h = x.hints[input.n];
      if (h === undefined) return { ok: false, status: 404, error: "not-found", message: "this problem has " + x.hints.length + " hint(s)" };
      await inTurn(async () => {
        const before = await progress();
        if ((before.hints[x.id] ?? 0) >= input.n + 1) return;
        await keep({ ...before, hints: { ...before.hints, [x.id]: input.n + 1 } });
      });
      const fig = await figureLookup(deps.figures, x.span?.source);
      return { ok: true, value: { n: input.n, hint: h.map((b) => sentBlock(b, fig)), hintCount: x.hints.length } };
    },
    async strengths() {
      const p = await progress();
      const now = deps.now();
      return Object.fromEntries([...p.reviews.keys()].map((id) => [id, masteryOf(p, id, now).strength]));
    },
  };
}

// ---- The routes ----

export function isCoursePath(path: string): boolean {
  return path === API_COURSE || path.startsWith(API_COURSE + "/");
}

/** The methods a course path takes. */
export function courseMethods(path: string): readonly string[] {
  return path === API_COURSE_ANSWER || path === API_COURSE_HINT || path === API_COURSE_LEAN ? ["POST"] : ["GET"];
}

export interface CourseApi {
  /** null when the path is not one of these. */
  get(path: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
}

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

/** The id after a prefix, URI-decoded; null when empty, nested or not decodable. */
function idAfter(path: string, prefix: string): string | null {
  const rest = path.slice(prefix.length);
  if (rest === "" || rest.includes("/")) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

/** The track and the concept after API_COURSE_TOPIC, each URI-encoded; concept null for the topicless. */
function topicParts(path: string, prefix = API_COURSE_TOPIC): { track: string; concept: string | null } | null {
  const parts = path.slice(prefix.length).split("/");
  if (parts.length > 2 || parts.some((p) => p === "")) return null;
  try {
    const [track, concept] = parts.map(decodeURIComponent);
    return { track: track!, concept: concept ?? null };
  } catch {
    return null;
  }
}

/** Checks a typed claim with Lean; given by the server, which holds the reader and the math service. */
export type CheckClaim = (text: string) => Promise<{ readonly ok: true; readonly latex: string; readonly lean: unknown; readonly note?: string } | { readonly ok: false; readonly error: string }>;

export function createCourseApi(course: Course, options: { readonly checkClaim?: CheckClaim; readonly figures?: FigureShelf } = {}): CourseApi {
  const guarded = async (work: () => Promise<Response | null>): Promise<Response | null> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof CourseStoreError) return refuse(500, "store", e.message);
      if (e instanceof CourseFullError) return refuse(507, "full", e.message);
      throw e;
    }
  };
  const byId = async <T>(path: string, prefix: string, what: string, read: (id: string) => Promise<T | null>): Promise<Response> => {
    const id = idAfter(path, prefix);
    const found = id === null ? null : await read(id);
    return found === null ? refuse(404, "not-found", "no " + what + " has this id") : json(200, found);
  };
  const written = <T>(r: WriteResult<T>): Response => (r.ok ? json(200, r.value) : refuse(r.status, r.error, r.message));
  const n0 = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

  return {
    get: (path) =>
      guarded(async () => {
        if (!isCoursePath(path) || courseMethods(path)[0] !== "GET") return null;
        if (path === API_COURSE) return json(200, await course.overview());
        if (path === API_COURSE_GRAPH) return json(200, await course.graph());
        if (path.startsWith(API_COURSE_FIGURE)) return await figureResponse(options.figures, path);
        if (path.startsWith(API_COURSE_TRACK)) return byId(path, API_COURSE_TRACK, "track", (id) => course.track(id));
        if (path.startsWith(API_COURSE_CONCEPT)) return byId(path, API_COURSE_CONCEPT, "concept", (id) => course.concept(id));
        if (path.startsWith(API_COURSE_PROBLEM)) return byId(path, API_COURSE_PROBLEM, "problem", (id) => course.problem(id));
        if (path.startsWith(API_COURSE_GAME)) return byId(path, API_COURSE_GAME, "game", (id) => course.game(id));
        if (path.startsWith(API_COURSE_UNIT)) {
          const parts = topicParts(path, API_COURSE_UNIT);
          const found = parts === null || parts.concept === null ? null : await course.unit(parts.track, parts.concept);
          return found === null ? refuse(404, "not-found", "no unit has this id") : json(200, found);
        }
        if (path.startsWith(API_COURSE_TOPIC)) {
          const parts = topicParts(path);
          const found = parts === null ? null : await course.topic(parts.track, parts.concept);
          return found === null ? refuse(404, "not-found", "no topic group has this id") : json(200, found);
        }
        return refuse(404, "not-found", "not found");
      }),
    post: (path, raw) =>
      guarded(async () => {
        if (path !== API_COURSE_ANSWER && path !== API_COURSE_HINT && path !== API_COURSE_LEAN) return null;
        const body = parseJson(raw);
        if (!isRecord(body)) return refuse(400, "bad-request", "send a JSON object");
        if (path === API_COURSE_LEAN) {
          // Proof practice: the learner's own claim, checked by Lean; only a problem whose answer is a proof offers it.
          if (!isString(body.problem) || body.problem === "") return refuse(400, "bad-request", "name the problem");
          if (!isString(body.statement) || body.statement.trim() === "" || body.statement.length > 2000) return refuse(400, "bad-request", "statement must be 1 to 2000 characters");
          for (const k of Object.keys(body)) if (k !== "problem" && k !== "statement") return refuse(400, "bad-request", "unknown field " + k);
          const p = (await course.problem(body.problem))?.problem ?? null;
          if (p === null) return refuse(404, "not-found", "no problem has this id");
          if (p.answer.kind !== "proof") return refuse(409, "not-a-proof", "this problem's answer is not a proof");
          if (options.checkClaim === undefined) return refuse(503, "no-math", "this server has no math service");
          const out = await options.checkClaim(body.statement);
          return out.ok ? json(200, { latex: out.latex, lean: out.lean, ...(out.note !== undefined ? { note: out.note } : {}) }) : refuse(422, "not-read", out.error);
        }
        const keys = ["problem", "concept", "game"].filter((k) => k in body);
        if (keys.length !== 1 || !isString(body[keys[0]!]) || (body[keys[0]!] as string) === "") return refuse(400, "bad-request", "name exactly one of problem, concept or game");
        if (path === API_COURSE_HINT) {
          if (keys[0] === "concept") return refuse(400, "bad-request", "a hint is for a problem or a game");
          if (!n0(body.n)) return refuse(400, "bad-request", "n must be a whole number from 0");
          return written(await course.hint(keys[0] === "game" ? { game: body.game as string, n: body.n } : { problem: body.problem as string, n: body.n }));
        }
        if (keys[0] === "concept") {
          if (!isGradeName(body.grade)) return refuse(400, "bad-request", 'grade must be "again", "hard", "good" or "easy"');
          return written(await course.answer({ concept: body.concept as string, grade: body.grade }));
        }
        if (!("answer" in body)) return refuse(400, "bad-request", "send the answer");
        return written(await course.answer(keys[0] === "game" ? { game: body.game as string, answer: body.answer } : { problem: body.problem as string, answer: body.answer }));
      }),
  };
}
