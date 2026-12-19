import { baseId, type Block, checkGraph, type Concept, type Graph, type LocalText, type Problem, shortHash, type Source, sourceMayShare } from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { hash53 } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Held } from "./pieces.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { setAsideEarlierVersion } from "./set-aside.ts";
import { batchShortlist, candidateLine, conceptIndex, PER_PROBLEM, scoreProblem, setWeights } from "./shortlist.ts";

export const SET_KINDS = ["olympiad", "puzzle"] as const;
export type SetKind = (typeof SET_KINDS)[number];

/** One problem of a set as its source prints it. Nothing here is a solution. */
export interface SetItem {
  year?: number;
  /** As printed: "3", "12", "B4". */
  number: string;
  title?: string;
  statement: string;
  /** Where the source prints its answer, when it does; the answer itself is never kept. */
  answerWhere?: string;
  /** The 1-based line of the loaded text where the problem starts. */
  line?: number;
  /** The heading ("## Money puzzles") the problem sits under, when the text has one besides its title, years and solutions. */
  heading?: string;
}

/** A collection of problems that is not a book: an olympiad by year and number, or a puzzle collection. */
export interface ProblemSet {
  source: Source;
  /** "IMO", "Putnam", "Amusements in Mathematics". */
  collection: string;
  kind: SetKind;
  /** Where the problems are published, for a source whose text may not be copied. */
  link?: string;
  /** The set's file as the course file names it, for the pointer each problem keeps to its text. */
  file: string;
  items: SetItem[];
}

const YEAR = /^(?:#{1,3}\s*)?(?:year\s+)?((?:19|20)\d{2})\s*$/iu;
const PROBLEM = /^(?:#{1,4}\s*)?problem\s+([A-Za-z]?\d+[A-Za-z]?)\s*[.:)]?\s*(.*)$/iu;
const NUMBERED = /^(?:#{1,4}\s*)?(\d{1,4})\s*(?:\.|\))\s*(?:-{1,2}|—)?\s*(.*)$/u;
const SOLUTIONS = /^(?:#{1,3}\s*)?(?:solutions?|answers?)\s*\.?\s*$/iu;

/**
 * The problems of a set from text: Markdown, a plain-text puzzle book, or the extracted text of
 * an olympiad's yearly problem papers. A year line ("2001", "# 2001", "Year 2001") starts a year;
 * "Problem 3", "## Problem 3" or a numbered line ("12.", "12.--THE TWO CLOCKS.") starts a problem,
 * and its text runs to the next heading. After a line "Solutions" or "Answers", numbered items
 * are the source's answers: only that the source answers them is kept, never the answer.
 * Each problem keeps the line it starts on and the last "##" heading above it that is not a
 * year or "Solutions" (a "#" heading is the set's title).
 */
export function parseProblemSet(text: string): SetItem[] {
  const items: SetItem[] = [];
  let year: number | undefined;
  let heading: string | undefined;
  let current: { number: string; title: string; lines: string[]; year?: number; line: number; heading?: string } | null = null;
  let inSolutions = false;
  const answered = new Set<string>();
  const close = (): void => {
    if (current === null) return;
    const statement = current.lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
    if (statement !== "") {
      const title = current.title.replace(/[.\s]+$/u, "").trim();
      items.push({
        ...(current.year !== undefined ? { year: current.year } : {}), number: current.number, ...(title !== "" ? { title } : {}), statement, line: current.line,
        ...(current.heading !== undefined ? { heading: current.heading } : {}),
      });
    }
    current = null;
  };
  for (const [at, raw] of text.replace(/\r\n?/gu, "\n").split("\n").entries()) {
    const line = raw.trim();
    if (SOLUTIONS.test(line)) {
      close();
      inSolutions = true;
      continue;
    }
    const y = YEAR.exec(line);
    if (y) {
      close();
      year = Number(y[1]);
      inSolutions = false;
      continue;
    }
    const m = PROBLEM.exec(line) ?? NUMBERED.exec(line);
    if (m) {
      close();
      if (inSolutions) answered.add(key(year, m[1]!));
      else current = { number: m[1]!, title: m[2] ?? "", lines: [], line: at + 1, ...(year !== undefined ? { year } : {}), ...(heading !== undefined ? { heading } : {}) };
      continue;
    }
    if (/^#{1,6}\s/u.test(line)) {
      close();
      const h = /^#{2,6}\s+(.+)$/u.exec(line)?.[1]?.trim();
      if (h !== undefined && h !== "") heading = h;
      continue;
    }
    if (current !== null) current.lines.push(raw);
  }
  close();
  return items.map((it) => (answered.has(key(it.year, it.number)) ? { ...it, answerWhere: "the source's solutions, number " + it.number } : it));
}

function key(year: number | undefined, number: string): string {
  return (year ?? "") + "#" + number;
}

/** A problem's key in its set, from its year and number: "1976#2", "#12". The pointer names it. */
export function itemKey(item: Pick<SetItem, "year" | "number">): string {
  return key(item.year, item.number);
}

/** A problem's place in its set, in words: "IMO 2001, problem 3". */
export function itemName(set: Pick<ProblemSet, "collection">, item: SetItem): string {
  return set.collection + (item.year !== undefined ? " " + item.year : "") + ", problem " + item.number;
}

/** The karta id of a set's problem: from its source, year and number, never from its text. */
export function setProblemId(set: Pick<ProblemSet, "source">, item: SetItem): string {
  return baseId({ sourceId: set.source.id, title: (item.year !== undefined ? item.year + " " : "") + "problem " + item.number });
}

export const TAGS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["problems"],
  properties: {
    problems: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["ref", "concepts", "difficulty"],
        properties: { ref: { type: "string" }, concepts: { type: "array", items: { type: "integer" } }, difficulty: { type: "integer", enum: [1, 2, 3, 4, 5] } },
      },
    },
  },
};

/** One problem's tags as read: the numbers of its shortlist that are real, and its difficulty. */
export interface TagAnswer {
  ref: string;
  concepts: number[];
  difficulty: number;
}

/** Problems tagged in one call. */
export const DEFAULT_TAG_BATCH = 8;
/** The most of a statement a tagging message shows: the tags need the gist, not every word of a long puzzle. */
export const MAX_STATEMENT_CHARS = 1200;

function shown(statement: string): string {
  const s = statement.trim();
  return s.length <= MAX_STATEMENT_CHARS ? s : s.slice(0, MAX_STATEMENT_CHARS).trimEnd() + " [...]";
}

/**
 * The message of one batch: the batch's shortlist, numbered, then each problem. The model
 * answers with numbers only, so it cannot name a concept that is not in the graph.
 */
export function tagMessage(set: Pick<ProblemSet, "collection">, batch: readonly SetItem[], candidates: readonly Concept[]): string {
  return [
    "Task: tag each problem of " + set.collection + " with the concepts it needs, by number from the list, and a difficulty from 1 to 5.",
    "The list is a word search's shortlist for these problems: use only its numbers. If no concept in the list fits a problem, give it an empty list. Do not solve the problems.",
    "Concepts:\n" + candidates.map((c, i) => candidateLine(i + 1, c)).join("\n"),
    ...batch.map((it, k) => "Problem p" + (k + 1) + " (" + itemName(set, it) + "):\n<<<\n" + (it.title !== undefined ? it.title + ". " : "") + shown(it.statement) + "\n>>>"),
  ].join("\n\n");
}

/**
 * The tags of a batch, or what is wrong: the shape, or a ref missing, twice or not asked. A
 * number that is not on the list is dropped, not refused (dropped counts them); a problem left
 * with none is untagged.
 */
export function readTags(json: unknown, count: number, listSize: number): Checked<{ tags: TagAnswer[]; dropped: number }> {
  const shape = checkJson(TAGS_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const raw = (json as { problems: TagAnswer[] }).problems;
  const faults: string[] = [];
  for (let k = 1; k <= count; k++) {
    const n = raw.filter((t) => t.ref === "p" + k).length;
    if (n !== 1) faults.push("problem p" + k + " is answered " + n + " times; answer it exactly once");
  }
  for (const t of raw) if (!/^p\d+$/u.test(t.ref) || Number(t.ref.slice(1)) < 1 || Number(t.ref.slice(1)) > count) faults.push("ref " + t.ref.slice(0, 20) + " is not one of the problems asked");
  if (faults.length > 0) return { ok: false, faults };
  let dropped = 0;
  const tags = raw.map((t) => {
    const known = [...new Set(t.concepts)].filter((n) => Number.isInteger(n) && n >= 1 && n <= listSize);
    dropped += t.concepts.length - known.length;
    return { ...t, concepts: known };
  });
  return { ok: true, value: { tags, dropped } };
}

/** One call of the sets stage: a batch of one set's problems and its shortlist. */
export interface TagBatch {
  /** Index of the set in the run's list. */
  set: number;
  items: SetItem[];
  /** Concept ids, in the order numbered in the message (1 is the first). */
  candidates: string[];
  message: string;
  /** The call-log window: the hash of the message, so the same batch with the same shortlist is never asked twice. */
  window: number;
  /** Input tokens of the call at 4 characters a token: system, message and reply schema. */
  inputTokens: number;
}

export interface TagLayout {
  batches: TagBatch[];
  /** Problems for which no concept of the graph scores: not asked, listed as untagged. */
  unscored: { set: number; item: SetItem }[];
}

/**
 * The sets stage by rule, no call: each problem's shortlist (scoreProblem, weighted within its
 * own set), batches of batchSize by position in the set with the unscored problems left out,
 * and each batch's message. Pure, so the plan counts exactly the calls the run makes.
 */
export function tagLayout(graph: Graph, sets: readonly ProblemSet[], o: { batchSize?: number; bookTracks?: ReadonlyMap<string, string> } = {}): TagLayout {
  const size = o.batchSize ?? DEFAULT_TAG_BATCH;
  const index = conceptIndex(graph, o.bookTracks ? { bookTracks: o.bookTracks } : {});
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const fixed = Math.ceil((GRAPH_BUILDER_SYSTEM.length + JSON.stringify(TAGS_SCHEMA).length) / 4);
  const batches: TagBatch[] = [];
  const unscored: TagLayout["unscored"] = [];
  for (const [si, set] of sets.entries()) {
    const text = (it: SetItem): string => (it.title !== undefined ? it.title + ". " : "") + it.statement;
    const weights = setWeights(set.items.map(text));
    const found = set.items.map((it) => scoreProblem(index, text(it), weights, set.kind, PER_PROBLEM));
    for (let b = 0; b * size < set.items.length; b++) {
      const at = [...Array(Math.min(size, set.items.length - b * size)).keys()].map((k) => b * size + k);
      for (const k of at) if (found[k]!.length === 0) unscored.push({ set: si, item: set.items[k]! });
      const asked = at.filter((k) => found[k]!.length > 0);
      if (asked.length === 0) continue;
      const candidates = batchShortlist(index, asked.map((k) => found[k]!));
      const items = asked.map((k) => set.items[k]!);
      const message = tagMessage(set, items, candidates.map((id) => byId.get(id)!));
      batches.push({ set: si, items, candidates, message, window: hash53(shortHash(message)), inputTokens: fixed + Math.ceil(message.length / 4) });
    }
  }
  return { batches, unscored };
}

/** The difficulty a problem no call has judged gets: the middle of karta's 1 to 5. */
export const UNJUDGED_DIFFICULTY = 3;

/**
 * The karta problem of a set item. Its statement is the source's text only when the source may
 * be shared; otherwise only its name is kept, so no protected text is stored. Either way the
 * problem keeps a pointer to its text in the set's file (karta's LocalText): the
 * server on the learner's own Mac reads the text from his copy at view time. The answer is empty
 * and checked by a person, and no solution is ever written.
 */
export function setProblem(set: ProblemSet, item: SetItem, concepts: string[], difficulty: number): Problem {
  const name = itemName(set, item);
  const statement: Block[] = sourceMayShare(set.source)
    ? [{ kind: "text", text: name + (item.title !== undefined ? " (" + item.title + ")" : "") + ": " + item.statement }]
    : [{ kind: "text", text: name + "." }];
  const local: LocalText = { set: set.source.id, key: itemKey(item), file: set.file, line: item.line ?? 1, ...(item.heading !== undefined ? { heading: item.heading } : {}) };
  return {
    id: setProblemId(set, item),
    statement,
    concepts,
    difficulty,
    answer: { kind: "free", value: "", check: { method: "person" } },
    hints: [],
    solution: item.answerWhere !== undefined ? [{ kind: "text", text: "The source gives the answer: " + item.answerWhere + "." }] : [],
    span: { source: set.source.id, chapter: set.collection + (item.year !== undefined ? " " + item.year : ""), section: "Problem " + item.number },
    local,
  };
}

export const SETS_TAG = "lara-bok:course-sets";
/**
 * The key of every call of the sets stage. It names no concept list and no source: each batch's
 * window is the hash of its own message, so a grown library asks again only the batches whose
 * shortlist (or problems) changed, and the log is never set aside for it.
 */
export const SETS_LOG_KEY = "sets-v2";

export interface IngestOptions {
  graph: Graph;
  sets: readonly ProblemSet[];
  model: Model;
  store: StateStore;
  calls: string;
  batchSize?: number;
  /** The track course.json names for a book, by source id: a hint for the shortlist. */
  bookTracks?: ReadonlyMap<string, string>;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  /** Told in one line when a call log of an earlier version is set aside. */
  onSetAside?: (line: string) => void;
}

export interface IngestResult {
  graph: Graph;
  /** Per set, the ids of its problems now in the graph, in the set's order. */
  added: { source: string; kind: SetKind; problems: string[] }[];
  /** Problems no concept of the graph fits: in the graph with no concept, and listed here for a person. */
  untagged: { source: string; name: string; why: string }[];
  /** Every problem of the sets as placed in the graph: its set, its item and its id. */
  placed: { set: number; item: SetItem; id: string }[];
  held: Held[];
  usage: Usage;
}

/** Why a problem is untagged, in held.json. */
export const UNSCORED = "no concept of the graph shares a telling word with it, so it was not asked";
export const NONE_FIT = "the model found no concept of its shortlist that fits";

/**
 * Puts each problem set into the graph: each problem with its source, year and number, its topic
 * tags from the graph, its difficulty, and no solution. Each call carries one batch and only its
 * shortlist (tagLayout), numbered: the model answers numbers, unknown numbers are dropped. A batch
 * refused twice is held. Every problem of every set is added: one nothing scores for, or the
 * model fits nothing to, goes in with no concept and the middle difficulty, and is listed as
 * untagged for a person.
 */
export async function ingestProblemSets(o: IngestOptions): Promise<IngestResult> {
  const layout = tagLayout(o.graph, o.sets, { ...(o.batchSize !== undefined ? { batchSize: o.batchSize } : {}), ...(o.bookTracks ? { bookTracks: o.bookTracks } : {}) });
  await setAsideEarlierVersion({ store: o.store, path: o.calls, key: SETS_LOG_KEY, say: o.onSetAside ?? (() => {}), what: "problem-set" });
  const log = await CallLog.open({
    store: o.store, path: o.calls, key: SETS_LOG_KEY, model: o.model, tag: SETS_TAG,
    otherJob: "lara-bok: the problem-set call log belongs to another job",
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  let graph: Graph = { ...o.graph, sources: [...o.graph.sources, ...o.sets.map((s) => s.source).filter((s) => !o.graph.sources.some((x) => x.id === s.id))] };
  const tagged = new Map<SetItem, { concepts: string[]; difficulty: number }>();
  const untaggedItems = new Map<SetItem, string>();
  for (const u of layout.unscored) untaggedItems.set(u.item, UNSCORED);
  const held: Held[] = [];
  for (const batch of layout.batches) {
    const set = o.sets[batch.set]!;
    if (log.blocked.has(batch.window) && o.retryLost !== true) throw new Error(lostMessage(batch.window));
    const done = await askTwice(log, batch.window, { system: GRAPH_BUILDER_SYSTEM, json: { schema: TAGS_SCHEMA, name: "problem_tags" }, temperature: 0 },
      userMessage(batch.message), (r: Response) => readTags(jsonOf(r), batch.items.length, batch.candidates.length), (u) => addUsage(usage, u));
    if (!done.ok) {
      held.push({ stage: "sets", what: set.collection + ": " + batch.items.map((it) => itemName(set, it)).join("; "), faults: done.faults });
      continue;
    }
    for (const [k, item] of batch.items.entries()) {
      const tag = done.value.tags.find((t) => t.ref === "p" + (k + 1))!;
      const concepts = tag.concepts.map((n) => batch.candidates[n - 1]!);
      if (concepts.length === 0) untaggedItems.set(item, NONE_FIT);
      else tagged.set(item, { concepts, difficulty: tag.difficulty });
    }
  }
  const added: IngestResult["added"] = [];
  const untagged: IngestResult["untagged"] = [];
  const given = new Set(o.graph.problems.map((p) => p.id));
  const taken = new Set<string>();
  const placed: IngestResult["placed"] = [];
  for (const [si, set] of o.sets.entries()) {
    const mine: string[] = [];
    for (const item of set.items) {
      const why = untaggedItems.get(item);
      if (why !== undefined) untagged.push({ source: set.source.id, name: itemName(set, item), why });
      const t = tagged.get(item) ?? { concepts: [], difficulty: UNJUDGED_DIFFICULTY };
      let p = setProblem(set, item, t.concepts, t.difficulty);
      if (given.has(p.id)) continue;
      // Two problems whose numbers differ only in case ("A1" and "a1") get one slug: the later one is numbered on, so none is lost.
      if (taken.has(p.id)) {
        let n = 2;
        while (taken.has(p.id + "-" + n)) n++;
        p = { ...p, id: p.id + "-" + n };
      }
      taken.add(p.id);
      graph = { ...graph, problems: [...graph.problems, p] };
      mine.push(p.id);
      placed.push({ set: si, item, id: p.id });
    }
    added.push({ source: set.source.id, kind: set.kind, problems: mine });
  }
  const faults = checkGraph(graph);
  if (faults.length > 0) throw new Error("lara-bok: the problem sets broke the graph: " + faults[0]!.message);
  return { graph, added, untagged, placed, held, usage };
}
