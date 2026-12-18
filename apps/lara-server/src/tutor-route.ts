/**
 * GET /api/tutor and POST /api/tutor/ask: the tutor (lara-larare) over the course graph.
 * CONTRACT.md, "Course and tutor". The tutor is on only when the server was started with a tutor
 * model; GET says so before anything is asked, so a page never offers a question that cannot be
 * answered. On a problem it gives hints before answers, and every pointer it gives names a concept
 * or a source of the course graph (lara-larare drops the rest). The conversation is kept in
 * data/tutor/ and GET gives it back, so leaving the page and coming back loses nothing.
 */
import { join, resolve } from "node:path";
import type { Graph } from "karta";
import { COURSE_NOT_BUILT, isRecord, TUTOR_OFF, type TutorBlockView, type TutorReplyView, type TutorStateView, type TutorTurnView } from "lara-delat";
import { createTutor, fileNotesStore, parseTutorState, type Tutor, type TutorState } from "lara-larare";
import type { Model } from "uttag";
import { privateTextFile, type TextFile } from "./files.ts";

export const API_TUTOR = "/api/tutor";
export const API_TUTOR_ASK = "/api/tutor/ask";
/** Turns GET /api/tutor gives back: the latest, oldest first. */
export const TURNS_SHOWN = 20;
export const MAX_QUESTION = 2000;
/** The tutor's calls a day, over data/ledger-tutor.jsonl. */
export const TUTOR_MAX_CALLS_PER_DAY = 50;
const LEARNER = "me";

/** What the route needs of a tutor: one question in, blocks out, and its state to keep. */
export interface TutorLike {
  ask(question: string, options: { where?: { kind: "concept"; conceptId: string } | { kind: "problem"; problemId: string }; mastery?: Record<string, number> }): Promise<{
    blocks: readonly unknown[];
    hintLevel: number;
    gaveAnswer: boolean;
  }>;
  state(): unknown;
}

/** Makes a tutor over a graph, resumed from a kept state when one reads. */
export type TutorMaker = (graph: Graph, saved: unknown) => TutorLike;

/** The real maker: lara-larare's createTutor, with notes kept under <data>/tutor/. */
export function larareTutorMaker(options: { model: Model; dataDir: string; now: () => number }): TutorMaker {
  return (graph, saved) => {
    const resumed = saved === undefined ? undefined : parseTutorState(saved, LEARNER);
    const tutor: Tutor = createTutor(
      { model: options.model, graph, learner: LEARNER, now: options.now, notes: fileNotesStore({ dataDir: resolve(options.dataDir) }) },
      resumed?.ok === true ? (resumed.state as TutorState) : undefined,
    );
    return tutor;
  };
}

export interface TutorRouteDeps {
  /** null when the server runs without a tutor model; offReason says why. */
  readonly make: TutorMaker | null;
  readonly offReason?: string;
  /** The course graph, null while it is not built; the same object while it is unchanged. */
  readonly graph: () => Promise<Graph | null>;
  readonly strengths: () => Promise<Record<string, number>>;
  readonly sessionFile: TextFile;
  readonly log: (line: string) => void;
}

export function tutorSessionFile(dataDir: string): TextFile {
  return privateTextFile(join(dataDir, "tutor", "session.json"));
}

export interface TutorRoute {
  /** null when the path is not this route. */
  get(path: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
}

export const isTutorPath = (path: string): boolean => path === API_TUTOR || path === API_TUTOR_ASK;
export const tutorMethods = (path: string): readonly string[] => (path === API_TUTOR ? ["GET"] : ["POST"]);

/** The kept turns of a saved session, as a page draws them; none when it does not read. */
export function keptTurns(saved: unknown): TutorTurnView[] {
  const read = parseTutorState(saved, LEARNER);
  if (!read.ok) return [];
  return read.state.turns.slice(-TURNS_SHOWN).map((x) => ({
    question: x.question,
    about: x.where?.kind === "concept" ? { concept: x.where.conceptId } : x.where?.kind === "problem" ? { problem: x.where.problemId } : null,
    blocks: x.blocks as TutorBlockView[],
    hintLevel: x.hintLevel,
    gaveAnswer: x.gaveAnswer,
  }));
}

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

export function createTutorRoute(deps: TutorRouteDeps): TutorRoute {
  let current: { graph: Graph; tutor: TutorLike } | null = null;
  let turn: Promise<unknown> = Promise.resolve();

  const tutorFor = async (graph: Graph): Promise<TutorLike> => {
    if (current !== null && current.graph === graph) return current.tutor;
    current = { graph, tutor: deps.make!(graph, await saved()) };
    return current.tutor;
  };

  const saved = async (): Promise<unknown> => {
    const text = await deps.sessionFile.read();
    if (text === null) return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      deps.log("lara-server: data/tutor/session.json is not JSON; a new conversation starts");
      return undefined;
    }
  };

  const status = async (): Promise<Response> => {
    const graph = await deps.graph();
    const reason = deps.make === null ? (deps.offReason ?? TUTOR_OFF) : graph === null ? COURSE_NOT_BUILT : null;
    // A turn is read only after the one being answered is kept.
    const turns = await turn.then(async () => keptTurns(await saved()));
    return json(200, { v: 1, on: reason === null, reason, turns } satisfies TutorStateView);
  };

  const ask = async (raw: string): Promise<Response> => {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
    if (!isRecord(body) || typeof body.question !== "string" || body.question.trim() === "" || body.question.length > MAX_QUESTION)
      return refuse(400, "bad-request", "question must be 1 to " + MAX_QUESTION + " characters");
    const { concept, problem } = body;
    if ((concept !== undefined && (typeof concept !== "string" || concept === "")) || (problem !== undefined && (typeof problem !== "string" || problem === "")))
      return refuse(400, "bad-request", "concept and problem are ids");
    if (concept !== undefined && problem !== undefined) return refuse(400, "bad-request", "name a concept or a problem, not both");
    if (deps.make === null) return json(200, { on: false, reason: deps.offReason ?? TUTOR_OFF } satisfies TutorReplyView);
    const graph = await deps.graph();
    if (graph === null) return json(200, { on: false, reason: COURSE_NOT_BUILT } satisfies TutorReplyView);
    if (typeof concept === "string" && !graph.concepts.some((c) => c.id === concept)) return refuse(404, "not-found", "no concept has this id");
    if (typeof problem === "string" && !graph.problems.some((p) => p.id === problem)) return refuse(404, "not-found", "no problem has this id");
    const where = typeof concept === "string" ? { kind: "concept" as const, conceptId: concept } : typeof problem === "string" ? { kind: "problem" as const, problemId: problem } : undefined;
    // One question at a time, so the kept conversation is never written by two at once.
    const run = turn.then(async () => {
      const tutor = await tutorFor(graph);
      const reply = await tutor.ask(body.question as string, { ...(where !== undefined ? { where } : {}), mastery: await deps.strengths() });
      await deps.sessionFile.write(JSON.stringify(tutor.state()) + "\n");
      return reply;
    });
    turn = run.catch(() => undefined);
    let reply;
    try {
      reply = await run;
    } catch (e) {
      deps.log("lara-server: the tutor failed: " + (e as Error).message);
      return refuse(503, "tutor", "The tutor could not answer just now. Try again in a moment.");
    }
    return json(200, { on: true, blocks: reply.blocks as TutorBlockView[], hintLevel: reply.hintLevel, gaveAnswer: reply.gaveAnswer } satisfies TutorReplyView);
  };

  return {
    get: async (path) => (path === API_TUTOR ? status() : null),
    post: async (path, raw) => (path === API_TUTOR_ASK ? ask(raw) : null),
  };
}
