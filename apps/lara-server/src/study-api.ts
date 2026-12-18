/**
 * The study endpoints of the page: the concept graph, a concept's explanation, what to learn
 * next, recording a review and a study plan. Request handling only; the graph logic is karta's
 * (through study.ts). The server has checked Host, Origin and the content type before a write
 * reaches here. Errors are JSON { error, message }.
 */
import { isRecord } from "lara-delat";
import { isGradeName, type Study, StudyFullError, StudyStoreError } from "./study.ts";

export const API_GRAPH = "/api/graph";
export const API_CONCEPT = "/api/concept/";
export const API_NEXT = "/api/next";
export const API_MASTERY = "/api/mastery";
export const API_PLAN = "/api/plan";

const MAX_GOAL = 1000;
const MAX_DAYS = 366;
const MINUTES_IN_DAY = 24 * 60;

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string, more: Record<string, unknown> = {}): Response => json(status, { error, message, ...more });

export function isStudyPath(path: string): boolean {
  return path === API_GRAPH || path.startsWith(API_CONCEPT) || path === API_NEXT || path === API_MASTERY || path === API_PLAN;
}

export interface StudyApi {
  /** A GET; null when the path is not one of these. */
  get(path: string): Promise<Response | null>;
  /** A POST with its body text; null when the path is not one of these. */
  post(path: string, raw: string): Promise<Response | null>;
  /** A PUT with its body text; null when the path is not one of these. */
  put(path: string, raw: string): Promise<Response | null>;
}

function parse(raw: string): { ok: true; body: unknown } | { ok: false } {
  try {
    return { ok: true, body: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

function conceptId(path: string): string | null {
  try {
    const id = decodeURIComponent(path.slice(API_CONCEPT.length));
    return id === "" ? null : id;
  } catch {
    return null;
  }
}

export function createStudyApi(study: Study): StudyApi {
  const guarded = async (work: () => Promise<Response | null>): Promise<Response | null> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof StudyStoreError) return problem(500, "store", e.message);
      if (e instanceof StudyFullError) return problem(507, "full", e.message);
      throw e;
    }
  };

  const get = (path: string) =>
    guarded(async () => {
      if (path === API_GRAPH) return json(200, { graph: await study.graph(), mastered: await study.mastered() });
      if (path === API_NEXT) return json(200, { frontier: await study.next() });
      if (path.startsWith(API_CONCEPT)) {
        const id = conceptId(path);
        const result = id === null ? null : await study.explain(id);
        if (result === null) return problem(404, "not-found", "no concept has this id");
        if (!result.ok) return problem(422, "bad-graph", "this concept cannot be explained", { faults: result.faults });
        return json(200, { explain: result.value });
      }
      return null;
    });

  const mastery = async (body: unknown): Promise<Response> => {
    if (!isRecord(body) || typeof body.concept !== "string") return problem(400, "bad-request", "concept must be a concept id");
    if (!isGradeName(body.grade)) return problem(400, "bad-request", 'grade must be "again", "hard", "good" or "easy"');
    const done = await study.review(body.concept, body.grade);
    if (done === null) return problem(404, "not-found", "no concept has this id");
    return json(200, done);
  };

  const studyPlan = async (body: unknown): Promise<Response> => {
    if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
    const { goal, minutesPerDay, days } = body;
    if (!Array.isArray(goal) || goal.length > MAX_GOAL || !goal.every((g) => typeof g === "string")) {
      return problem(400, "bad-request", "goal must be a list of at most " + MAX_GOAL + " concept ids");
    }
    if (typeof minutesPerDay !== "number" || !Number.isFinite(minutesPerDay) || minutesPerDay <= 0 || minutesPerDay > MINUTES_IN_DAY) {
      return problem(400, "bad-request", "minutesPerDay must be a number above 0 and at most " + MINUTES_IN_DAY);
    }
    if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 1 || days > MAX_DAYS) {
      return problem(400, "bad-request", "days must be a whole number from 1 to " + MAX_DAYS);
    }
    const result = await study.plan({ goal: goal as string[], minutesPerDay, days });
    if (!result.ok) return problem(422, "bad-plan", "no plan can be made from this", { faults: result.faults });
    return json(200, { plan: result.value });
  };

  const post = (path: string, raw: string) =>
    guarded(async () => {
      if (path !== API_MASTERY && path !== API_PLAN) return null;
      const parsed = parse(raw);
      if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
      return path === API_MASTERY ? mastery(parsed.body) : studyPlan(parsed.body);
    });

  const put = (path: string, raw: string) =>
    guarded(async () => {
      if (path !== API_GRAPH) return null;
      const parsed = parse(raw);
      if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
      if (!isRecord(parsed.body) || !("graph" in parsed.body)) return problem(400, "bad-request", "send { graph }");
      const result = await study.replaceGraph(parsed.body.graph);
      if (!result.ok) return problem(422, "bad-graph", "the graph has " + result.faults.length + " fault(s)", { faults: result.faults });
      return json(200, { graph: result.value, mastered: await study.mastered() });
    });

  return { get, post, put };
}
