import type { Model, Request, Response } from "uttag";
import { LIBRARY_JOIN_TAG } from "../library-join.ts";
import type { StateStore } from "../state.ts";
import { CURRICULUM_TAG, curriculumLayout, LEARNER_TRACKS, type TrackSpec } from "./curriculum.ts";
import { courseFiles, type LoadedCourse, runCourse } from "./course.ts";
import { readMerged } from "./counts.ts";
import { GAMES_TAG } from "./games.ts";
import { PIECES_TAG } from "./pieces.ts";
import type { CourseStage } from "./plan.ts";
import { SETS_TAG, tagLayout } from "./problem-sets.ts";
import { DEFAULT_RETAG_BATCH, RETAG_TAG } from "./retag.ts";
import { SAVANT_TAG } from "./savant.ts";
import { STATEMENTS_SAVANT_TAG, STATEMENTS_TAG, type StatementsOwed } from "./statements.ts";
import { SECTION_STATEMENTS_SAVANT_TAG, SECTION_STATEMENTS_TAG } from "./statements-sections.ts";

/**
 * The plan's count of the calls a run would really make: the run itself, over every call log it
 * reads, with two stand-in models that answer nothing and a store that keeps every write in
 * memory. A call the logs answer is replayed by the run's own code and never reaches a stand-in;
 * a call that reaches one is a call the real run would send. Nothing is sent and nothing is
 * written: the folder is only read.
 *
 * The stand-ins' answers are refused, so each new window is asked twice: the worst case. A
 * refused join batch leaves its pairs undecided where a real answer may join concepts, and a
 * joined graph changes the shortlists, the units and the hints after it; so when the join asks,
 * the stages after it are bounded by every window they have (downstreamBound), not by the
 * dry run's count.
 */

/** A store over another that keeps every write, append and move in memory and reads through to the other for the rest. */
export function overlayStore(base: StateStore): StateStore & { written: Map<string, string> } {
  const written = new Map<string, string>();
  const gone = new Set<string>();
  const read = async (path: string): Promise<string | null> => (written.has(path) ? written.get(path)! : gone.has(path) ? null : base.read(path));
  return {
    written,
    read,
    async write(path, text) {
      written.set(path, text);
      gone.delete(path);
    },
    async appendSynced(path, text) {
      written.set(path, ((await read(path)) ?? "") + text);
      gone.delete(path);
    },
    async rename(from, to) {
      const text = await read(from);
      if (text === null) throw new Error("lara-bok: no file " + from);
      if ((await read(to)) !== null) throw new Error("lara-bok: " + to + " exists; nothing was moved");
      written.set(to, text);
      written.delete(from);
      gone.add(from);
    },
  };
}

/** One stage's calls in the dry run. */
export interface DryStage {
  stage: CourseStage;
  model: "savant" | "sonnet";
  /** Windows the run would ask: the calls if every answer is accepted first time. */
  calls: number;
  /** Requests the stand-ins saw: every window asked, and asked again as refused. */
  worstCalls: number;
  /** Input tokens of each window's first request, at 4 characters a token. */
  inputTokens: number[];
}

export interface DryRun {
  stages: DryStage[];
  /**
   * Every window of the stages whose messages new answers may change: all after the join when the
   * join asks; the games when only the second tagging pass asks (a newly tied olympiad problem may
   * become a problem of the week, whose hints are asked).
   */
  downstreamBound?: { sets?: number; retag?: number; D?: number; E?: number };
  /**
   * The statement repair of each book, as the run reads its logs before it asks. Its Sonnet calls
   * follow Savant's answers, which the stand-ins never give, so the stand-ins cannot count them:
   * the plan counts the repair from these.
   */
  statements?: StatementsOwed[];
}

const STAGE_OF: readonly [string, CourseStage, "savant" | "sonnet"][] = [
  [SAVANT_TAG, "A", "savant"], [PIECES_TAG, "B", "sonnet"], [LIBRARY_JOIN_TAG, "C", "sonnet"], [SETS_TAG, "sets", "sonnet"],
  [RETAG_TAG, "retag", "sonnet"], [CURRICULUM_TAG, "D", "sonnet"], [GAMES_TAG, "E", "sonnet"],
  [STATEMENTS_SAVANT_TAG, "A2", "savant"], [STATEMENTS_TAG, "B2", "sonnet"],
  [SECTION_STATEMENTS_SAVANT_TAG, "A2", "savant"], [SECTION_STATEMENTS_TAG, "B2", "sonnet"],
];

/** The input tokens of a request at 4 characters a token: system, every text part and the reply schema. */
export function requestTokens(r: Request): number {
  const chars = (r.system?.length ?? 0) + r.messages.reduce((n, m) => n + m.parts.reduce((k, x) => k + (x.type === "text" ? x.text.length : 0), 0), 0)
    + (r.json !== undefined ? JSON.stringify(r.json.schema).length : 0);
  return Math.ceil(chars / 4);
}

/** A model that answers nothing and counts every request by stage, from the call log's tag ("lara-bok:course-sets#w12-a0-3"). */
export function standIn(seen: Map<CourseStage, DryStage & { windows: Set<string> }>): Model {
  return {
    id: "plan-stand-in",
    async complete(r: Request): Promise<Response> {
      const [tag = "", id = ""] = (r.tag ?? "").split("#");
      const known = STAGE_OF.find(([t]) => t === tag);
      const stage: CourseStage = known?.[1] ?? "E";
      const s = seen.get(stage) ?? { stage, model: known?.[2] ?? "sonnet", calls: 0, worstCalls: 0, inputTokens: [], windows: new Set<string>() };
      seen.set(stage, s);
      const window = /^w(\d+)-/u.exec(id)?.[1] ?? id;
      s.worstCalls++;
      if (!s.windows.has(window)) {
        s.windows.add(window);
        s.calls++;
        s.inputTokens.push(requestTokens(r));
      }
      return { text: "", usage: { inputTokens: 0, outputTokens: 0 }, model: "plan-stand-in" };
    },
  };
}

export interface DryRunOptions {
  dir: string;
  course: LoadedCourse;
  store: StateStore;
  from?: "D";
  maxRounds?: number;
  maxQuestions?: number;
  maxChapters?: number;
  weeks?: number;
  tracks?: readonly TrackSpec[];
  /** As the run is asked: calls whose answer was lost are counted when they would be asked again. */
  retryLost?: boolean;
  /** As the run is asked: course run --repair-statements. */
  repairStatements?: boolean;
}

/** Runs the course over a memory overlay of its folder with the stand-ins, and counts what reached them. Writes nothing. */
export async function dryRunCourse(o: DryRunOptions): Promise<DryRun> {
  const seen = new Map<CourseStage, DryStage & { windows: Set<string> }>();
  const store = overlayStore(o.store);
  const model = standIn(seen);
  const run = await runCourse({
    dir: o.dir, course: o.course, store, savant: model, sonnet: model, retryLost: o.retryLost ?? true, ...(o.repairStatements === true ? { repairStatements: true } : {}),
    ...(o.from !== undefined ? { from: o.from } : {}), ...(o.maxRounds !== undefined ? { maxRounds: o.maxRounds } : {}),
    ...(o.maxQuestions !== undefined ? { maxQuestions: o.maxQuestions } : {}), ...(o.maxChapters !== undefined ? { maxChapters: o.maxChapters } : {}),
    ...(o.weeks !== undefined ? { weeks: o.weeks } : {}), ...(o.tracks !== undefined ? { tracks: o.tracks } : {}),
  });
  const stages = [...seen.values()].map(({ windows: _, ...s }) => s);
  const statements = o.repairStatements === true ? { statements: run.statements } : {};
  const olympiad = o.course.sets.filter((s) => s.kind === "olympiad").reduce((n, s) => n + s.items.length, 0);
  const games = 1 + Math.min(o.weeks ?? 4, olympiad);
  const asks = (stage: CourseStage): boolean => (seen.get(stage)?.calls ?? 0) > 0;
  if (!asks("C")) return asks("retag") ? { stages, downstreamBound: { E: games }, ...statements } : { stages, ...statements };
  // The join asks: its answers may change the graph every later stage is built on.
  const files = courseFiles(o.dir);
  const merged = await readMerged(store, files.merged);
  const graph = await readMerged(store, files.graph);
  const bookTracks = o.course.bookTracks ? { bookTracks: o.course.bookTracks } : {};
  const sets = merged === null ? 0 : tagLayout(merged, o.course.sets, bookTracks).batches.length;
  const retag = o.course.sets.reduce((n, s) => n + Math.ceil(s.items.length / DEFAULT_RETAG_BATCH), 0);
  const D = graph === null ? 0 : curriculumLayout(graph, o.tracks ?? LEARNER_TRACKS, bookTracks).parts.length;
  return { stages, downstreamBound: { sets, retag, D, E: games }, ...statements };
}
