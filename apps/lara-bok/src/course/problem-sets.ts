import { baseId, type Block, checkGraph, type Graph, type Problem, shortHash, type Source, sourceMayShare } from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import type { StateStore } from "../state.ts";
import type { Held } from "./pieces.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { graphLogKey, setAsideIfLibraryGrew } from "./set-aside.ts";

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
}

/** A collection of problems that is not a book: an olympiad by year and number, or a puzzle collection. */
export interface ProblemSet {
  source: Source;
  /** "IMO", "Putnam", "Amusements in Mathematics". */
  collection: string;
  kind: SetKind;
  /** Where the problems are published, for a source whose text may not be copied. */
  link?: string;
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
 */
export function parseProblemSet(text: string): SetItem[] {
  const items: SetItem[] = [];
  let year: number | undefined;
  let current: { number: string; title: string; lines: string[]; year?: number } | null = null;
  let inSolutions = false;
  const answered = new Set<string>();
  const close = (): void => {
    if (current === null) return;
    const statement = current.lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
    if (statement !== "") {
      const title = current.title.replace(/[.\s]+$/u, "").trim();
      items.push({ ...(current.year !== undefined ? { year: current.year } : {}), number: current.number, ...(title !== "" ? { title } : {}), statement });
    }
    current = null;
  };
  for (const raw of text.replace(/\r\n?/gu, "\n").split("\n")) {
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
      else current = { number: m[1]!, title: m[2] ?? "", lines: [], ...(year !== undefined ? { year } : {}) };
      continue;
    }
    if (/^#{1,6}\s/u.test(line)) {
      close();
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
        properties: { ref: { type: "string" }, concepts: { type: "array", items: { type: "string" } }, difficulty: { type: "integer", enum: [1, 2, 3, 4, 5] } },
      },
    },
  },
};

interface TagAnswer {
  ref: string;
  concepts: string[];
  difficulty: number;
}

/** Problems tagged in one call. */
export const DEFAULT_TAG_BATCH = 8;

/** The concepts a tagger may choose from: id, title and one line each. */
export function conceptMenu(graph: Graph): string {
  return graph.concepts.map((c) => "- " + c.id + ": " + c.title + " (" + c.one_line + ")").join("\n");
}

export function tagMessage(set: ProblemSet, batch: readonly SetItem[], menu: string): string {
  return [
    "Task: tag each problem of " + set.collection + " with the concepts it needs, by id from the list, and a difficulty from 1 to 5.",
    "Use only ids from the list. If no concept in the list fits a problem, give it an empty list. Do not solve the problems.",
    "Concepts:\n" + menu,
    ...batch.map((it, k) => "Problem p" + (k + 1) + " (" + itemName(set, it) + "):\n<<<\n" + it.statement + "\n>>>"),
  ].join("\n\n");
}

/** The tags of a batch, or what is wrong: the shape, a ref missing or twice, an id not in the graph. */
export function readTags(json: unknown, count: number, ids: ReadonlySet<string>): Checked<TagAnswer[]> {
  const shape = checkJson(TAGS_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const tags = (json as { problems: TagAnswer[] }).problems;
  const faults: string[] = [];
  for (let k = 1; k <= count; k++) {
    const n = tags.filter((t) => t.ref === "p" + k).length;
    if (n !== 1) faults.push("problem p" + k + " is answered " + n + " times; answer it exactly once");
  }
  for (const t of tags) {
    if (!/^p\d+$/u.test(t.ref) || Number(t.ref.slice(1)) < 1 || Number(t.ref.slice(1)) > count) faults.push("ref " + t.ref.slice(0, 20) + " is not one of the problems asked");
    for (const c of t.concepts) if (!ids.has(c)) faults.push(t.ref + ": " + c.slice(0, 60) + " is not an id from the list");
  }
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: tags };
}

/**
 * The karta problem of a set item. Its statement is the source's text only when the source may
 * be shared; otherwise only its name and link are kept, so no protected text is stored. The
 * answer is empty and checked by a person, and no solution is ever written.
 */
export function setProblem(set: ProblemSet, item: SetItem, concepts: string[], difficulty: number): Problem {
  const name = itemName(set, item);
  const statement: Block[] = sourceMayShare(set.source)
    ? [{ kind: "text", text: name + (item.title !== undefined ? " (" + item.title + ")" : "") + ": " + item.statement }]
    : [{ kind: "text", text: name + ". The text is not stored: its source does not allow copying." + (set.link !== undefined ? " See " + set.link + "." : "") }];
  return {
    id: setProblemId(set, item),
    statement,
    concepts,
    difficulty,
    answer: { kind: "free", value: "", check: { method: "person" } },
    hints: [],
    solution: item.answerWhere !== undefined ? [{ kind: "text", text: "The source gives the answer: " + item.answerWhere + "." }] : [],
    span: { source: set.source.id, chapter: set.collection + (item.year !== undefined ? " " + item.year : ""), section: "Problem " + item.number },
  };
}

export const SETS_TAG = "lara-bok:course-sets";

export interface IngestOptions {
  graph: Graph;
  sets: readonly ProblemSet[];
  model: Model;
  store: StateStore;
  calls: string;
  batchSize?: number;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  /** Told in one line when a call log written for a smaller library is set aside. */
  onSetAside?: (line: string) => void;
}

export interface IngestResult {
  graph: Graph;
  /** Per set, the ids of its problems now in the graph, in the set's order. */
  added: { source: string; kind: SetKind; problems: string[] }[];
  /** Problems no concept of the graph fits; kept out of the graph, for a person. */
  untagged: { source: string; name: string }[];
  held: Held[];
  usage: Usage;
}

/** The call-log slot of one batch of one set. */
export const setSlot = (set: number, batch: number): number => set * 10_000 + batch;

/**
 * Puts each problem set into the graph: each problem with its source, year and number, its topic
 * tags from the graph (by the model, checked against the graph's ids), its difficulty, and no
 * solution. A batch refused twice is held; a problem with no fitting concept is listed, not added.
 */
export async function ingestProblemSets(o: IngestOptions): Promise<IngestResult> {
  const size = o.batchSize ?? DEFAULT_TAG_BATCH;
  const menu = conceptMenu(o.graph);
  const ids = new Set(o.graph.concepts.map((c) => c.id));
  const given = o.sets.map((s) => [s.source, s.collection, s.kind, s.items]);
  // The sets' own fingerprint stays in the key, so a log for other sets is never set aside as a grown library.
  const settings = shortHash(JSON.stringify([given, size, "course-sets-v1"]));
  const base = "sets-" + shortHash(JSON.stringify([menu, given, size, "course-sets-v1"]));
  const logKey = graphLogKey(base + "-" + settings, o.graph);
  await setAsideIfLibraryGrew({ store: o.store, path: o.calls, key: logKey, base, graph: o.graph, say: o.onSetAside ?? (() => {}), what: "problem-set", settings });
  const log = await CallLog.open({
    store: o.store, path: o.calls, key: logKey, olderKeys: [base], model: o.model, tag: SETS_TAG,
    otherJob: "lara-bok: the problem-set call log belongs to other sets or another graph; the sets or the graph changed since it was written",
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  let graph: Graph = { ...o.graph, sources: [...o.graph.sources, ...o.sets.map((s) => s.source).filter((s) => !o.graph.sources.some((x) => x.id === s.id))] };
  const added: IngestResult["added"] = [];
  const untagged: IngestResult["untagged"] = [];
  const held: Held[] = [];
  for (const [si, set] of o.sets.entries()) {
    const mine: string[] = [];
    for (let b = 0; b * size < set.items.length; b++) {
      const batch = set.items.slice(b * size, (b + 1) * size);
      const slot = setSlot(si, b);
      if (log.blocked.has(slot) && o.retryLost !== true) throw new Error(lostMessage(slot));
      const done = await askTwice(log, slot, { system: GRAPH_BUILDER_SYSTEM, json: { schema: TAGS_SCHEMA, name: "problem_tags" }, temperature: 0 },
        userMessage(tagMessage(set, batch, menu)), (r: Response) => readTags(jsonOf(r), batch.length, ids), (u) => addUsage(usage, u));
      if (!done.ok) {
        held.push({ stage: "sets", what: set.collection + ": " + batch.map((it) => itemName(set, it)).join("; "), faults: done.faults });
        continue;
      }
      for (const [k, item] of batch.entries()) {
        const tag = done.value.find((t) => t.ref === "p" + (k + 1))!;
        const concepts = [...new Set(tag.concepts)];
        if (concepts.length === 0) {
          untagged.push({ source: set.source.id, name: itemName(set, item) });
          continue;
        }
        const p = setProblem(set, item, concepts, tag.difficulty);
        if (graph.problems.some((x) => x.id === p.id)) continue;
        graph = { ...graph, problems: [...graph.problems, p] };
        mine.push(p.id);
      }
    }
    added.push({ source: set.source.id, kind: set.kind, problems: mine });
  }
  const faults = checkGraph(graph);
  if (faults.length > 0) throw new Error("lara-bok: the problem sets broke the graph: " + faults[0]!.message);
  return { graph, added, untagged, held, usage };
}
