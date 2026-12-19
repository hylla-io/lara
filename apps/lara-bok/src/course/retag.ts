import { checkGraph, type Concept, type Graph, shortHash } from "karta";
import type { Model, Request, Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { addUsage, askTwice, CallLog, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { hash53 } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Held } from "./pieces.ts";
import { itemName, MAX_STATEMENT_CHARS, type ProblemSet, readTags, type SetItem, TAGS_SCHEMA } from "./problem-sets.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { candidateLine, conceptIndex, familyCandidates, familyIndex, PER_PROBLEM, scoreProblem, setWeights } from "./shortlist.ts";
import { type TopicLayout, topicLayout, withTopics } from "./topics.ts";

/**
 * The second tagging pass: the problems of the sets that the first pass left untied, asked again
 * with better candidates. Each batch's list is the course's fixed topic list (topics.ts: the
 * pigeonhole principle, invariants, AM-GM, magic squares, as the books' own concept where a book
 * holds the idea, else a topic node), then the books' concepts a second search finds for the
 * batch: the word-overlap shortlist and the topic families (shortlist.ts). Same reply schema and
 * same guard as the first pass (readTags): numbers only, unknown numbers dropped, a batch refused
 * twice held. Its own call log, so the first pass's log stays as it is and replays at no call.
 */

export const RETAG_TAG = "lara-bok:course-retag";
/** The key of every call of this pass; each batch's window is the hash of its own message, as in the first pass. */
export const RETAG_LOG_KEY = "retag-v1";
/** Problems in one call: the topic list is the same in every call, so a larger batch carries it fewer times. */
export const DEFAULT_RETAG_BATCH = 10;
/** The most book concepts a batch's list adds after the topics. */
export const RETAG_FOUND = 30;

/** Why a problem is still untied after both passes, in held.json. */
export const NONE_FIT_TWICE = "neither pass found a concept that fits: the first with a word search's shortlist, the second with the topics and a wider search";

/** A problem of a set as the first pass put it in the graph. */
export interface PlacedItem {
  /** Index of the set in the course's list. */
  set: number;
  item: SetItem;
  /** The problem's id in the graph. */
  id: string;
}

export interface RetagBatch {
  set: number;
  items: SetItem[];
  /** The problems' ids in the graph, in the order of items. */
  ids: string[];
  /** Concept ids in the order numbered in the message (1 is the first): the topics, then the found concepts. */
  candidates: string[];
  /** How many of candidates are topics. */
  topics: number;
  message: string;
  window: number;
  /** Input tokens of the call at 4 characters a token: system, message and reply schema. */
  inputTokens: number;
}

export interface RetagLayout {
  topics: TopicLayout;
  /** The graph with the topic nodes and their links: every candidate is one of its concepts. */
  graph: Graph;
  batches: RetagBatch[];
  /** The untied problems asked: every one of them, as each batch offers the whole topic list. */
  asked: number;
}

function shown(statement: string): string {
  const s = statement.trim();
  return s.length <= MAX_STATEMENT_CHARS ? s : s.slice(0, MAX_STATEMENT_CHARS).trimEnd() + " [...]";
}

/** The message of one batch: the topics numbered first, then the books' concepts found, then each problem. */
export function retagMessage(set: Pick<ProblemSet, "collection">, batch: readonly SetItem[], topics: readonly Concept[], found: readonly Concept[]): string {
  return [
    "Task: tag each problem of " + set.collection + " with the concepts it needs, by number from the lists, and a difficulty from 1 to 5.",
    "A first search found nothing that fits these problems. Below are two lists: the topics of olympiad problems and puzzles, then concepts of the books a wider search found for these problems.",
    "Use only the numbers of the lists. Give a number only when solving the problem needs that idea; if none fits a problem, give it an empty list. Do not solve the problems.",
    "Topics:\n" + topics.map((c, i) => candidateLine(i + 1, c)).join("\n"),
    ...(found.length > 0 ? ["Concepts of the books:\n" + found.map((c, i) => candidateLine(topics.length + i + 1, c)).join("\n")] : []),
    ...batch.map((it, k) => "Problem p" + (k + 1) + " (" + itemName(set, it) + "):\n<<<\n" + (it.title !== undefined ? it.title + ". " : "") + shown(it.statement) + "\n>>>"),
  ].join("\n\n");
}

/**
 * The pass by rule, no call: the topics against the graph (topicLayout), the graph with them,
 * and the batches of the untied problems, by set and in the set's order. Each problem's found
 * concepts are its best PER_PROBLEM of the word search (weighted in its whole set, as in the
 * first pass) and the concepts of the topic families its words name; a batch joins them, best
 * score first and the families after, at most RETAG_FOUND, none that is already a topic. Pure,
 * so the plan counts exactly the calls the run makes.
 */
export function retagLayout(graph: Graph, sets: readonly ProblemSet[], untied: readonly PlacedItem[], o: { batchSize?: number; bookTracks?: ReadonlyMap<string, string> } = {}): RetagLayout {
  const size = o.batchSize ?? DEFAULT_RETAG_BATCH;
  const topics = topicLayout(graph);
  const withT = withTopics(graph, topics);
  const byId = new Map(withT.concepts.map((c) => [c.id, c]));
  const topicIds = [...new Set(topics.resolved.values())];
  const topicSet = new Set(topicIds);
  const index = conceptIndex(graph, o.bookTracks ? { bookTracks: o.bookTracks } : {});
  const families = familyIndex(graph);
  const fixed = Math.ceil((GRAPH_BUILDER_SYSTEM.length + JSON.stringify(TAGS_SCHEMA).length) / 4);
  const text = (it: SetItem): string => (it.title !== undefined ? it.title + ". " : "") + it.statement;
  const batches: RetagBatch[] = [];
  for (const [si, set] of sets.entries()) {
    const mine = untied.filter((u) => u.set === si);
    if (mine.length === 0) continue;
    const weights = setWeights(set.items.map(text));
    for (let b = 0; b < mine.length; b += size) {
      const part = mine.slice(b, b + size);
      const best = new Map<string, number>();
      const fam: string[] = [];
      for (const u of part) {
        for (const s of scoreProblem(index, text(u.item), weights, set.kind, PER_PROBLEM)) best.set(s.id, Math.max(best.get(s.id) ?? 0, s.score));
        for (const id of familyCandidates(families, text(u.item))) if (!fam.includes(id)) fam.push(id);
      }
      const ranked = [...best].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map(([id]) => id);
      const found = [...new Set([...ranked, ...fam])].filter((id) => !topicSet.has(id)).slice(0, RETAG_FOUND);
      const candidates = [...topicIds, ...found];
      const message = retagMessage(set, part.map((u) => u.item), topicIds.map((id) => byId.get(id)!), found.map((id) => byId.get(id)!));
      batches.push({
        set: si, items: part.map((u) => u.item), ids: part.map((u) => u.id), candidates, topics: topicIds.length, message,
        window: hash53(shortHash(message)), inputTokens: fixed + Math.ceil(message.length / 4),
      });
    }
  }
  return { topics, graph: withT, batches, asked: untied.length };
}

export interface RetagOptions {
  /** The graph after the first pass: the sets' problems in it, the untied with no concept. */
  graph: Graph;
  sets: readonly ProblemSet[];
  /** Every problem of the sets as the first pass placed it. */
  placed: readonly PlacedItem[];
  model: Model;
  store: StateStore;
  calls: string;
  batchSize?: number;
  bookTracks?: ReadonlyMap<string, string>;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  onSetAside?: (line: string) => void;
}

export interface RetagResult {
  /** The graph with the topic nodes and the ties of this pass. */
  graph: Graph;
  topics: TopicLayout;
  /** Untied problems asked, and how many of them this pass tied. */
  asked: number;
  tied: number;
  batches: number;
  /** Problems still untied after both passes, for a person. */
  untagged: { source: string; name: string; why: string }[];
  held: Held[];
  usage: Usage;
}

/** Problems untied after the first pass: in the graph with no concept. */
export function untiedAfterFirstPass(graph: Graph, placed: readonly PlacedItem[]): PlacedItem[] {
  const untied = new Set(graph.problems.filter((p) => p.concepts.length === 0).map((p) => p.id));
  return placed.filter((p) => untied.has(p.id));
}

/**
 * The second pass. The topic nodes join the graph whatever the answers; each batch is asked
 * through this pass's own call log (askTwice: once, and once more with its faults), its tags
 * read by the first pass's guard, and each tied problem takes its concepts and difficulty. A
 * problem already tied is never asked or changed. A batch refused twice is held and its problems
 * stay untied.
 */
export async function retagProblemSets(o: RetagOptions): Promise<RetagResult> {
  const untied = untiedAfterFirstPass(o.graph, o.placed);
  const layout = retagLayout(o.graph, o.sets, untied, { ...(o.batchSize !== undefined ? { batchSize: o.batchSize } : {}), ...(o.bookTracks ? { bookTracks: o.bookTracks } : {}) });
  const log = await CallLog.open({
    store: o.store, path: o.calls, key: RETAG_LOG_KEY, model: o.model, tag: RETAG_TAG,
    otherJob: "lara-bok: the second tagging pass's call log belongs to another job",
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  const ties = new Map<string, { concepts: string[]; difficulty: number }>();
  const heldIds = new Set<string>();
  const held: Held[] = [];
  for (const batch of layout.batches) {
    const set = o.sets[batch.set]!;
    if (log.blocked.has(batch.window) && o.retryLost !== true) throw new Error(lostMessage(batch.window));
    const done = await askTwice(log, batch.window, { system: GRAPH_BUILDER_SYSTEM, json: { schema: TAGS_SCHEMA, name: "problem_tags" }, temperature: 0 },
      userMessage(batch.message), (r: Response) => readTags(jsonOf(r), batch.items.length, batch.candidates.length), (u) => addUsage(usage, u));
    if (!done.ok) {
      held.push({ stage: "sets", what: "second pass, " + set.collection + ": " + batch.items.map((it) => itemName(set, it)).join("; "), faults: done.faults });
      for (const id of batch.ids) heldIds.add(id);
      continue;
    }
    for (const [k, id] of batch.ids.entries()) {
      const tag = done.value.tags.find((x) => x.ref === "p" + (k + 1))!;
      const concepts = [...new Set(tag.concepts.map((n) => batch.candidates[n - 1]!))];
      if (concepts.length > 0) ties.set(id, { concepts, difficulty: tag.difficulty });
    }
  }
  const graph: Graph = { ...layout.graph, problems: layout.graph.problems.map((p) => { const t = ties.get(p.id); return t === undefined ? p : { ...p, concepts: t.concepts, difficulty: t.difficulty }; }) };
  const faults = checkGraph(graph);
  if (faults.length > 0) throw new Error("lara-bok: the second tagging pass broke the graph: " + faults[0]!.message);
  const untagged = untied.filter((u) => !ties.has(u.id)).map((u) => ({
    source: o.sets[u.set]!.source.id, name: itemName(o.sets[u.set]!, u.item),
    why: heldIds.has(u.id) ? "the second pass's batch was refused twice; see the held list" : NONE_FIT_TWICE,
  }));
  return { graph, topics: layout.topics, asked: untied.length, tied: ties.size, batches: layout.batches.length, untagged, held, usage };
}
