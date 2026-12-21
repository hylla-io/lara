import { join } from "node:path";
import { type Graph, LICENCES, type Source, toJson } from "karta";
import { isModelError, type Model, type Request } from "uttag";
import { addUsage, type Usage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { joinLibrary } from "../library-join.ts";
import { mergeLibrary } from "../library-merge.ts";
import { addBook, loadLibrary, saveLibrary } from "../library.ts";
import type { StateStore } from "../state.ts";
import type { Book } from "../types.ts";
import { type Curriculum, LEARNER_TRACKS, planCurriculum, type TrackSpec } from "./curriculum.ts";
import { type Games, generateGames } from "./games.ts";
import { heldJoinRule } from "./held-joins.ts";
import { type LoadDeps, loadText, TEXT_FORMATS, type TextFormat } from "./loaders.ts";
import { buildBookGraph, type Held } from "./pieces.ts";
import { ingestProblemSets, parseProblemSet, type ProblemSet, SET_KINDS, type SetKind, setProblemId } from "./problem-sets.ts";
import { retagProblemSets } from "./retag.ts";
import { repairStatements, type StatementsOwed } from "./statements.ts";
import { answersOfCallLog, type Tidied, tidyConcepts } from "./titles.ts";
import { readItemsFile, type SourceItemsFile } from "../openstax/source-items.ts";
import { applySourceStatements } from "../openstax/statements-from-source.ts";
import { bookProblems, releaseHeld } from "../openstax/book-problems.ts";
import { creditGraph, loadedCredits } from "./credit.ts";

const parseJson = (text: string | null): unknown => {
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One book of a course file: its text file (relative to the course folder) and its source record. */
export interface CourseBookEntry {
  file: string;
  format?: TextFormat;
  source: Source;
  /** The track the book belongs to (a track id); without it stage D reads the track from the book's title. */
  track?: string;
  /**
   * An items file written from the book's structured source (lara-bok openstax convert), relative
   * to the course folder: a problem whose statement only names its exercise is posed in the book's
   * own words, by rule, with no call (openstax/statements-from-source.ts). The book must be marked
   * redistributable under a licence that allows it.
   */
  statementsFrom?: string;
}

export interface CourseSetEntry {
  file: string;
  format?: TextFormat;
  source: Source;
  collection: string;
  kind: SetKind;
  link?: string;
}

/** course.json in a course folder: what a person lists to build a course from. */
export interface CourseFile {
  format: "lara-bok-course";
  version: 1;
  books: CourseBookEntry[];
  problemSets: CourseSetEntry[];
  /**
   * Join a held "same" verdict by rule, with no call (held-joins.ts): one name, one kind, and shared
   * mathematics or one family of subjects. Off unless set: the joins change the merged graph, so
   * the stages after the join ask again for what they touch; the plan counts those calls.
   */
  joinHeldByRule?: boolean;
}

export interface LoadedCourse {
  books: Book[];
  sets: ProblemSet[];
  /** The track course.json names for a book, by source id. */
  bookTracks?: ReadonlyMap<string, string>;
  /** course.json's joinHeldByRule. */
  joinHeldByRule?: boolean;
  /** The items files of course.json's statementsFrom, by source id. */
  sourceItems?: ReadonlyMap<string, SourceItemsFile>;
}

export function courseFile(dir: string): string {
  return join(dir, "course.json");
}

function isSource(v: unknown): v is Source {
  const s = v as Partial<Source> | null;
  return s !== null && typeof s === "object" && typeof s.id === "string" && s.id.trim() !== "" && typeof s.title === "string"
    && Array.isArray(s.authors) && s.authors.every((a) => typeof a === "string") && (LICENCES as readonly unknown[]).includes(s.licence)
    && typeof s.redistributable === "boolean";
}

/** Reads course.json; every fault is named, so a person can fix the file. */
export function readCourseFile(text: string): CourseFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("lara-bok: course.json is not JSON");
  }
  const o = v as Partial<CourseFile> | null;
  const faults: string[] = [];
  if (o === null || typeof o !== "object" || o.format !== "lara-bok-course" || o.version !== 1) faults.push('format must be "lara-bok-course" and version 1');
  const books = Array.isArray(o?.books) ? o.books : (faults.push("books must be a list"), []);
  const sets = Array.isArray(o?.problemSets) ? o.problemSets : (faults.push("problemSets must be a list"), []);
  const format = (f: unknown): boolean => f === undefined || (TEXT_FORMATS as readonly unknown[]).includes(f);
  books.forEach((b, i) => {
    if (typeof b?.file !== "string" || !format(b.format) || !isSource(b.source)) faults.push("books[" + i + "] needs file, a source (id, title, authors, licence, redistributable) and a known format");
    else if (b.track !== undefined && !LEARNER_TRACKS.some((t) => t.id === b.track && t.sets === undefined))
      faults.push("books[" + i + "]: track must be one of " + LEARNER_TRACKS.filter((t) => t.sets === undefined).map((t) => t.id).join(", "));
    else if (b.statementsFrom !== undefined && typeof b.statementsFrom !== "string") faults.push("books[" + i + "]: statementsFrom must be a path");
  });
  sets.forEach((s, i) => {
    if (typeof s?.file !== "string" || !format(s.format) || !isSource(s.source) || typeof s.collection !== "string" || !(SET_KINDS as readonly unknown[]).includes(s.kind)
      || (s.link !== undefined && typeof s.link !== "string"))
      faults.push("problemSets[" + i + "] needs file, source, collection and kind (" + SET_KINDS.join(" or ") + ")");
  });
  if (o?.joinHeldByRule !== undefined && typeof o.joinHeldByRule !== "boolean") faults.push("joinHeldByRule must be true or false");
  const ids = [...books, ...sets].map((x) => (isSource(x?.source) ? x.source.id : ""));
  const twice = ids.filter((id, i) => id !== "" && ids.indexOf(id) !== i);
  if (twice.length > 0) faults.push("source ids must differ; given twice: " + [...new Set(twice)].join(", "));
  if (faults.length > 0) throw new Error("lara-bok: course.json: " + faults.join("; "));
  return o as CourseFile;
}

/** The course's books and sets, read through the loaders. */
export async function loadCourse(dir: string, deps: LoadDeps): Promise<LoadedCourse> {
  const file = readCourseFile(await deps.readText(courseFile(dir)));
  const books: Book[] = [];
  const bookTracks = new Map<string, string>();
  const sourceItems = new Map<string, SourceItemsFile>();
  for (const b of file.books) {
    books.push({ source: b.source, text: await loadText(join(dir, b.file), deps, b.format) });
    if (b.track !== undefined) bookTracks.set(b.source.id, b.track);
    if (b.statementsFrom !== undefined) sourceItems.set(b.source.id, readItemsFile(await deps.readText(join(dir, b.statementsFrom)), b.statementsFrom));
  }
  const sets: ProblemSet[] = [];
  for (const s of file.problemSets) {
    const items = parseProblemSet(await loadText(join(dir, s.file), deps, s.format));
    sets.push({ source: s.source, collection: s.collection, kind: s.kind, ...(s.link !== undefined ? { link: s.link } : {}), file: s.file, items });
  }
  return {
    books, sets, ...(bookTracks.size > 0 ? { bookTracks } : {}), ...(file.joinHeldByRule === true ? { joinHeldByRule: true } : {}), ...(sourceItems.size > 0 ? { sourceItems } : {}),
  };
}

/** Where each part of a course run lives inside the course folder. */
export function courseFiles(dir: string) {
  return {
    savantCalls: (book: string) => join(dir, "jobs", book, "savant-calls.jsonl"),
    sonnetCalls: (book: string) => join(dir, "jobs", book, "sonnet-calls.jsonl"),
    /** The statement repair's two logs: their own, so the logs of stages A and B replay as they are. */
    statementsSavantCalls: (book: string) => join(dir, "jobs", book, "statements-savant-calls.jsonl"),
    statementsSonnetCalls: (book: string) => join(dir, "jobs", book, "statements-sonnet-calls.jsonl"),
    /** The repair's second pass, by section: its own two logs, so the first pass's replay as they are. */
    statementsSectionsSavantCalls: (book: string) => join(dir, "jobs", book, "statements-sections-savant-calls.jsonl"),
    statementsSectionsSonnetCalls: (book: string) => join(dir, "jobs", book, "statements-sections-sonnet-calls.jsonl"),
    bookGraph: (book: string) => join(dir, "books", book + ".json"),
    setsCalls: join(dir, "jobs", "sets-calls.jsonl"),
    /** The second tagging pass, with the topics: its own log, so the first pass's log stays as it is. */
    retagCalls: join(dir, "jobs", "retag-calls.jsonl"),
    /** Stage D's calls, one per part of a track. The single-call curriculum of before wrote jobs/curriculum-calls.jsonl, left as it is. */
    curriculumCalls: join(dir, "jobs", "curriculum-units-calls.jsonl"),
    gamesCalls: join(dir, "jobs", "games-calls.jsonl"),
    merged: join(dir, "merged.json"),
    graph: join(dir, "course-graph.json"),
    curriculum: join(dir, "curriculum.json"),
    games: join(dir, "games.json"),
    held: join(dir, "held.json"),
    /** Savant's real spend. */
    ledger: join(dir, "course-ledger.jsonl"),
    /** Sonnet's notional spend: it runs on a Claude Code subscription. */
    sonnetLedger: join(dir, "course-sonnet-ledger.jsonl"),
  };
}

export interface RunCourseOptions {
  dir: string;
  course: LoadedCourse;
  savant: Model;
  sonnet: Model;
  store: StateStore;
  tracks?: readonly TrackSpec[];
  maxRounds?: number;
  maxQuestions?: number;
  days?: number;
  weeks?: number;
  /** The most chapters a book's outline may list; more stops the run. */
  maxChapters?: number;
  estimateSavantUsd?: (request: Request) => number;
  estimateSonnetUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  onStage?: (line: string) => void;
  /** "D": skip stages A to C and build on the library as the last run left it (library.json), merged again by rule. */
  from?: "D";
  /**
   * Ask the statement repair's calls (course run --repair-statements): for each chapter holding
   * problems that only name their exercise, one Savant question and a Sonnet rewrite a batch.
   * Without it the repair asks nothing and replays only what its logs hold.
   */
  repairStatements?: boolean;
}

export interface CourseResult {
  books: { id: string; graph: Graph; questions: number }[];
  /** The library's books joined (stage C) with the problem sets added. */
  graph: Graph;
  /** graph with the curriculum's lessons and tours; graph alone when the curriculum is held. */
  courseGraph: Graph;
  curriculum: Curriculum | null;
  games: Games;
  held: Held[];
  untagged: { source: string; name: string; why: string }[];
  /** Books stopped by a call that could not reach its endpoint; their finished answers stay in their call logs. */
  stopped: { id: string; title: string; reason: string }[];
  /** The statement repair of each book read: what its logs did not answer when it began (the plan's count). */
  statements: StatementsOwed[];
  usage: { savant: Usage; sonnet: Usage };
}

/**
 * The whole course pipeline, every model passed in. A: Savant reads each book whole (a cached
 * prefix). B: Sonnet turns its answers into checked karta pieces, asking the book when unsure.
 * C: the library join across books. Then the problem sets, D: the curriculum, E: the games.
 * Every call goes through a call log in the course folder, so a stopped run goes on without
 * paying again, and every output is written there.
 */
export async function runCourse(o: RunCourseOptions): Promise<CourseResult> {
  const files = courseFiles(o.dir);
  const say = o.onStage ?? (() => {});
  const savantUsage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const sonnetUsage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const add = (into: Usage, u: Usage): void => {
    addUsage(into, { requests: u.calls, inputTokens: u.inputTokens, outputTokens: u.outputTokens });
  };
  const common = {
    store: o.store, ...(o.retryLost !== undefined ? { retryLost: o.retryLost } : {}), ...(o.onLost ? { onLost: o.onLost } : {}),
  };
  const sonnetCost = o.estimateSonnetUsd ? { estimateUsd: o.estimateSonnetUsd } : {};
  const held: Held[] = [];
  const books: CourseResult["books"] = [];
  const stopped: CourseResult["stopped"] = [];
  const owedStatements: StatementsOwed[] = [];
  let library = await loadLibrary(o.store, o.dir);
  let joinedLibrary: typeof library;
  if (o.from === "D") {
    if (library.books.length === 0) throw new Error("lara-bok: --from D builds on the library of an earlier run, and " + o.dir + "/library.json holds no book");
    const inLibrary = new Set(library.books.map((b) => b.source.id));
    const missing = o.course.books.filter((b) => !inLibrary.has(b.source.id)).map((b) => b.source.title);
    say("Stages A to C skipped (--from D): the library as the last run left it, " + library.books.length + " books" + (missing.length > 0 ? "; not in it, so not in this course: " + missing.join(", ") : ""));
    // The held pieces of stages A and B stay in held.json: this run does not see them again.
    const before = parseJson(await o.store.read(files.held));
    if (isRecord(before) && Array.isArray(before.held)) held.push(...(before.held as Held[]).filter((h) => h.stage === "B"));
    joinedLibrary = library;
  } else {
    for (const book of o.course.books) {
      say("Stages A and B: " + book.source.title);
      let r: Awaited<ReturnType<typeof buildBookGraph>>;
      let fixed: Awaited<ReturnType<typeof repairStatements>>;
      try {
        r = await buildBookGraph({
          ...common, book, savant: o.savant, sonnet: o.sonnet, savantCalls: files.savantCalls(book.source.id), sonnetCalls: files.sonnetCalls(book.source.id),
          ...(o.maxRounds !== undefined ? { maxRounds: o.maxRounds } : {}), ...(o.maxQuestions !== undefined ? { maxQuestions: o.maxQuestions } : {}),
          ...(o.maxChapters !== undefined ? { maxChapters: o.maxChapters } : {}),
          ...(o.estimateSavantUsd ? { estimateSavantUsd: o.estimateSavantUsd } : {}), ...(o.estimateSonnetUsd ? { estimateSonnetUsd: o.estimateSonnetUsd } : {}),
        });
        // After stage B, before the book joins the library: only statements change, so the join and every later stage replay as they are.
        fixed = await repairStatements({
          ...common, book, graph: r.graph, chapters: r.chapters, savant: o.savant, sonnet: o.sonnet, ask: o.repairStatements === true,
          savantCalls: files.statementsSavantCalls(book.source.id), sonnetCalls: files.statementsSonnetCalls(book.source.id),
          sectionSavantCalls: files.statementsSectionsSavantCalls(book.source.id), sectionSonnetCalls: files.statementsSectionsSonnetCalls(book.source.id),
          ...(o.estimateSavantUsd ? { estimateSavantUsd: o.estimateSavantUsd } : {}), ...(o.estimateSonnetUsd ? { estimateSonnetUsd: o.estimateSonnetUsd } : {}),
        });
      } catch (e) {
        // One call that could not be reached, after its retries, stops only its book: the answers it has are kept.
        if (!isModelError(e, "unreachable")) throw e;
        stopped.push({ id: book.source.id, title: book.source.title, reason: e.message });
        say("Stopped " + book.source.title + ": " + e.message + ". Its finished answers are kept; going on to the next book.");
        continue;
      }
      add(savantUsage, r.usage.savant);
      add(sonnetUsage, r.usage.sonnet);
      add(savantUsage, fixed.usage.savant);
      add(sonnetUsage, fixed.usage.sonnet);
      // Problems that still only name their exercise, posed in the book's own words from its structured source: by rule, no call.
      const items = o.course.sourceItems?.get(book.source.id);
      if (items !== undefined) {
        const s = applySourceStatements(fixed.graph, book.source, items, fixed.held);
        fixed = { ...fixed, graph: s.graph, held: s.held };
        say("Statements from the book's source: " + s.result.sourced.length + " of " + s.result.thin + " problems that only named their exercise posed in the book's own words, with its attribution"
          + (s.result.unresolved.length > 0 ? "; " + s.result.unresolved.length + " keep their old text (held.json)" : ""));
      }
      held.push(...r.held, ...fixed.held);
      owedStatements.push(fixed.owed);
      if (fixed.found > 0 && (o.repairStatements === true || fixed.rewritten > 0))
        say("Statements: " + fixed.rewritten + " of " + fixed.found + " problems that only named their exercise were posed again from the book" + (fixed.held.length > 0 ? "; " + fixed.held.length + " keep their old text (held.json)" : ""));
      await o.store.write(files.bookGraph(book.source.id), toJson(fixed.graph));
      books.push({ id: book.source.id, graph: fixed.graph, questions: r.questions });
      library = addBook(library, fixed.graph, { replace: true });
    }
    if (books.length === 0 && stopped.length > 0) {
      throw new Error("lara-bok: every book stopped on a call that could not reach its endpoint (" + stopped.map((s) => s.title).join(", ") + "); their finished answers are kept. Run again with --retry-lost to ask those calls again.");
    }
    if (books.length === 0) throw new Error("lara-bok: the course lists no book");
    await saveLibrary(o.store, o.dir, library);
    say("Stage C: the library join");
    const joined = await joinLibrary({ ...common, ...sonnetCost, library, dir: o.dir, model: o.sonnet });
    add(sonnetUsage, joined.usage);
    joinedLibrary = joined.library;
  }
  // With course.json's joinHeldByRule, a held "same" verdict of two concepts with one name, one kind and shared mathematics (or one family of subjects) is joined by rule, with no call.
  const titles = new Map(joinedLibrary.books.map((b) => [b.source.id, b.source.title]));
  const merged = mergeLibrary(joinedLibrary, o.course.joinHeldByRule === true ? heldJoinRule(o.tracks ?? LEARNER_TRACKS, titles, o.course.bookTracks) : {});
  for (const r of merged.refused) held.push({ stage: "C", what: "join decision " + r.decision, faults: r.faults });
  const ruled = new Set(merged.ruled.map((r) => r.decision));
  for (const d of joinedLibrary.decisions) if (d.held !== undefined && !ruled.has(d.id)) held.push({ stage: "C", what: "join decision " + d.id, faults: [d.held] });
  if (merged.ruled.length > 0) say("Joins by rule: " + merged.ruled.length + " held \"same\" verdicts of concepts with one name and kind and shared mathematics, or books of one family, joined with no call");
  await o.store.write(files.merged, toJson(merged.graph));

  say("Problem sets");
  const sets = await ingestProblemSets({
    ...common, ...sonnetCost, graph: merged.graph, sets: o.course.sets, model: o.sonnet, calls: files.setsCalls, onSetAside: say, ...(o.course.bookTracks ? { bookTracks: o.course.bookTracks } : {}),
  });
  add(sonnetUsage, sets.usage);
  held.push(...sets.held);
  say("Problem sets, second pass: the untied problems with the topics");
  const retag = await retagProblemSets({
    ...common, ...sonnetCost, graph: sets.graph, sets: o.course.sets, placed: sets.placed, model: o.sonnet, calls: files.retagCalls, onSetAside: say,
    ...(o.course.bookTracks ? { bookTracks: o.course.bookTracks } : {}),
  });
  add(sonnetUsage, retag.usage);
  held.push(...retag.held);
  say("The second pass tied " + retag.tied + " of " + retag.asked + " untied problems in " + retag.batches + " batches; the topics add " + retag.topics.nodes.length
    + " concepts, and " + retag.topics.mapped.length + " topics are concepts of the books");
  const setProblems = new Map<string, SetKind>();
  for (const a of sets.added) for (const id of a.problems) setProblems.set(id, a.kind);
  const statements = new Map<string, string>();
  for (const s of o.course.sets) for (const it of s.items) statements.set(setProblemId(s, it), it.statement);

  // After the sets, whose shortlists quote titles and gists, so their logged answers still hold; before D and E.
  const tidied = await tidyFromLogs(o.store, o.dir, retag.graph);
  const named = tidied.titles.filter((t) => t.how === "named").length;
  say("Names and mathematics by rule: " + named + " numbered results named from the notes, " + (tidied.titles.length - named) + " marked numbered, " + tidied.math.length + " with mathematics put between $ signs");
  const ready = tidied.graph;

  say("Stage D: the curriculum");
  const cur = await planCurriculum({
    ...common, ...sonnetCost, graph: ready, model: o.sonnet, calls: files.curriculumCalls, setProblems, onSetAside: say, ...(o.tracks ? { tracks: o.tracks } : {}),
    ...(o.course.bookTracks ? { bookTracks: o.course.bookTracks } : {}),
  });
  add(sonnetUsage, cur.usage);
  held.push(...cur.held);
  say("Stage E: the games");
  const games = await generateGames({
    ...common, ...sonnetCost, graph: ready, model: o.sonnet, calls: files.gamesCalls, setProblems, statements, onSetAside: say,
    ...(o.days !== undefined ? { days: o.days } : {}), ...(o.weeks !== undefined ? { weeks: o.weeks } : {}),
  });
  add(sonnetUsage, games.usage);
  held.push(...games.held);

  // Each book's credit rides with the graph to every page that shows its text (credit.ts).
  const credited = creditGraph(cur.graph ?? ready, loadedCredits(o.course)).graph;
  // The OpenStax books' problems posed from their items, split, given the book's work, and their unlisted items added (book-problems.ts): by rule, no call.
  const itemBooks = o.course.books.flatMap((b) => {
    const file = o.course.sourceItems?.get(b.source.id);
    return file === undefined ? [] : [{ source: credited.sources.find((s) => s.id === b.source.id) ?? b.source, file }];
  });
  const posed = bookProblems(credited, itemBooks);
  const courseGraph = posed.graph;
  if (itemBooks.length > 0) {
    const released = releaseHeld(held, posed.posed);
    held.splice(0, held.length, ...released.held);
    const r = posed.reports;
    const n = (f: (x: (typeof r)[number]) => number): number => r.reduce((k, x) => k + f(x), 0);
    say("Problems from the books' items: " + n((x) => x.stubsResolved) + " of " + n((x) => x.stubs) + " that only pointed at their book posed, " + n((x) => x.ranges) + " ranges split, "
      + n((x) => x.added.example + x.added["try-it"] + x.added.checkpoint + x.added.exercise) + " never listed added; " + released.released.length + " held entries released");
  }
  await o.store.write(files.graph, toJson(courseGraph));
  if (cur.curriculum !== null) await o.store.write(files.curriculum, JSON.stringify(cur.curriculum, null, 2) + "\n");
  await o.store.write(files.games, JSON.stringify(games.games, null, 2) + "\n");
  await o.store.write(files.held, JSON.stringify({ held, untagged: retag.untagged }, null, 2) + "\n");
  return {
    books, graph: ready, courseGraph, curriculum: cur.curriculum, games: games.games, held, untagged: retag.untagged, stopped, statements: owedStatements,
    usage: { savant: savantUsage, sonnet: sonnetUsage },
  };
}

/**
 * The tidy pass (titles.ts) over a graph, each book's notes read from its Savant call log in the
 * course folder: no call, the same answer every time.
 */
export async function tidyFromLogs(store: StateStore, dir: string, graph: Graph): Promise<Tidied> {
  const files = courseFiles(dir);
  const notes = new Map<string, string>();
  for (const s of graph.sources) notes.set(s.id, answersOfCallLog(await store.read(files.savantCalls(s.id))));
  return tidyConcepts(graph, notes);
}

export { LEARNER_TRACKS };
