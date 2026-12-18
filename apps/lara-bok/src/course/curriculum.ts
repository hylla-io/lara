import {
  checkGraph, type Graph, type Lesson, placement, type ProbeAnswer, prerequisites, type ReviewEvent, type Scheduler, shortHash, simpleScheduler, type Tour,
} from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import type { StateStore } from "../state.ts";
import type { Held } from "./pieces.ts";
import type { SetKind } from "./problem-sets.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { graphLogKey, setAsideIfLibraryGrew } from "./set-aside.ts";

export const TRACK_GROUPS = ["relearn", "new", "fun"] as const;
export type TrackGroup = (typeof TRACK_GROUPS)[number];

/** One track of the course: what it covers, and the tracks whose units may come before its own. */
export interface TrackSpec {
  id: string;
  group: TrackGroup;
  /** At most six words: it is a karta tour title. */
  name: string;
  about: string;
  /** Tracks this one follows: a concept they teach may be needed here. */
  after: string[];
  /** A fun track holds problems from problem sets of these kinds; its units need teach no concept. */
  sets?: SetKind[];
}

/** This learner's tracks, from his own words: what he learned and forgot, what is new to him, and what is for fun. */
export const LEARNER_TRACKS: readonly TrackSpec[] = [
  { id: "precalculus", group: "relearn", name: "Precalculus", about: "functions, algebra of functions, exponentials and logarithms", after: [] },
  { id: "trigonometry", group: "relearn", name: "Trigonometry", about: "angles, the unit circle, trigonometric functions and identities", after: ["precalculus"] },
  { id: "calculus-1", group: "relearn", name: "Calculus 1", about: "limits, continuity, derivatives and their uses", after: ["precalculus", "trigonometry"] },
  { id: "calculus-2", group: "relearn", name: "Calculus 2", about: "integrals, techniques of integration, sequences and series", after: ["calculus-1"] },
  { id: "calculus-3", group: "relearn", name: "Calculus 3", about: "vectors, functions of several variables, multiple integrals, vector calculus", after: ["calculus-2"] },
  { id: "differential-equations", group: "relearn", name: "Differential equations", about: "first-order and linear equations, systems, Laplace transforms", after: ["calculus-2"] },
  { id: "proof-writing", group: "new", name: "Proof writing", about: "logic, sets, functions, direct proof, contradiction, induction", after: [] },
  { id: "linear-algebra", group: "new", name: "Linear algebra", about: "vector spaces, linear maps, matrices, determinants, eigenvalues", after: ["proof-writing"] },
  { id: "abstract-algebra", group: "new", name: "Abstract algebra", about: "groups, rings, fields, homomorphisms", after: ["proof-writing", "linear-algebra"] },
  { id: "applied-mathematics", group: "new", name: "Applied mathematics", about: "modelling with differential equations and linear algebra", after: ["differential-equations", "linear-algebra"] },
  { id: "puzzles", group: "fun", name: "Puzzles", about: "puzzles from the puzzle collections", after: [], sets: ["puzzle"] },
  { id: "olympiad", group: "fun", name: "Olympiad problems", about: "olympiad problems by year", after: [], sets: ["olympiad"] },
];

export interface Reading {
  source: string;
  chapter: string | null;
  section: string | null;
}

/** One unit of a track: the concepts it teaches in order, what to read, the problems, and what to review. */
export interface Unit {
  id: string;
  title: string;
  concepts: string[];
  readings: Reading[];
  problems: string[];
  /** Concepts of earlier units due for review by spaced repetition when this unit is studied. */
  reviews: string[];
}

export interface Track {
  id: string;
  group: TrackGroup;
  name: string;
  units: Unit[];
  /** Problems to try first: a unit whose concepts they show are known may be skipped. Empty for a fun track. */
  placement: string[];
  /** True when no book or set of the library covers the track yet. */
  empty: boolean;
}

export interface Curriculum {
  format: "lara-bok-curriculum";
  version: 1;
  /** How the review points were placed: the scheduler and the days each unit takes. */
  reviews: { scheduler: string; daysPerUnit: number };
  tracks: Track[];
}

export const CURRICULUM_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["tracks"],
  properties: {
    tracks: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["id", "units"],
        properties: {
          id: { type: "string" },
          units: {
            type: "array",
            items: {
              type: "object", additionalProperties: false, required: ["title", "concepts", "readings", "problems"],
              properties: {
                title: { type: "string" },
                concepts: { type: "array", items: { type: "string" } },
                readings: {
                  type: "array",
                  items: {
                    type: "object", additionalProperties: false, required: ["source", "chapter", "section"],
                    properties: { source: { type: "string" }, chapter: { type: ["string", "null"] }, section: { type: ["string", "null"] } },
                  },
                },
                problems: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
      },
    },
  },
};

interface UnitAnswer {
  title: string;
  concepts: string[];
  readings: Reading[];
  problems: string[];
}

/** The message that asks for the curriculum: the tracks, then every concept, place and problem by id. */
export function curriculumMessage(graph: Graph, tracks: readonly TrackSpec[], setProblems: ReadonlyMap<string, SetKind>): string {
  const needs = (id: string): string => graph.edges.filter((e) => e.kind === "prereq" && e.to === id).map((e) => e.from).join(", ");
  const places = new Set<string>();
  for (const c of graph.concepts) for (const s of c.spans) places.add(JSON.stringify([s.source, s.chapter ?? null, s.section ?? null]));
  return [
    "Task: plan this learner's course as tracks of units, using only the ids below. Give every track once, in the order listed.",
    "A unit: a title of at most 6 words, the concepts it teaches in teaching order, readings (source, chapter, section exactly as listed), and problems.",
    "No unit may teach a concept before what it needs: a needed concept must come in an earlier unit, earlier in the same unit, or in a track this track comes after.",
    "A fun track teaches no concepts: its units hold only problems from the problem sets of its kind.",
    "Give a track no units when the lists hold nothing for it.",
    "Tracks:\n" + tracks.map((t) => "- " + t.id + " (" + t.group + "): " + t.about + (t.after.length > 0 ? "; comes after " + t.after.join(", ") : "") + (t.sets ? "; problem sets: " + t.sets.join(", ") : "")).join("\n"),
    "Concepts (id: title; needs):\n" + graph.concepts.map((c) => "- " + c.id + ": " + c.title + (needs(c.id) !== "" ? "; needs " + needs(c.id) : "")).join("\n"),
    "Places to read (source, chapter, section):\n" + [...places].map((p) => "- " + p).join("\n"),
    "Problems (id: concepts; difficulty; set kind):\n" + graph.problems.map((p) => "- " + p.id + ": " + p.concepts.join(", ") + "; " + p.difficulty + (setProblems.has(p.id) ? "; " + setProblems.get(p.id) : "; book")).join("\n"),
  ].join("\n\n");
}

/**
 * Every rule a curriculum answer breaks, or the tracks it gives. Each listed track exactly once;
 * every id names a concept, problem or reading place of the graph; a fun track holds only
 * problems of its kind of set and no concepts; a concept taught once per track; and no unit
 * before what it needs: each prerequisite (karta's, transitive) of a concept is taught earlier in
 * the track, earlier in the unit, or in a track this one comes after.
 */
export function readCurriculum(json: unknown, graph: Graph, tracks: readonly TrackSpec[], setProblems: ReadonlyMap<string, SetKind>): Checked<Map<string, UnitAnswer[]>> {
  const shape = checkJson(CURRICULUM_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const answer = (json as { tracks: { id: string; units: UnitAnswer[] }[] }).tracks;
  const faults: string[] = [];
  const byId = new Map<string, UnitAnswer[]>();
  for (const t of tracks) {
    const given = answer.filter((a) => a.id === t.id);
    if (given.length !== 1) faults.push("track " + t.id + " is given " + given.length + " times; give it exactly once");
    else byId.set(t.id, given[0]!.units);
  }
  for (const a of answer) if (!tracks.some((t) => t.id === a.id)) faults.push("track " + a.id.slice(0, 40) + " is not one of the tracks");
  const concepts = new Set(graph.concepts.map((c) => c.id));
  const problems = new Map(graph.problems.map((p) => [p.id, p]));
  const places = new Set<string>();
  for (const c of graph.concepts)
    for (const s of c.spans) {
      places.add(JSON.stringify([s.source, s.chapter ?? null, s.section ?? null]));
      places.add(JSON.stringify([s.source, s.chapter ?? null, null]));
    }
  const taughtIn = new Map<string, Set<string>>();
  for (const [id, units] of byId) taughtIn.set(id, new Set(units.flatMap((u) => u.concepts)));
  const before = (id: string, seen = new Set<string>()): Set<string> => {
    for (const a of tracks.find((t) => t.id === id)?.after ?? []) if (!seen.has(a)) { seen.add(a); before(a, seen); }
    return seen;
  };
  for (const t of tracks) {
    const units = byId.get(t.id);
    if (units === undefined) continue;
    const earlier = new Set<string>();
    for (const a of before(t.id)) for (const c of taughtIn.get(a) ?? []) earlier.add(c);
    const taught = new Set<string>();
    for (const [n, u] of units.entries()) {
      const where = t.id + " unit " + (n + 1);
      if (t.sets !== undefined && u.concepts.length > 0) faults.push(where + ": a fun track teaches no concepts");
      for (const c of u.concepts) {
        if (!concepts.has(c)) {
          faults.push(where + ": " + c.slice(0, 60) + " is not a concept id");
          continue;
        }
        if (taught.has(c)) faults.push(where + ": " + c + " is taught twice in this track");
        for (const p of prerequisites(graph, c))
          if (!taught.has(p) && !earlier.has(p)) faults.push(where + ": " + c + " needs " + p + ", which is not taught before it in this track or a track it comes after");
        taught.add(c);
      }
      for (const r of u.readings)
        if (!places.has(JSON.stringify([r.source, r.chapter, r.section]))) faults.push(where + ": the reading " + JSON.stringify([r.source, r.chapter, r.section]).slice(0, 120) + " is not a place in the graph");
      for (const pid of u.problems) {
        const p = problems.get(pid);
        if (p === undefined) {
          faults.push(where + ": " + pid.slice(0, 60) + " is not a problem id");
          continue;
        }
        const kind = setProblems.get(pid);
        if (t.sets !== undefined) {
          if (kind === undefined || !t.sets.includes(kind)) faults.push(where + ": " + pid + " is not from a problem set of this track's kind");
        } else {
          // Every concept the problem names must be taught by now, not only one of them.
          const missing = p.concepts.filter((c) => !taught.has(c) && !earlier.has(c));
          if (p.concepts.length === 0) faults.push(where + ": " + pid + " exercises nothing taught by now");
          else if (missing.length > 0) faults.push(where + ": " + pid + " needs " + missing.join(", ") + ", not taught by now");
        }
      }
    }
  }
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: byId };
}

/**
 * Review points by spaced repetition: unit n is studied on day n times daysPerUnit; a concept
 * taught there is reviewed in the first later unit whose day it is due by, as the scheduler says
 * after a good review each time. No clock: day 0 is time 0.
 */
export function reviewPoints(units: readonly { concepts: readonly string[] }[], scheduler: Scheduler, daysPerUnit: number): string[][] {
  const DAY = 86_400_000;
  const histories = new Map<string, ReviewEvent[]>();
  return units.map((u, n) => {
    const at = n * daysPerUnit * DAY;
    const due = [...histories].filter(([, h]) => scheduler.state({ history: h, now: at }).due <= at).map(([id]) => id);
    for (const id of due) histories.get(id)!.push({ at, grade: 3, credit: 1 });
    for (const id of u.concepts) if (!histories.has(id)) histories.set(id, [{ at, grade: 3, credit: 1 }]);
    return due;
  });
}

/** One problem per unit to try first: of the unit's problems, the one nearest difficulty 3, then the first. */
export function placementProbes(graph: Graph, units: readonly Unit[]): string[] {
  const byId = new Map(graph.problems.map((p) => [p.id, p]));
  return units.flatMap((u) => {
    const pool = u.problems.map((id) => byId.get(id)).filter((p) => p !== undefined);
    if (u.concepts.length === 0 || pool.length === 0) return [];
    return [[...pool].sort((a, b) => Math.abs(a.difficulty - 3) - Math.abs(b.difficulty - 3))[0]!.id];
  });
}

/** The units of a track the learner may skip after the placement check: those whose concepts karta's placement puts as mastered. */
export function skippableUnits(graph: Graph, track: Track, answers: readonly ProbeAnswer[]): string[] {
  const placed = placement(graph, answers);
  if (!placed.ok) throw new Error("lara-bok: " + placed.faults[0]!.message);
  const mastered = new Set(placed.value.mastered);
  return track.units.filter((u) => u.concepts.length > 0 && u.concepts.every((c) => mastered.has(c))).map((u) => u.id);
}

/** The curriculum as karta lessons (one per unit) and tours (one per track that teaches concepts), so karta's checker can check it. */
export function curriculumGraph(graph: Graph, curriculum: Curriculum): Graph {
  const lessons: Lesson[] = curriculum.tracks.flatMap((t) =>
    t.units.map((u, n) => ({
      id: u.id, title: u.title, one_line: t.name + ", unit " + (n + 1),
      steps: [...u.concepts.map((c) => ({ kind: "concept" as const, concept: c })), ...u.problems.map((p) => ({ kind: "problem" as const, problem: p }))],
    })),
  );
  const tours: Tour[] = curriculum.tracks
    .filter((t) => t.units.some((u) => u.concepts.length > 0))
    .map((t) => ({ id: "tour/" + t.id, title: t.name, one_line: "The " + t.group + " track " + t.name, steps: t.units.flatMap((u) => u.concepts) }));
  return { ...graph, lessons: [...graph.lessons, ...lessons], tours: [...graph.tours, ...tours] };
}

export const CURRICULUM_TAG = "lara-bok:course-curriculum";

export interface CurriculumOptions {
  graph: Graph;
  model: Model;
  store: StateStore;
  calls: string;
  tracks?: readonly TrackSpec[];
  /** Problems that come from problem sets, by id, with their set's kind. */
  setProblems: ReadonlyMap<string, SetKind>;
  scheduler?: Scheduler;
  daysPerUnit?: number;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  /** Told in one line when a call log written for a smaller library is set aside. */
  onSetAside?: (line: string) => void;
}

export interface CurriculumResult {
  curriculum: Curriculum | null;
  /** The graph with the curriculum's lessons and tours, checked by karta; null when held. */
  graph: Graph | null;
  held: Held[];
  usage: Usage;
}

/**
 * Stage D: the model plans the tracks as units from the graph; the plan is checked by rule
 * (readCurriculum) and, as lessons and tours, by karta's checker; asked again once with the
 * faults, then held. Review points and placement checks are added by rule, not by the model.
 */
export async function planCurriculum(o: CurriculumOptions): Promise<CurriculumResult> {
  const tracks = o.tracks ?? LEARNER_TRACKS;
  const scheduler = o.scheduler ?? simpleScheduler();
  const daysPerUnit = o.daysPerUnit ?? 2;
  const message = curriculumMessage(o.graph, tracks, o.setProblems);
  const base = "curriculum-" + shortHash(message);
  const key = graphLogKey(base, o.graph);
  await setAsideIfLibraryGrew({ store: o.store, path: o.calls, key, base, graph: o.graph, say: o.onSetAside ?? (() => {}), what: "curriculum" });
  const log = await CallLog.open({
    store: o.store, path: o.calls, key, olderKeys: [base], model: o.model, tag: CURRICULUM_TAG,
    otherJob: "lara-bok: the curriculum call log belongs to another graph; the graph changed since it was written",
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  if (log.blocked.has(0) && o.retryLost !== true) throw new Error(lostMessage(0));
  const build = (units: Map<string, UnitAnswer[]>): { curriculum: Curriculum; graph: Graph } => {
    const out: Track[] = tracks.map((t) => {
      const given = units.get(t.id) ?? [];
      const reviews = reviewPoints(given, scheduler, daysPerUnit);
      const us: Unit[] = given.map((u, n) => ({ id: "unit/" + t.id + "/" + (n + 1), title: u.title, concepts: u.concepts, readings: u.readings, problems: u.problems, reviews: reviews[n]! }));
      return { id: t.id, group: t.group, name: t.name, units: us, placement: t.sets !== undefined ? [] : placementProbes(o.graph, us), empty: us.length === 0 };
    });
    const curriculum: Curriculum = { format: "lara-bok-curriculum", version: 1, reviews: { scheduler: scheduler.name, daysPerUnit }, tracks: out };
    return { curriculum, graph: curriculumGraph(o.graph, curriculum) };
  };
  const check = (r: Response): Checked<{ curriculum: Curriculum; graph: Graph }> => {
    const read = readCurriculum(jsonOf(r), o.graph, tracks, o.setProblems);
    if (!read.ok) return read;
    const built = build(read.value);
    const faults = checkGraph(built.graph).map((f) => f.message);
    return faults.length > 0 ? { ok: false, faults } : { ok: true, value: built };
  };
  const done = await askTwice(log, 0, { system: GRAPH_BUILDER_SYSTEM, json: { schema: CURRICULUM_SCHEMA, name: "curriculum" }, temperature: 0 },
    userMessage(message), check, (u) => addUsage(usage, u));
  if (!done.ok) return { curriculum: null, graph: null, held: [{ stage: "D", what: "the curriculum", faults: done.faults }], usage };
  return { curriculum: done.value.curriculum, graph: done.value.graph, held: [], usage };
}
