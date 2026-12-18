/**
 * The person's concept graph and mastery history, each one file under the data folder replaced
 * whole and atomically (files.ts). karta does all graph logic: the checker, explain, frontier,
 * plan and the scheduler; this module only keeps the files and passes the server's clock in.
 *
 * Mastery is stored as review events per concept, so a better scheduler can replay it later.
 * A shown solution is kept beside them as a reveal: the time and the problem, which no scheduler
 * reads yet, so a reveal never counts as a review.
 */
import {
  checkGraph,
  emptyGraph,
  explain,
  type Explanation,
  frontier,
  type Grade,
  type Graph,
  masteredSet,
  plan,
  type Problem,
  readGraph,
  type ReviewEvent,
  reviewEvents,
  type Scheduler,
  type StudyPlan,
  toJson,
} from "karta";
import { isRecord } from "lara-delat";
import type { TextFile } from "./files.ts";

export const GRADES = { again: 1, hard: 2, good: 3, easy: 4 } as const satisfies Record<string, Grade>;
export type GradeName = keyof typeof GRADES;
export const isGradeName = (v: unknown): v is GradeName => typeof v === "string" && Object.hasOwn(GRADES, v);

export const MASTERY_VERSION = 1;
/** The mastery file grows with every review; past this it is full. */
export const MAX_MASTERY_BYTES = 8 * 1024 * 1024;

export interface StudyFault {
  readonly id?: string;
  readonly message: string;
}

/** A stored file that does not read; the server answers 500 and leaves the file as it is. */
export class StudyStoreError extends Error {
  override name = "StudyStoreError";
}

/** The mastery file would pass its cap; the server answers 507. */
export class StudyFullError extends Error {
  override name = "StudyFullError";
}

export interface ConceptLine {
  readonly id: string;
  readonly title: string;
  readonly one_line: string;
}

export interface Due {
  readonly id: string;
  /** Epoch milliseconds. */
  readonly at: number;
}

export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly faults: readonly StudyFault[] };

export interface Study {
  graph(): Promise<Graph>;
  /** Replaces the graph when karta's shape reader and checker find no fault. */
  replaceGraph(value: unknown): Promise<Outcome<Graph>>;
  mastered(): Promise<string[]>;
  /** null when the graph has no concept with this id. */
  explain(id: string): Promise<Outcome<Explanation> | null>;
  next(): Promise<ConceptLine[]>;
  /** Records a review at the server's time; null when the graph has no concept with this id. */
  review(concept: string, grade: GradeName): Promise<{ mastered: string[]; due: Due[] } | null>;
  plan(input: { goal: readonly string[]; minutesPerDay: number; days: number }): Promise<Outcome<StudyPlan>>;
  /** The graph's problem with this id, or null. */
  problem(id: string): Promise<Problem | null>;
  /** Records that the problem's solution was shown, at the server's time; null when no problem has the id. */
  reveal(id: string): Promise<Problem | null>;
}

/** A problem whose solution was shown, and when (epoch ms). */
export interface Reveal {
  readonly at: number;
  readonly problem: string;
}

export interface StudyDeps {
  readonly graphFile: TextFile;
  readonly masteryFile: TextFile;
  readonly scheduler: Scheduler;
  /** Epoch milliseconds. */
  readonly now: () => number;
  readonly maxMasteryBytes?: number;
}

type Histories = Map<string, ReviewEvent[]>;

const faultsOf = (faults: readonly { id: string; message: string }[]): StudyFault[] => faults.map((f) => ({ id: f.id, message: f.message }));

function isEvent(v: unknown): v is ReviewEvent {
  return isRecord(v) && Number.isFinite(v.at) && [1, 2, 3, 4].includes(v.grade as number) && typeof v.credit === "number" && Number.isFinite(v.credit);
}

interface MasteryDoc {
  readonly histories: Histories;
  readonly reveals: readonly Reveal[];
}

const isReveal = (v: unknown): v is Reveal => isRecord(v) && Number.isFinite(v.at) && typeof v.problem === "string";

/** The mastery file's text as histories; throws StudyStoreError when it is not of this form. */
export function parseMastery(text: string | null): Histories {
  return readMastery(text).histories;
}

function readMastery(text: string | null): MasteryDoc {
  const out: Histories = new Map();
  if (text === null) return { histories: out, reveals: [] };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new StudyStoreError("mastery.json is not JSON");
  }
  if (!isRecord(doc) || doc.v !== MASTERY_VERSION || !isRecord(doc.histories)) throw new StudyStoreError("mastery.json is not of version " + MASTERY_VERSION);
  for (const [id, events] of Object.entries(doc.histories)) {
    if (!Array.isArray(events) || !events.every(isEvent)) throw new StudyStoreError("mastery.json holds a history that does not read");
    out.set(id, events.map((e) => ({ at: e.at, grade: e.grade, credit: e.credit })));
  }
  const reveals = doc.reveals ?? [];
  if (!Array.isArray(reveals) || !reveals.every(isReveal)) throw new StudyStoreError("mastery.json holds a reveal that does not read");
  return { histories: out, reveals: reveals.map((r) => ({ at: r.at, problem: r.problem })) };
}

export function masteryText(histories: Histories, reveals: readonly Reveal[] = []): string {
  const doc = { v: MASTERY_VERSION, histories: Object.fromEntries(histories), ...(reveals.length > 0 ? { reveals } : {}) };
  return JSON.stringify(doc) + "\n";
}

export function createStudy(deps: StudyDeps): Study {
  const maxMastery = deps.maxMasteryBytes ?? MAX_MASTERY_BYTES;
  let graphCache: Graph | null = null;
  let masteryCache: MasteryDoc | null = null;
  // Writes go one at a time, so two cannot overwrite each other or share a temporary file.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = turn.then(work);
    turn = run.catch(() => undefined);
    return run;
  };

  const graph = async (): Promise<Graph> => {
    if (graphCache !== null) return graphCache;
    const text = await deps.graphFile.read();
    if (text === null) return emptyGraph();
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new StudyStoreError("graph.json is not JSON");
    }
    const read = readGraph(value);
    if (!read.ok) throw new StudyStoreError("graph.json is not a karta graph");
    graphCache = read.value;
    return read.value;
  };

  const masteryDoc = async (): Promise<MasteryDoc> => {
    masteryCache ??= readMastery(await deps.masteryFile.read());
    return masteryCache;
  };
  const histories = async (): Promise<Histories> => (await masteryDoc()).histories;

  /** Writes the mastery file whole, refused past its cap, then keeps it as the cache. */
  const keep = async (doc: MasteryDoc): Promise<void> => {
    const text = masteryText(doc.histories, doc.reveals);
    if (new TextEncoder().encode(text).length > maxMastery) throw new StudyFullError("the mastery history is full (" + maxMastery + " bytes)");
    await deps.masteryFile.write(text);
    masteryCache = doc;
  };

  const problemOf = async (id: string): Promise<Problem | null> => (await graph()).problems.find((p) => p.id === id) ?? null;

  const known = (g: Graph): Set<string> => new Set(g.concepts.map((c) => c.id));

  /** Mastered concepts of the graph, in graph order. */
  const masteredOf = (g: Graph, h: Histories, now: number): string[] => {
    const set = masteredSet({ histories: h, scheduler: deps.scheduler, now });
    return g.concepts.map((c) => c.id).filter((id) => set.has(id));
  };

  const dueOf = (g: Graph, h: Histories, now: number): Due[] => {
    const ids = known(g);
    return [...h]
      .filter(([id, events]) => ids.has(id) && events.length > 0)
      .map(([id, history]) => ({ id, at: deps.scheduler.state({ history, now }).due }))
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  };

  const mastered = async (): Promise<string[]> => masteredOf(await graph(), await histories(), deps.now());

  return {
    graph,
    async replaceGraph(value) {
      const read = readGraph(value);
      if (!read.ok) return { ok: false, faults: faultsOf(read.faults) };
      const faults = checkGraph(read.value);
      if (faults.length > 0) return { ok: false, faults: faultsOf(faults) };
      await inTurn(async () => {
        await deps.graphFile.write(toJson(read.value));
        graphCache = read.value;
      });
      return { ok: true, value: read.value };
    },
    mastered,
    async explain(id) {
      const g = await graph();
      if (!known(g).has(id)) return null;
      const result = explain(g, id, await mastered());
      return result.ok ? result : { ok: false, faults: faultsOf(result.faults) };
    },
    async next() {
      const g = await graph();
      const byId = new Map(g.concepts.map((c) => [c.id, c]));
      return frontier(g, await mastered()).map((id) => {
        const c = byId.get(id)!;
        return { id: c.id, title: c.title, one_line: c.one_line };
      });
    },
    async review(concept, grade) {
      const g = await graph();
      if (!known(g).has(concept)) return null;
      return inTurn(async () => {
        const now = deps.now();
        const before = await masteryDoc();
        const next: Histories = new Map([...before.histories].map(([k, v]) => [k, [...v]]));
        for (const { conceptId, event } of reviewEvents(g, { reviewed: concept, grade: GRADES[grade], at: now })) {
          next.set(conceptId, [...(next.get(conceptId) ?? []), event]);
        }
        await keep({ histories: next, reveals: before.reveals });
        return { mastered: masteredOf(g, next, now), due: dueOf(g, next, now) };
      });
    },
    async plan(input) {
      const g = await graph();
      const h = await histories();
      const now = deps.now();
      const result = plan(g, { ...input, mastered: masteredOf(g, h, now), start: now, reviews: { scheduler: deps.scheduler, histories: h } });
      return result.ok ? result : { ok: false, faults: faultsOf(result.faults) };
    },
    problem: problemOf,
    async reveal(id) {
      const found = await problemOf(id);
      if (found === null) return null;
      await inTurn(async () => {
        const before = await masteryDoc();
        await keep({ histories: before.histories, reveals: [...before.reveals, { at: deps.now(), problem: id }] });
      });
      return found;
    },
  };
}
