import {
  checkGraph, DEFAULT_LIMITS, type Graph, type Lesson, placement, type ProbeAnswer, type ReviewEvent, type Scheduler, shortHash, simpleScheduler, type Span, type Tour,
} from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { addUsage, askTwice, CallLog, type Checked, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { hash53 } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Held } from "./pieces.ts";
import type { SetKind } from "./problem-sets.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { type Routed, routeConcepts, TOPIC_HELD_REASON, teachingOrder } from "./routing.ts";
import { topicLayout } from "./topics.ts";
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
  /** Words (a case-blind regular expression) that name a book of this track in the book's title. */
  books?: string;
  /** Chapters this track takes from books of other tracks: words matched against the chapter's title, and the tracks it takes them from. */
  chapters?: { words: string; from: string[] };
}

/** This learner's tracks, from his own words: what he learned and forgot, what is new to him, and what is for fun. */
export const LEARNER_TRACKS: readonly TrackSpec[] = [
  { id: "precalculus", group: "relearn", name: "Precalculus", about: "functions, algebra of functions, exponentials and logarithms", after: [], books: "pre-?calculus|college algebra" },
  {
    id: "trigonometry", group: "relearn", name: "Trigonometry", about: "angles, the unit circle, trigonometric functions and identities", after: ["precalculus"],
    books: "trigonometr|\\bangles\\b", chapters: { words: "trigonometr|periodic functions", from: ["precalculus"] },
  },
  {
    id: "calculus-1", group: "relearn", name: "Calculus 1", about: "limits, continuity, derivatives and their uses", after: ["precalculus", "trigonometry"],
    books: "calculus,? (?:volume )?(?:1|i|one)\\b|^calculus$|single[- ]variable calculus", chapters: { words: "introduction to calculus|^limits\\b", from: ["precalculus"] },
  },
  { id: "calculus-2", group: "relearn", name: "Calculus 2", about: "integrals, techniques of integration, sequences and series", after: ["calculus-1"], books: "calculus,? (?:volume )?(?:2|ii|two)\\b" },
  {
    id: "calculus-3", group: "relearn", name: "Calculus 3", about: "vectors, functions of several variables, multiple integrals, vector calculus", after: ["calculus-2"],
    books: "calculus,? (?:volume )?(?:3|iii|three)\\b|multivariable|vector calculus",
  },
  {
    id: "differential-equations", group: "relearn", name: "Differential equations", about: "first-order and linear equations, systems, Laplace transforms", after: ["calculus-2"],
    books: "differential equations|diffy ?qs|\\bodes?\\b",
  },
  { id: "proof-writing", group: "new", name: "Proof writing", about: "logic, sets, functions, direct proof, contradiction, induction", after: [], books: "\\bproofs?\\b|mathematical reasoning|transition to (?:advanced|higher) mathematics" },
  { id: "linear-algebra", group: "new", name: "Linear algebra", about: "vector spaces, linear maps, matrices, determinants, eigenvalues", after: ["proof-writing"], books: "linear algebra" },
  { id: "abstract-algebra", group: "new", name: "Abstract algebra", about: "groups, rings, fields, homomorphisms", after: ["proof-writing", "linear-algebra"], books: "abstract algebra|group theory|rings and fields" },
  {
    id: "real-analysis", group: "new", name: "Real analysis", about: "the real numbers, sequences and series, continuity, the derivative and the integral made rigorous, metric spaces",
    after: ["proof-writing", "calculus-1"], books: "\\banalysis\\b",
  },
  {
    id: "applied-mathematics", group: "new", name: "Applied mathematics", about: "modelling with differential equations, linear algebra and algebra: codes and cryptography",
    after: ["differential-equations", "linear-algebra", "abstract-algebra"], books: "applied math|mathematical modell?ing",
    chapters: { words: "cryptograph|coding theory|modell?ing", from: ["differential-equations", "linear-algebra", "abstract-algebra"] },
  },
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
  /** What the unit's concepts need from other tracks: the concept and its track (null when it is held). */
  needsFrom: { concept: string; track: string | null }[];
  /** A fun track's unit: the contest or book it belongs to, for a page that groups units. */
  group?: string;
  /** A fun track's unit: the concepts its problems are tied to, most often first. It teaches none of them (concepts stays empty). */
  ties?: string[];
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
  /**
   * A fun track's problems by topic, a second view of the same problems as its units: each topic of
   * the course's list (topics.ts) its problems are tied to, and each other concept tied to at least
   * MIN_TOPIC_PROBLEMS of them; the group with the most problems first. A problem tied to two
   * topics is in both. Absent for a teaching track.
   */
  topics?: TopicGroup[];
  /** A fun track's problems in no topic group, in the track's order. Absent for a teaching track. */
  topicless?: string[];
}

/** One topic of a fun track: the concept and the track's problems tied to it, in the track's order. */
export interface TopicGroup {
  concept: string;
  problems: string[];
  /** True for a topic of the course's list (its own node, or the book concept that is the idea). */
  topic: boolean;
}

export interface Curriculum {
  format: "lara-bok-curriculum";
  version: 1;
  /** How the review points were placed: the scheduler and the days each unit takes. */
  reviews: { scheduler: string; daysPerUnit: number };
  tracks: Track[];
  /** Concepts placed in no track, each with the reason. Every other concept is in exactly one unit. */
  held: { concept: string; reason: string }[];
}

/** The most concepts one call groups: about 2,500 tokens in and 600 out, so one bad answer costs little. */
export const DEFAULT_PART_CONCEPTS = 120;
/** A unit holds this many concepts at most; a longer one is cut in parts by rule. */
export const MAX_UNIT_CONCEPTS = 14;
/** Book problems a unit lists at most; every problem stays on its concepts' pages. */
export const MAX_UNIT_PROBLEMS = 6;
/** Problems of a fun track's unit at most, when it is cut by rule (a run of a puzzle book, a long heading or topic). */
export const FUN_UNIT_PROBLEMS = 10;
/** A puzzle book's topic (its problems' most common tied concept) makes a unit of its own from this many problems. */
export const MIN_TOPIC_PROBLEMS = 3;
/** Concepts a fun unit lists as its ties at most. */
export const MAX_UNIT_TIES = 6;

/** A fun track's unit by rule, before its id: a title, its group, its problems in order and the concepts they are tied to. */
export interface SetUnit {
  title: string;
  group: string;
  problems: string[];
  ties: string[];
}

const yearOf = (chapter: string | undefined): number | null => {
  const m = /\b((?:19|20)\d{2})$/u.exec(chapter ?? "");
  return m ? Number(m[1]) : null;
};
const numberOf = (p: Graph["problems"][number]): string => /^Problem\s+(.+)$/u.exec(p.span?.section ?? "")?.[1] ?? p.id.split("/").pop()!;

/**
 * A fun track's problems by topic (Track.topics): the groups and the problems in none. A concept
 * of the topic list (topicIds) makes a group from one problem, any other concept from
 * MIN_TOPIC_PROBLEMS. Most problems first; equal groups by the first problem's place.
 */
export function topicGroups(problems: readonly Graph["problems"][number][], topicIds: ReadonlySet<string>): { topics: TopicGroup[]; topicless: string[] } {
  const by = new Map<string, string[]>();
  const first = new Map<string, number>();
  problems.forEach((p, i) => {
    for (const c of new Set(p.concepts)) {
      by.set(c, [...(by.get(c) ?? []), p.id]);
      if (!first.has(c)) first.set(c, i);
    }
  });
  const topics = [...by].filter(([c, ps]) => topicIds.has(c) || ps.length >= MIN_TOPIC_PROBLEMS)
    .sort((a, b) => b[1].length - a[1].length || first.get(a[0])! - first.get(b[0])!)
    .map(([concept, ps]) => ({ concept, problems: ps, topic: topicIds.has(concept) }));
  const grouped = new Set(topics.flatMap((g) => g.problems));
  return { topics, topicless: problems.filter((p) => !grouped.has(p.id)).map((p) => p.id) };
}

/** The concepts some problems are tied to, most often first, ties by first seen, at most MAX_UNIT_TIES. */
export function unitTies(problems: readonly Graph["problems"][number][]): string[] {
  const n = new Map<string, number>();
  for (const p of problems) for (const c of new Set(p.concepts)) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, MAX_UNIT_TIES).map(([c]) => c);
}

/**
 * A fun track's units by rule, every problem in exactly one. Problems keep the order of their
 * sets (the course file's order). Olympiad problems: one unit per contest and year ("IMO
 * 1976"), contests in the course's order, years ascending, grouped by contest. Puzzles: grouped
 * by book; within a book, by the book's own headings where its file has them (cut into runs of
 * FUN_UNIT_PROBLEMS); else a topic of at least MIN_TOPIC_PROBLEMS problems (each tied problem
 * counted under its concept most common in the book) is a unit named by the concept, and the
 * rest go in runs of at most FUN_UNIT_PROBLEMS in the book's order ("Problems 11–20"). A book's
 * units follow the place of their first problem. Each unit lists its ties (unitTies).
 */
export function setUnits(graph: Graph, problems: readonly Graph["problems"][number][], kind: SetKind): SetUnit[] {
  const titleOf = new Map(graph.concepts.map((c) => [c.id, c.title]));
  const bySource = new Map<string, Graph["problems"][number][]>();
  for (const p of problems) {
    const s = p.span?.source ?? "";
    bySource.set(s, [...(bySource.get(s) ?? []), p]);
  }
  const out: SetUnit[] = [];
  const cut = (title: string, group: string, ps: readonly Graph["problems"][number][]): SetUnit[] => {
    const parts: SetUnit[] = [];
    for (let i = 0; i < ps.length; i += FUN_UNIT_PROBLEMS) parts.push({ title, group, problems: ps.slice(i, i + FUN_UNIT_PROBLEMS).map((p) => p.id), ties: unitTies(ps.slice(i, i + FUN_UNIT_PROBLEMS)) });
    if (parts.length > 1) parts.forEach((u, k) => (u.title = title + " (" + (k + 1) + ")"));
    return parts;
  };
  for (const [source, ps] of bySource) {
    const sourceTitle = graph.sources.find((s) => s.id === source)?.title ?? source;
    if (kind === "olympiad") {
      const byChapter = new Map<string, Graph["problems"][number][]>();
      for (const p of ps) {
        const c = p.span?.chapter ?? sourceTitle;
        byChapter.set(c, [...(byChapter.get(c) ?? []), p]);
      }
      const chapters = [...byChapter.keys()];
      const order = chapters.map((c, i) => ({ c, i, y: yearOf(c) })).sort((a, b) => (a.y ?? Infinity) - (b.y ?? Infinity) || a.i - b.i);
      const group = (chapters[0] ?? sourceTitle).replace(/\s+(?:19|20)\d{2}$/u, "");
      for (const { c } of order) {
        const mine = byChapter.get(c)!;
        out.push({ title: c, group, problems: mine.map((p) => p.id), ties: unitTies(mine) });
      }
      continue;
    }
    const group = (ps[0]?.span?.chapter ?? sourceTitle);
    const at = new Map(ps.map((p, i) => [p.id, i]));
    const units: SetUnit[] = [];
    if (ps.some((p) => p.local?.heading !== undefined)) {
      let run: Graph["problems"][number][] = [];
      let heading: string | undefined;
      const flush = (): void => {
        if (run.length > 0) units.push(...cut(heading ?? "Problems " + numberOf(run[0]!) + "–" + numberOf(run[run.length - 1]!), group, run));
        run = [];
      };
      for (const p of ps) {
        if (p.local?.heading !== heading) (flush(), (heading = p.local?.heading));
        run.push(p);
      }
      flush();
    } else {
      const freq = new Map<string, number>();
      for (const p of ps) for (const c of new Set(p.concepts)) freq.set(c, (freq.get(c) ?? 0) + 1);
      const topicOf = (p: Graph["problems"][number]): string | null => p.concepts.reduce<string | null>((best, c) => (best === null || (freq.get(c) ?? 0) > (freq.get(best) ?? 0) ? c : best), null);
      const byTopic = new Map<string, Graph["problems"][number][]>();
      for (const p of ps) {
        const t = topicOf(p);
        if (t !== null) byTopic.set(t, [...(byTopic.get(t) ?? []), p]);
      }
      const inTopic = new Set<string>();
      for (const [t, mine] of byTopic) {
        if (mine.length < MIN_TOPIC_PROBLEMS) continue;
        units.push(...cut(titleOf.get(t) ?? t, group, mine));
        for (const p of mine) inTopic.add(p.id);
      }
      const rest = ps.filter((p) => !inTopic.has(p.id));
      for (let i = 0; i < rest.length; i += FUN_UNIT_PROBLEMS) {
        const run = rest.slice(i, i + FUN_UNIT_PROBLEMS);
        const a = numberOf(run[0]!);
        const b = numberOf(run[run.length - 1]!);
        units.push({ title: a === b ? "Problem " + a : "Problems " + a + "–" + b, group, problems: run.map((p) => p.id), ties: unitTies(run) });
      }
    }
    units.sort((x, y) => at.get(x.problems[0]!)! - at.get(y.problems[0]!)!);
    out.push(...units);
  }
  return out;
}

export const UNITS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["units"],
  properties: {
    units: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["title", "concepts"],
        properties: { title: { type: "string" }, concepts: { type: "array", items: { type: "integer" } } },
      },
    },
  },
};

/** One call of stage D: one part of one track, its concepts in a teaching order, and the message that asks for its units. */
export interface CurriculumPart {
  track: string;
  /** 1-based, of parts. */
  part: number;
  parts: number;
  concepts: string[];
  /** For each concept, the indices (into concepts) of the concepts of this part it needs; always earlier. */
  needs: number[][];
  message: string;
  /** A hash of the message: the part's answer in the call log belongs to this part only. */
  key: string;
}

export interface CurriculumLayout {
  routed: Routed;
  /** The concepts of each teaching track, in teaching order. */
  byTrack: Map<string, string[]>;
  parts: CurriculumPart[];
  /** Concepts left out: no track fits, or a prerequisite cycle. */
  held: { concept: string; reason: string }[];
}

export interface LayoutOptions {
  /** The track a book belongs to, by source id, from course.json; it wins over the title's words. */
  bookTracks?: ReadonlyMap<string, string>;
  partConcepts?: number;
}

const placeOf = (graph: Graph, id: string, concepts: ReadonlyMap<string, Graph["concepts"][number]>, places?: ReadonlyMap<string, Span>): string => {
  const s = places?.get(id) ?? concepts.get(id)?.spans[0];
  if (s === undefined) return "(no place)";
  const title = graph.sources.find((x) => x.id === s.source)?.title ?? s.source;
  return [title, s.chapter, s.section].filter((x): x is string => typeof x === "string" && x !== "").join(" / ");
};

/** A track's concepts cut into parts of at most max, a cut put at a change of chapter when one falls in the part's last third. */
function cutParts(ids: readonly string[], max: number, chapterOf: (id: string) => string): string[][] {
  const out: string[][] = [];
  let at = 0;
  while (at < ids.length) {
    if (ids.length - at <= max) {
      out.push(ids.slice(at));
      break;
    }
    let cut = at + max;
    for (let i = at + max - 1; i > at + Math.floor((2 * max) / 3); i--)
      if (chapterOf(ids[i]!) !== chapterOf(ids[i - 1]!)) {
        cut = i;
        break;
      }
    out.push(ids.slice(at, cut));
    at = cut;
  }
  // A short tail joins the part before it when the two still fit in a part and a quarter.
  if (out.length > 1 && out.at(-1)!.length < 12 && out.at(-1)!.length + out.at(-2)!.length <= Math.ceil(max * 1.25)) out.splice(-2, 2, [...out.at(-2)!, ...out.at(-1)!]);
  return out;
}

/** The message that asks for one part's units: the concepts numbered, under the place each is taught, with what each needs by number. */
export function partMessage(graph: Graph, spec: TrackSpec, part: number, parts: number, ids: readonly string[], needs: readonly number[][], places?: ReadonlyMap<string, Span>): string {
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const lines: string[] = [];
  let place = "";
  ids.forEach((id, i) => {
    const here = placeOf(graph, id, concepts, places);
    if (here !== place) {
      lines.push("", "[" + here + "]");
      place = here;
    }
    const n = needs[i]!;
    lines.push(i + 1 + ". " + (concepts.get(id)?.title ?? id) + (n.length > 0 ? " (needs " + n.map((k) => k + 1).join(", ") + ")" : ""));
  });
  return [
    'Task: group the concepts of the track "' + spec.name + '" (' + spec.about + ") into units for one learner" + (parts > 1 ? "; this is part " + part + " of " + parts + " of the track" : "") + ".",
    "A unit is 5 to 12 concepts that are learned together, with a title of at most 6 words that names what it teaches.",
    "Give the units in teaching order, each unit's concepts in teaching order, by their numbers. Use every number from 1 to " + ids.length + " exactly once.",
    "Keep the order below where you can: it already puts each concept after what it needs. A concept must never come before a concept it needs.",
    "Concepts, under the book, chapter and section where each is taught:",
    ...lines,
  ].join("\n");
}

/**
 * Stage D's layout, by rule and with no call: each concept's track (routeConcepts), one teaching
 * order of the whole graph (teachingOrder), and each track cut into parts, one call each.
 */
export function curriculumLayout(graph: Graph, tracks: readonly TrackSpec[], o: LayoutOptions = {}): CurriculumLayout {
  const routed = routeConcepts(graph, tracks, o.bookTracks);
  const { order, cyclic } = teachingOrder(graph);
  const cyc = new Set(cyclic);
  const held = [...routed.held, ...cyclic.filter((id) => routed.track.has(id)).map((concept) => ({ concept, reason: "it is in a prerequisite cycle, or needs a concept that is" }))];
  const byTrack = new Map<string, string[]>();
  for (const id of order) {
    const t = routed.track.get(id);
    if (t === undefined || cyc.has(id)) continue;
    const list = byTrack.get(t);
    if (list === undefined) byTrack.set(t, [id]);
    else list.push(id);
  }
  const ranked = new Map(tracks.flatMap((t) => (byTrack.has(t.id) ? [[t.id, byTrack.get(t.id)!] as const] : [])));
  byTrack.clear();
  for (const [t, ids] of ranked) byTrack.set(t, ids);
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const spanOf = (id: string): Span | undefined => routed.place.get(id) ?? concepts.get(id)?.spans[0];
  const chapterOf = (id: string): string => JSON.stringify([spanOf(id)?.source, spanOf(id)?.chapter]);
  const needsOf = new Map<string, string[]>();
  for (const e of graph.edges) if (e.kind === "prereq") needsOf.set(e.to, [...(needsOf.get(e.to) ?? []), e.from]);
  const parts: CurriculumPart[] = [];
  for (const spec of tracks) {
    const ids = byTrack.get(spec.id);
    if (ids === undefined) continue;
    const cut = cutParts(ids, o.partConcepts ?? DEFAULT_PART_CONCEPTS, chapterOf);
    cut.forEach((part, k) => {
      const at = new Map(part.map((id, i) => [id, i]));
      const needs = part.map((id) => [...new Set((needsOf.get(id) ?? []).flatMap((n) => (at.has(n) ? [at.get(n)!] : [])))].sort((a, b) => a - b));
      const message = partMessage(graph, spec, k + 1, cut.length, part, needs, routed.place);
      parts.push({ track: spec.id, part: k + 1, parts: cut.length, concepts: part, needs, message, key: shortHash(message) });
    });
  }
  return { routed, byTrack, parts, held };
}

interface UnitAnswer {
  title: string;
  concepts: number[];
}

/**
 * A part's answer read: its shape, then every number once, none unknown, each unit at most
 * MAX_UNIT_CONCEPTS, no concept before what it needs. A few faults are repaired by rule
 * (repairUnits), so the answer is kept with the count; more than a tenth of the part (at least
 * three) and it is refused with every fault, to be asked again.
 */
export function readUnits(json: unknown, part: Pick<CurriculumPart, "concepts" | "needs">): Checked<UnitAnswer[]> {
  const shape = checkJson(UNITS_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const units = (json as { units: UnitAnswer[] }).units;
  const n = part.concepts.length;
  const faults: string[] = [];
  const where = new Map<number, number>();
  units.forEach((u, k) => {
    if (u.title.trim() === "") faults.push("unit " + (k + 1) + " has no title");
    if (u.concepts.length > MAX_UNIT_CONCEPTS) faults.push("unit " + (k + 1) + " holds " + u.concepts.length + " concepts; at most " + MAX_UNIT_CONCEPTS);
    for (const x of u.concepts) {
      if (!Number.isInteger(x) || x < 1 || x > n) faults.push(String(x).slice(0, 12) + " is not one of the numbers 1 to " + n);
      else if (where.has(x - 1)) faults.push(x + " is given twice");
      else where.set(x - 1, where.size);
    }
  });
  for (let i = 0; i < n; i++) if (!where.has(i)) faults.push(i + 1 + " is missing");
  for (let i = 0; i < n; i++)
    for (const k of part.needs[i]!)
      if (where.has(i) && where.has(k) && where.get(k)! > where.get(i)!) faults.push(i + 1 + " comes before " + (k + 1) + ", which it needs");
  if (faults.length > Math.max(3, Math.ceil(n / 10))) return { ok: false, faults };
  return { ok: true, value: units, ...(faults.length > 0 ? { itemsAtFault: faults.length } : {}) };
}

/** A title of at most the words karta allows a lesson. */
function title(text: string, fallback: string): string {
  const w = text.trim().split(/\s+/u).filter((x) => x !== "");
  return (w.length > 0 ? w : fallback.split(/\s+/u)).slice(0, DEFAULT_LIMITS.titleWords).join(" ");
}

/**
 * A part's units made sound by rule, whatever the answer: unknown numbers dropped, a number
 * given twice kept the first time, a missing one put just after the concept before it in the
 * teaching order, then each concept moved to no earlier unit than what it needs, each unit put in
 * an order that respects its needs, empty units dropped and long ones cut. Every concept of the
 * part is in exactly one unit. Indices are 0-based.
 */
export function repairUnits(n: number, needs: readonly number[][], answer: readonly UnitAnswer[]): { title: string; concepts: number[] }[] {
  const units = answer.map((u) => ({ title: u.title, concepts: [] as number[] }));
  const seen = new Set<number>();
  answer.forEach((u, k) => {
    for (const x of u.concepts) if (Number.isInteger(x) && x >= 1 && x <= n && !seen.has(x - 1)) (seen.add(x - 1), units[k]!.concepts.push(x - 1));
  });
  if (units.length === 0) units.push({ title: "", concepts: [] });
  for (let i = 0; i < n; i++) {
    if (seen.has(i)) continue;
    let j = i - 1;
    while (j >= 0 && !seen.has(j)) j--;
    if (j < 0) units[0]!.concepts.unshift(i);
    else {
      const u = units.find((x) => x.concepts.includes(j))!;
      u.concepts.splice(u.concepts.indexOf(j) + 1, 0, i);
    }
    seen.add(i);
  }
  // Each concept no earlier than its needs: the teaching order is 0..n-1, so needs are settled first.
  const unitOf = new Array<number>(n);
  const pos = new Array<number>(n);
  units.forEach((u, k) => u.concepts.forEach((i, p) => ((unitOf[i] = k), (pos[i] = p))));
  for (let i = 0; i < n; i++) for (const k of needs[i]!) if (unitOf[k]! > unitOf[i]!) (unitOf[i] = unitOf[k]!, (pos[i] = Number.MAX_SAFE_INTEGER));
  const out: { title: string; concepts: number[] }[] = [];
  units.forEach((u, k) => {
    const mine = [...Array(n).keys()].filter((i) => unitOf[i] === k).sort((a, b) => pos[a]! - pos[b]! || a - b);
    const done = new Set<number>();
    const ordered: number[] = [];
    while (ordered.length < mine.length) {
      const next = mine.find((i) => !done.has(i) && needs[i]!.every((x) => unitOf[x] !== k || done.has(x)))!;
      done.add(next);
      ordered.push(next);
    }
    if (ordered.length === 0) return;
    const pieces = Math.ceil(ordered.length / MAX_UNIT_CONCEPTS);
    const size = Math.ceil(ordered.length / pieces);
    for (let p = 0; p < pieces; p++) {
      const base = title(u.title, "Unit");
      out.push({ title: pieces === 1 ? base : base.split(" ").slice(0, DEFAULT_LIMITS.titleWords - 2).join(" ") + " (part " + (p + 1) + ")", concepts: ordered.slice(p * size, (p + 1) * size) });
    }
  });
  return out;
}

/** The section a concept is taught in, for a title by rule: its number and any "Chapter n." taken off. */
function sectionTitle(span: Span | undefined): string {
  const name = (span?.section ?? span?.chapter ?? "Concepts").replace(/^[\d.]+\s*/u, "").replace(/^(?:chapter|part)\s+[\w.]+[.:]?\s*/iu, "").trim();
  return name === "" ? "Concepts" : name;
}

/**
 * A unit never mixes unrelated books under one title. Of a unit's concepts, the main book is
 * the one most of them are placed in (ties: the first concept's). A concept of another book stays
 * when a link of any kind joins it, inside the unit, to the main book's concepts, directly or
 * through other concepts of the unit; the rest go, by book, to units of their own right after it,
 * each titled by its first concept's section. No link joins what goes to what stays, so the order
 * of needs holds. Indices are 0-based, into part.concepts.
 */
export function splitUnrelatedBooks(graph: Graph, part: Pick<CurriculumPart, "concepts">, units: readonly { title: string; concepts: number[] }[], places?: ReadonlyMap<string, Span>): { title: string; concepts: number[] }[] {
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const spanOf = (i: number): Span | undefined => places?.get(part.concepts[i]!) ?? byId.get(part.concepts[i]!)?.spans[0];
  const bookOf = (i: number): string => spanOf(i)?.source ?? "";
  const links = new Map<string, string[]>();
  for (const e of graph.edges) {
    links.set(e.from, [...(links.get(e.from) ?? []), e.to]);
    links.set(e.to, [...(links.get(e.to) ?? []), e.from]);
  }
  const out: { title: string; concepts: number[] }[] = [];
  for (const u of units) {
    const books = new Map<string, number>();
    for (const i of u.concepts) books.set(bookOf(i), (books.get(bookOf(i)) ?? 0) + 1);
    if (books.size <= 1) {
      out.push(u);
      continue;
    }
    const first = bookOf(u.concepts[0]!);
    const main = [...books].reduce((a, b) => (b[1] > a[1] ? b : a), [first, books.get(first)!] as [string, number])[0];
    const inUnit = new Map(u.concepts.map((i) => [part.concepts[i]!, i]));
    const kept = new Set(u.concepts.filter((i) => bookOf(i) === main));
    for (let queue = [...kept]; queue.length > 0;) {
      const i = queue.pop()!;
      for (const other of links.get(part.concepts[i]!) ?? []) {
        const j = inUnit.get(other);
        if (j !== undefined && !kept.has(j)) (kept.add(j), queue.push(j));
      }
    }
    out.push({ title: u.title, concepts: u.concepts.filter((i) => kept.has(i)) });
    const rest = new Map<string, number[]>();
    for (const i of u.concepts) if (!kept.has(i)) rest.set(bookOf(i), [...(rest.get(bookOf(i)) ?? []), i]);
    for (const list of rest.values()) out.push({ title: title(sectionTitle(spanOf(list[0]!)), "Concepts"), concepts: list });
  }
  return out;
}

/** A part grouped by rule, with no call: runs of one section, cut at ten, a short run joined to the one before. Titles are the sections'. */
export function unitsByRule(graph: Graph, part: Pick<CurriculumPart, "concepts" | "needs">): { title: string; concepts: number[] }[] {
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const sectionOf = (id: string): string => {
    const s = concepts.get(id)?.spans[0];
    const name = (s?.section ?? s?.chapter ?? "Concepts").replace(/^[\d.]+\s*/u, "").replace(/^(?:chapter|part)\s+[\w.]+[.:]?\s*/iu, "");
    return name === "" ? "Concepts" : name;
  };
  const runs: UnitAnswer[] = [];
  part.concepts.forEach((id, i) => {
    const s = sectionOf(id);
    const last = runs.at(-1);
    if (last !== undefined && last.title === s && last.concepts.length < 10) last.concepts.push(i + 1);
    else if (last !== undefined && last.concepts.length < 4 && last.concepts.length < 10) last.concepts.push(i + 1);
    else runs.push({ title: s, concepts: [i + 1] });
  });
  return repairUnits(part.concepts.length, part.needs, runs);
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
export function placementProbes(graph: Graph, units: readonly Pick<Unit, "concepts" | "problems">[]): string[] {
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

/**
 * Every rule a curriculum breaks: each concept of the graph in exactly one unit of one track or
 * held, never both; no concept before a concept it needs (karta's prereq, direct) in its own
 * track; each unit's needsFrom names exactly what it needs from other tracks. Empty when sound.
 */
export function placementFaults(graph: Graph, curriculum: Curriculum): string[] {
  const faults: string[] = [];
  const count = new Map<string, number>();
  const trackOf = new Map<string, string>();
  for (const t of curriculum.tracks) for (const u of t.units) for (const c of u.concepts) (count.set(c, (count.get(c) ?? 0) + 1), trackOf.set(c, t.id));
  for (const h of curriculum.held) count.set(h.concept, (count.get(h.concept) ?? 0) + 1);
  for (const c of graph.concepts) {
    const n = count.get(c.id) ?? 0;
    if (n !== 1) faults.push(c.id + " is placed " + n + " times");
  }
  const known = new Set(graph.concepts.map((c) => c.id));
  for (const id of count.keys()) if (!known.has(id)) faults.push(id + " is not a concept of the graph");
  const needsOf = new Map<string, string[]>();
  for (const e of graph.edges) if (e.kind === "prereq") needsOf.set(e.to, [...(needsOf.get(e.to) ?? []), e.from]);
  for (const t of curriculum.tracks) {
    const taught = new Set<string>();
    for (const u of t.units) {
      const outside = new Set<string>();
      for (const c of u.concepts) {
        for (const p of needsOf.get(c) ?? []) {
          if (trackOf.get(p) === t.id) {
            if (!taught.has(p)) faults.push(t.id + ": " + c + " comes before " + p + ", which it needs");
          } else outside.add(p);
        }
        taught.add(c);
      }
      const given = new Set(u.needsFrom.map((x) => x.concept));
      if (given.size !== outside.size || [...outside].some((p) => !given.has(p))) faults.push(u.id + ": needsFrom does not list what the unit needs from other tracks");
    }
  }
  return faults;
}

export const CURRICULUM_TAG = "lara-bok:course-curriculum";

export interface CurriculumOptions extends LayoutOptions {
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
  onPart?: (done: number, total: number) => void;
}

export interface CurriculumResult {
  curriculum: Curriculum | null;
  /** The graph with the curriculum's lessons and tours, checked by karta; null when held. */
  graph: Graph | null;
  held: Held[];
  usage: Usage;
}

/** The base of the curriculum log's key; graphLogKey adds the graph's sources. Each part's window is the hash of its message. */
export const CURRICULUM_LOG_BASE = "units-v2";

/**
 * Stage D in bounded calls. By rule: each concept's track from where the books teach it, one
 * teaching order that respects every prerequisite, each track cut into parts of at most
 * partConcepts. One call per part asks the model to group its numbered concepts into named
 * units. Each answer is checked (readUnits): a few faults are repaired by rule, more and the part
 * is asked again once with its faults; a part refused twice, or whose call was lost, is grouped
 * by rule and noted in held. Then repairUnits makes every part sound, so every concept is in
 * exactly one unit or held with its reason, and placementFaults proves it. Problems, readings,
 * review points and placement checks are added by rule. Every call goes through one call log,
 * each part's window the hash of its message, so a stopped run asks only the parts not answered.
 */
export async function planCurriculum(o: CurriculumOptions): Promise<CurriculumResult> {
  const tracks = o.tracks ?? LEARNER_TRACKS;
  const scheduler = o.scheduler ?? simpleScheduler();
  const daysPerUnit = o.daysPerUnit ?? 2;
  const layout = curriculumLayout(o.graph, tracks, o);
  const key = graphLogKey(CURRICULUM_LOG_BASE, o.graph);
  await setAsideIfLibraryGrew({ store: o.store, path: o.calls, key, base: CURRICULUM_LOG_BASE, graph: o.graph, say: o.onSetAside ?? (() => {}), what: "curriculum" });
  const log = await CallLog.open({
    store: o.store, path: o.calls, key, olderKeys: [CURRICULUM_LOG_BASE], model: o.model, tag: CURRICULUM_TAG,
    otherJob: "lara-bok: the curriculum call log belongs to another graph; the graph changed since it was written",
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  const held: Held[] = [];
  const unitsOf = new Map<string, { title: string; concepts: string[] }[]>();
  for (const [i, part] of layout.parts.entries()) {
    const name = part.track + (part.parts > 1 ? " part " + part.part + " of " + part.parts : "");
    const window = hash53(part.key);
    let grouped: { title: string; concepts: number[] }[];
    if (log.blocked.has(window) && o.retryLost !== true) {
      grouped = unitsByRule(o.graph, part);
      held.push({ stage: "D", what: "the units of " + name, faults: ["its call was possibly paid and its answer lost; grouped by section for now; run again with --retry-lost to ask again"] });
    } else {
      const done = await askTwice(log, window, { system: GRAPH_BUILDER_SYSTEM, json: { schema: UNITS_SCHEMA, name: "units" }, temperature: 0 },
        userMessage(part.message), (r: Response) => readUnits(jsonOf(r), part), (u) => addUsage(usage, u));
      if (done.ok) grouped = repairUnits(part.concepts.length, part.needs, done.value);
      else {
        grouped = unitsByRule(o.graph, part);
        held.push({ stage: "D", what: "the units of " + name, faults: ["grouped by section: the answer was refused twice", ...done.faults.slice(0, 8)] });
      }
    }
    grouped = splitUnrelatedBooks(o.graph, part, grouped, layout.routed.place);
    const list = unitsOf.get(part.track) ?? [];
    for (const u of grouped) list.push({ title: u.title, concepts: u.concepts.map((k) => part.concepts[k]!) });
    unitsOf.set(part.track, list);
    o.onPart?.(i + 1, layout.parts.length);
  }
  // A topic node is held by design (the fun tracks reach it by topic): nothing waits for a person.
  for (const h of layout.held) if (h.reason !== TOPIC_HELD_REASON) held.push({ stage: "D", what: "concept " + h.concept, faults: [h.reason] });
  const curriculum = assemble(o.graph, tracks, layout, unitsOf, o.setProblems, scheduler, daysPerUnit);
  const faults = placementFaults(o.graph, curriculum);
  if (faults.length > 0) throw new Error("lara-bok: the curriculum broke its own rules, a bug: " + faults.slice(0, 5).join("; "));
  const graph = curriculumGraph(o.graph, curriculum);
  const checked = checkGraph(graph).map((f) => f.message);
  if (checked.length > 0) return { curriculum: null, graph: null, held: [...held, { stage: "D", what: "the curriculum", faults: checked.slice(0, 20) }], usage };
  return { curriculum, graph, held, usage };
}

/** The tracks from the units of each part: problems, readings, needs from other tracks, reviews and placement by rule. */
function assemble(
  graph: Graph, tracks: readonly TrackSpec[], layout: CurriculumLayout, unitsOf: ReadonlyMap<string, { title: string; concepts: string[] }[]>,
  setProblems: ReadonlyMap<string, SetKind>, scheduler: Scheduler, daysPerUnit: number,
): Curriculum {
  const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
  const trackOf = (id: string): string | null => (layout.held.some((h) => h.concept === id) ? null : (layout.routed.track.get(id) ?? null));
  const unitIndex = new Map<string, number>();
  for (const units of unitsOf.values()) units.forEach((u, k) => u.concepts.forEach((c) => unitIndex.set(c, k)));
  const before = (id: string, seen = new Set<string>()): Set<string> => {
    for (const a of tracks.find((t) => t.id === id)?.after ?? []) if (!seen.has(a)) (seen.add(a), before(a, seen));
    return seen;
  };
  // A book problem goes to the unit where the last of its concepts is taught, in the track whose earlier tracks teach the rest.
  const problemsAt = new Map<string, string[]>();
  for (const p of graph.problems) {
    if (setProblems.has(p.id) || p.concepts.length === 0) continue;
    const ts = p.concepts.map(trackOf);
    if (ts.some((t) => t === null)) continue;
    const home = [...new Set(ts as string[])].find((t) => ts.every((x) => x === t || before(t).has(x!)));
    if (home === undefined) continue;
    const k = Math.max(...p.concepts.filter((c, i) => ts[i] === home).map((c) => unitIndex.get(c) ?? 0));
    const at = home + "#" + k;
    problemsAt.set(at, [...(problemsAt.get(at) ?? []), p.id]);
  }
  const difficulty = new Map(graph.problems.map((p) => [p.id, p.difficulty]));
  const spread = (ids: string[]): string[] => {
    if (ids.length <= MAX_UNIT_PROBLEMS) return ids;
    const sorted = [...ids].sort((a, b) => difficulty.get(a)! - difficulty.get(b)! || (a < b ? -1 : 1));
    return Array.from({ length: MAX_UNIT_PROBLEMS }, (_, i) => sorted[Math.floor((i * (sorted.length - 1)) / (MAX_UNIT_PROBLEMS - 1))]!);
  };
  const known = new Set(graph.concepts.map((c) => c.id));
  const topicIds = new Set([...topicLayout(graph).resolved.values()].filter((id) => known.has(id)));
  const out: Track[] = tracks.map((spec) => {
    let given: Omit<Unit, "id" | "reviews">[];
    let byTopic: { topics: TopicGroup[]; topicless: string[] } | undefined;
    if (spec.sets !== undefined) {
      const mine = new Set(spec.sets);
      byTopic = topicGroups(graph.problems.filter((p) => mine.has(setProblems.get(p.id)!)), topicIds);
      given = spec.sets.flatMap((kind) => setUnits(graph, graph.problems.filter((p) => setProblems.get(p.id) === kind), kind)).map((u) => ({
        title: title(u.title, spec.name), concepts: [], readings: [], problems: u.problems, needsFrom: [], group: u.group, ties: u.ties,
      }));
    } else {
      given = (unitsOf.get(spec.id) ?? []).map((u, k) => {
        const places = new Map<string, Reading>();
        for (const c of u.concepts) {
          const s = layout.routed.place.get(c) ?? concepts.get(c)?.spans[0];
          if (s !== undefined) places.set(JSON.stringify([s.source, s.chapter ?? null, s.section ?? null]), { source: s.source, chapter: s.chapter ?? null, section: s.section ?? null });
        }
        const mine = new Set(u.concepts);
        const needsFrom = new Map<string, string | null>();
        for (const e of graph.edges) if (e.kind === "prereq" && mine.has(e.to) && trackOf(e.from) !== spec.id) needsFrom.set(e.from, trackOf(e.from));
        return {
          title: u.title, concepts: u.concepts, readings: [...places.values()], problems: spread(problemsAt.get(spec.id + "#" + k) ?? []),
          needsFrom: [...needsFrom].map(([concept, track]) => ({ concept, track })),
        };
      });
    }
    const reviews = reviewPoints(given, scheduler, daysPerUnit);
    const units: Unit[] = given.map((u, n) => ({ id: "unit/" + spec.id + "/" + (n + 1), ...u, reviews: reviews[n]! }));
    return {
      id: spec.id, group: spec.group, name: spec.name, units, placement: spec.sets !== undefined ? [] : placementProbes(graph, units), empty: units.length === 0,
      ...(byTopic !== undefined ? byTopic : {}),
    };
  });
  return { format: "lara-bok-curriculum", version: 1, reviews: { scheduler: scheduler.name, daysPerUnit }, tracks: out, held: layout.held };
}
