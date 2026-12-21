/**
 * GET /api/tutor and POST /api/tutor/ask: the tutor (lara-larare) over the course graph.
 * CONTRACT.md, "Course and tutor". The tutor is on only when the server was started with a tutor
 * model; GET says so before anything is asked, so a page never offers a question that cannot be
 * answered. On a problem it gives hints before answers, and every pointer it gives names a concept
 * or a source of the course graph (lara-larare drops the rest). The conversation is kept in
 * data/tutor/ and GET gives it back, so leaving the page and coming back loses nothing.
 *
 * A question is asked at a place: a concept, a problem, a unit of the course, or (for the notebook's agent, later) a
 * marked part of a page with its text. The server adds that place's data to the context, and the conversation is
 * kept per place: GET with the same place gives back that place's turns, and the model sees only them.
 */
import { join, resolve } from "node:path";
import type { Graph } from "karta";
import { COURSE_NOT_BUILT, isRecord, TUTOR_OFF, type TutorBlockView, type TutorReplyView, type TutorStateView, type TutorTurnView } from "lara-delat";
import { createTutor, fileNotesStore, parseTutorState, placeKey, type Tutor, type TutorState, type Where } from "lara-larare";
import type { Model } from "uttag";
import { privateTextFile, type TextFile } from "./files.ts";
import { replyCredits } from "./credit.ts";
import { type CostMeter, isExplainerCall, metered, todayCost } from "./spend.ts";
import { whoWords } from "lara-delat";

export const API_TUTOR = "/api/tutor";
export const API_TUTOR_ASK = "/api/tutor/ask";
/** Turns GET /api/tutor gives back: the latest, oldest first. */
export const TURNS_SHOWN = 20;
export const MAX_QUESTION = 2000;
/** Turns kept in all, across every place. */
export const TURNS_KEPT = 120;
/** The most text of a marked notebook part sent with a question. */
export const MAX_NOTE_TEXT = 4000;
/** The tutor's calls a day, over data/ledger-tutor.jsonl. */
export const TUTOR_MAX_CALLS_PER_DAY = 50;
const LEARNER = "me";

/** What the route needs of a tutor: one question in, blocks out, and its state to keep. */
export interface TutorLike {
  ask(question: string, options: { where?: Where; mastery?: Record<string, number> }): Promise<{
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
      { model: options.model, graph, learner: LEARNER, now: options.now, notes: fileNotesStore({ dataDir: resolve(options.dataDir) }), turnsKept: TURNS_KEPT },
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
  /** A unit of the course by id, with its concepts and problems; null when there is none. Units are not asked about without it. */
  readonly unit?: (id: string) => Promise<UnitPlace | null>;
  readonly sessionFile: TextFile;
  /** Keeps the talks about notes deleted for good beside the notes' safety copy, before they leave the session. */
  readonly setAside?: (talks: readonly TalkAside[]) => Promise<void>;
  readonly log: (line: string) => void;
  /** The tutor's ledger, so an answer can say what it cost and the page today's total; none in tests that need none. */
  readonly cost?: CostMeter;
  /** The tutor's model and who serves it, in words ("Claude Opus, through Claude Code"), for a page's "Sends … to" line; none when not known. */
  readonly who?: string | null;
}

/** The tutor's model and who serves it, in words, from LARA_TUTOR as lara-larare's tutorChoice read it; null for a refused choice. */
export function tutorWhoWords(choice: { kind: "claude-code"; model: string } | { kind: "openrouter"; model: string; providers: readonly string[] } | { error: string }): string | null {
  if ("error" in choice) return null;
  return choice.kind === "claude-code" ? whoWords("claude-code", choice.model) : whoWords("openrouter", choice.model, choice.providers);
}

/** What the server adds for a unit: its title, and its concepts' and problems' ids. */
export interface UnitPlace {
  readonly id: string;
  readonly title: string;
  readonly concepts: readonly string[];
  readonly problems: readonly string[];
}

/** Where a question is asked, as the page names it. */
export type Place =
  | { readonly concept: string }
  | { readonly problem: string }
  | { readonly unit: string }
  | { readonly note: { readonly page: string; readonly section?: string; readonly text: string } };

/** The place's key, the same as lara-larare's for the where it becomes; "" for nowhere in particular. */
export function keyOfPlace(place: Place | null): string {
  if (place === null) return "";
  if ("concept" in place) return "concept:" + place.concept;
  if ("problem" in place) return "problem:" + place.problem;
  if ("unit" in place) return "unit:" + place.unit;
  return "note:" + place.note.page + (place.note.section !== undefined ? "/" + place.note.section : "");
}

const isId = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= 300;

/** The place a body or a query names: at most one of concept, problem, unit and note; why not, else. */
export function readPlace(v: Record<string, unknown>): { ok: true; place: Place | null } | { ok: false; message: string } {
  const named = (["concept", "problem", "unit", "note"] as const).filter((k) => v[k] !== undefined && v[k] !== null);
  if (named.length > 1) return { ok: false, message: "name one place: a concept, a problem, a unit or a note" };
  const k = named[0];
  if (k === undefined) return { ok: true, place: null };
  if (k === "note") {
    const n = v.note;
    if (!isRecord(n) || !isId(n.page) || (n.section !== undefined && !isId(n.section)) || typeof n.text !== "string" || n.text.length > MAX_NOTE_TEXT)
      return { ok: false, message: "note is { page, section?, text } with text at most " + MAX_NOTE_TEXT + " characters" };
    return { ok: true, place: { note: { page: n.page, ...(typeof n.section === "string" ? { section: n.section } : {}), text: n.text } } };
  }
  const id = v[k];
  if (!isId(id)) return { ok: false, message: "concept, problem and unit are ids" };
  return { ok: true, place: k === "concept" ? { concept: id } : k === "problem" ? { problem: id } : { unit: id } };
}

/** The place's own data as the tutor reads it, checked against the course: null and a 404 message when it is not there. */
export async function whereOf(place: Place | null, graph: Graph, unit: TutorRouteDeps["unit"]): Promise<{ ok: true; where: Where | undefined } | { ok: false; message: string }> {
  if (place === null) return { ok: true, where: undefined };
  if ("concept" in place) return graph.concepts.some((c) => c.id === place.concept) ? { ok: true, where: { kind: "concept", conceptId: place.concept } } : { ok: false, message: "no concept has this id" };
  if ("problem" in place) return graph.problems.some((p) => p.id === place.problem) ? { ok: true, where: { kind: "problem", problemId: place.problem } } : { ok: false, message: "no problem has this id" };
  if ("unit" in place) {
    const u = unit === undefined ? null : await unit(place.unit);
    if (u === null) return { ok: false, message: "no unit has this id" };
    return { ok: true, where: { kind: "unit", unitId: u.id, title: u.title, conceptIds: [...u.concepts], problemIds: [...u.problems] } };
  }
  return { ok: true, where: { kind: "note", page: place.note.page, ...(place.note.section !== undefined ? { section: place.note.section } : {}), text: place.note.text } };
}

export function tutorSessionFile(dataDir: string): TextFile {
  return privateTextFile(join(dataDir, "tutor", "session.json"));
}

export interface TutorRoute {
  /** null when the path is not this route. */
  get(path: string, query?: URLSearchParams): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
  /**
   * Drops the talks asked at any part of these pages, their hint levels too (purge-derived.ts); every other talk stays.
   * What goes is given to setAside first, and stays when that fails.
   */
  forgetNotes(pages: ReadonlySet<string>): Promise<void>;
  /** Puts talks set aside back, asked at another page: a note recovered (recover.ts). Resolves how many. */
  bringBack(talks: readonly TalkAside[], page: string): Promise<number>;
}

/** One thing set aside of a talk about a note: a turn, or the hint level at one part of it. */
export type TalkAside = { readonly page: string; readonly turn: TutorState["turns"][number] } | { readonly page: string; readonly hint: { readonly key: string; readonly level: number } };

const pageOfKey = (key: string): string | null => (key.startsWith("note:") ? key.slice("note:".length).split("/", 1)[0]! : null);

export const isTutorPath = (path: string): boolean => path === API_TUTOR || path === API_TUTOR_ASK;
export const tutorMethods = (path: string): readonly string[] => (path === API_TUTOR ? ["GET"] : ["POST"]);

/** The place a kept turn was asked at, as the page names it. */
function aboutOf(where: Where | undefined): Record<string, unknown> | null {
  if (where === undefined) return null;
  if (where.kind === "concept") return { concept: where.conceptId };
  if (where.kind === "problem") return { problem: where.problemId };
  if (where.kind === "unit") return { unit: where.unitId };
  if (where.kind === "note") return { note: { page: where.page, ...(where.section !== undefined ? { section: where.section } : {}) } };
  return null;
}

/** The kept turns of a saved session asked at one place (by its key), as a page draws them; none when it does not read. */
export function keptTurns(saved: unknown, key = "", graph: Graph | null = null): TutorTurnView[] {
  const read = parseTutorState(saved, LEARNER);
  if (!read.ok) return [];
  return read.state.turns.filter((x) => placeKey(x.where) === key).slice(-TURNS_SHOWN).map((x) => {
    const credits = graph === null ? [] : replyCredits(graph, x.blocks, x.where?.kind === "problem" ? x.where.problemId : null);
    return {
      question: x.question,
      // A unit's or a note's place is not in lara-delat's view type yet; the page reads only concept and problem.
      about: aboutOf(x.where) as TutorTurnView["about"],
      blocks: x.blocks as TutorBlockView[],
      hintLevel: x.hintLevel,
      gaveAnswer: x.gaveAnswer,
      ...(credits.length > 0 ? { credits } : {}),
    };
  });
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

  const status = async (query: URLSearchParams | undefined): Promise<Response> => {
    // A note is named by its page and section alone (?note=<page>[&section=<id>]): its text is only sent with a question.
    const notePage = query?.get("note");
    const noteSection = query?.get("section");
    const named: Record<string, unknown> = Object.fromEntries(["concept", "problem", "unit"].flatMap((k) => (query?.get(k) ? [[k, query.get(k)]] : [])));
    if (notePage) named.note = { page: notePage, ...(noteSection ? { section: noteSection } : {}), text: "" };
    else if (noteSection) return refuse(400, "bad-request", "section names a part of a note: give note=<page> with it");
    const asked = readPlace(named);
    if (!asked.ok) return refuse(400, "bad-request", asked.message);
    const graph = await deps.graph();
    const reason = deps.make === null ? (deps.offReason ?? TUTOR_OFF) : graph === null ? COURSE_NOT_BUILT : null;
    // A turn is read only after the one being answered is kept.
    const turns = await turn.then(async () => keptTurns(await saved(), keyOfPlace(asked.place), graph));
    // The place's name, for a page that cannot read it from the graph (a unit's title is the plan's).
    const title = asked.place === null || graph === null ? null : "concept" in asked.place ? (graph.concepts.find((c) => c.id === (asked.place as { concept: string }).concept)?.title ?? null) : "unit" in asked.place ? ((await deps.unit?.((asked.place as { unit: string }).unit))?.title ?? null) : null;
    const today = await todayCost(deps.cost);
    const who = deps.who ?? null;
    return json(200, { v: 1, on: reason === null, reason, turns, ...(today !== null ? { today } : {}), ...(title !== null ? { place: { title } } : {}), ...(who !== null ? { who } : {}) } satisfies TutorStateView & { place?: { title: string }; who?: string });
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
    const asked = readPlace(body);
    if (!asked.ok) return refuse(400, "bad-request", asked.message);
    if (deps.make === null) return json(200, { on: false, reason: deps.offReason ?? TUTOR_OFF } satisfies TutorReplyView);
    const graph = await deps.graph();
    if (graph === null) return json(200, { on: false, reason: COURSE_NOT_BUILT } satisfies TutorReplyView);
    const found = await whereOf(asked.place, graph, deps.unit);
    if (!found.ok) return refuse(404, "not-found", found.message);
    const where = found.where;
    // One question at a time, so the kept conversation is never written by two at once.
    // What this answer cost: the tutor's own calls in the ledger while it was answered (an explainer made meanwhile is not counted).
    const run = turn.then(() => metered(deps.cost, (e) => !isExplainerCall(e), async () => {
      const tutor = await tutorFor(graph);
      const reply = await tutor.ask(body.question as string, { ...(where !== undefined ? { where } : {}), mastery: await deps.strengths() });
      await deps.sessionFile.write(JSON.stringify(tutor.state()) + "\n");
      return reply;
    }));
    turn = run.catch(() => undefined);
    let reply;
    try {
      reply = await run;
    } catch (e) {
      deps.log("lara-server: the tutor failed: " + (e as Error).message);
      return refuse(503, "tutor", "The tutor could not answer just now. Try again in a moment.");
    }
    const cost = reply.cost;
    const credits = replyCredits(graph, reply.value.blocks, where?.kind === "problem" ? where.problemId : null);
    return json(200, {
      on: true, blocks: reply.value.blocks as TutorBlockView[], hintLevel: reply.value.hintLevel, gaveAnswer: reply.value.gaveAnswer, ...(cost !== null ? { cost } : {}), ...(credits.length > 0 ? { credits } : {}),
    } satisfies TutorReplyView);
  };

  return {
    get: async (path, query) => (path === API_TUTOR ? status(query) : null),
    post: async (path, raw) => (path === API_TUTOR_ASK ? ask(raw) : null),
    async forgetNotes(pages) {
      const run = turn.then(async () => {
        const read = parseTutorState(await saved(), LEARNER);
        if (!read.ok) return;
        const { state } = read;
        const turns: TutorState["turns"][number][] = [];
        const hints: Record<string, number> = {};
        const aside: TalkAside[] = [];
        for (const t of state.turns) {
          if (t.where?.kind === "note" && pages.has(t.where.page)) aside.push({ page: t.where.page, turn: t });
          else turns.push(t);
        }
        for (const [key, level] of Object.entries(state.hints)) {
          const page = pageOfKey(key);
          if (page !== null && pages.has(page)) aside.push({ page, hint: { key, level: level as number } });
          else hints[key] = level as number;
        }
        if (aside.length === 0) return;
        await deps.setAside?.(aside);
        await deps.sessionFile.write(JSON.stringify({ ...state, turns, hints }) + "\n");
        // The open tutor holds the talk as it was: the next question reads it from the file.
        current = null;
      });
      turn = run.catch(() => undefined);
      await run;
    },
    async bringBack(talks, page) {
      const run = turn.then(async () => {
        if (talks.length === 0) return 0;
        const text = await saved();
        const read = parseTutorState(text ?? { format: "lara-tutor-session", version: 1, learner: LEARNER, turns: [], hints: {} }, LEARNER);
        if (!read.ok) return 0;
        const { state } = read;
        const back = talks.flatMap((t) => ("turn" in t && t.turn.where?.kind === "note" ? [{ ...t.turn, where: { ...t.turn.where, page } }] : []));
        const hints: Record<string, number> = { ...(state.hints as Record<string, number>) };
        for (const t of talks) if ("hint" in t) hints["note:" + page + t.hint.key.slice(("note:" + t.page).length)] = t.hint.level;
        const next = { ...state, turns: [...state.turns, ...back].sort((a, b) => a.at - b.at), hints };
        // Read as the tutor will read it: a talk that does not read never damages the ones there.
        if (!parseTutorState(next, LEARNER).ok) return 0;
        await deps.sessionFile.write(JSON.stringify(next) + "\n");
        current = null;
        return back.length;
      });
      turn = run.catch(() => undefined);
      return run;
    },
  };
}
