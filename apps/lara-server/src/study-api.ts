/**
 * The study endpoints of the page: the concept graph, a concept's explanation, what to learn
 * next, recording a review and a study plan. Request handling only; the graph logic is karta's
 * (through study.ts). The server has checked Host, Origin and the content type before a write
 * reaches here. Errors are JSON { error, message }.
 */
import { type Explanation, type Graph, gradeAnswer, type MergeRecord, type Problem } from "karta";
import { isRecord } from "lara-delat";
import type { MathDoor } from "./math.ts";
import { isGradeName, type Study, StudyFullError, StudyStoreError } from "./study.ts";

export const API_GRAPH = "/api/graph";
export const API_CONCEPT = "/api/concept/";
export const API_NEXT = "/api/next";
export const API_MASTERY = "/api/mastery";
export const API_PLAN = "/api/plan";
export const API_PROBLEM = "/api/problem/";

/** The longest answer a learner may send to be checked. */
const MAX_ANSWER = 2000;
const MAX_CHOICES = 64;

const MAX_GOAL = 1000;
const MAX_DAYS = 366;
const MINUTES_IN_DAY = 24 * 60;

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string, more: Record<string, unknown> = {}): Response => json(status, { error, message, ...more });

export function isStudyPath(path: string): boolean {
  return path === API_GRAPH || path.startsWith(API_CONCEPT) || path === API_NEXT || path === API_MASTERY || path === API_PLAN || path.startsWith(API_PROBLEM);
}

/**
 * A problem as the browser may see it: no answer value, hints or solution, which come one at a
 * time through /api/problem/<id>/hint and /reveal. A choice keeps its options, without which
 * value is right.
 */
export interface PublicProblem {
  readonly id: string;
  readonly statement: Problem["statement"];
  readonly concepts: readonly string[];
  readonly difficulty: number;
  readonly answer: { readonly kind: Problem["answer"]["kind"]; readonly options?: readonly { readonly id: string; readonly blocks: Problem["statement"] }[] };
  readonly hintCount: number;
  readonly span?: Problem["span"];
  readonly redistributable?: boolean;
}

export function publicProblem(p: Problem): PublicProblem {
  const a = p.answer;
  return {
    id: p.id,
    statement: p.statement,
    concepts: p.concepts,
    difficulty: p.difficulty,
    answer: a.kind === "choice" ? { kind: a.kind, options: a.options.map((o) => ({ id: o.id, blocks: o.blocks })) } : { kind: a.kind },
    hintCount: p.hints.length,
    ...(p.span !== undefined ? { span: p.span } : {}),
    ...(p.redistributable !== undefined ? { redistributable: p.redistributable } : {}),
  };
}

/**
 * karta's graph as the browser may see it: every problem, also those a merge record keeps, made
 * public by publicProblem, the one place an answer, a hint or a solution is taken out.
 */
export type PublicGraph = Omit<Graph, "problems" | "merges"> & {
  problems: PublicProblem[];
  merges: (Omit<MergeRecord, "problems"> & { problems: PublicProblem[] })[];
};

export function publicGraph(g: Graph): PublicGraph {
  return { ...g, problems: g.problems.map(publicProblem), merges: g.merges.map((m) => ({ ...m, problems: m.problems.map(publicProblem) })) };
}

/** karta's explanation with each problem made public. */
export function publicExplanation(e: Explanation): Omit<Explanation, "problems"> & { problems: { difficulty: number; problems: PublicProblem[] }[] } {
  return { ...e, problems: e.problems.map((g) => ({ difficulty: g.difficulty, problems: g.problems.map(publicProblem) })) };
}

export type CheckVerdict = { readonly verdict: "right" | "wrong" } | { readonly verdict: "cannot-check"; readonly why: string };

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

function problemRoute(path: string): { id: string; action: "hint" | "check" | "reveal" } | null {
  const m = /^\/api\/problem\/([^/]+)\/(hint|check|reveal)$/.exec(path);
  if (!m) return null;
  try {
    return { id: decodeURIComponent(m[1]!), action: m[2] as "hint" | "check" | "reveal" };
  } catch {
    return null;
  }
}

/**
 * A learner's expression as the math service should read it beside the stored answer: where the stored answer has
 * Euler's number (E), a lone e the learner types is that number too ("e^x" is E^x); a name with e in it, and a
 * number such as 1e5, are left as they are.
 */
export function learnerExpression(stored: string, typed: string): string {
  if (!/(?<![A-Za-z0-9_])E(?![A-Za-z0-9_])/u.test(stored)) return typed;
  // "2e" is 2 times e; "1e5" and "2e-3" are numbers.
  return typed.replace(/(?<![A-Za-z_.])e(?![A-Za-z_])/gu, (m, at: number) => (/\d$/u.test(typed.slice(0, at)) && /^[+-]?\d/u.test(typed.slice(at + 1)) ? m : "E"));
}

/**
 * Whether a learner's answer is right. Numbers and choices are karta's to grade; an expression
 * goes to the math service's /equal. Nothing the service says beyond its verdict is passed on,
 * since its messages and counterexamples can quote the expected answer.
 */
export async function checkAnswer(problem: Problem, response: unknown, math: MathDoor | null): Promise<CheckVerdict> {
  const a = problem.answer;
  if (a.kind === "number") {
    const n = typeof response === "number" ? response : typeof response === "string" && response.trim() !== "" ? Number(response) : NaN;
    return { verdict: gradeAnswer(a, n) === "correct" ? "right" : "wrong" };
  }
  if (a.kind === "choice") {
    if (!Array.isArray(response) || response.length > MAX_CHOICES || !response.every((r) => typeof r === "string")) return { verdict: "wrong" };
    return { verdict: gradeAnswer(a, response as string[]) === "correct" ? "right" : "wrong" };
  }
  if (a.kind !== "expr") return { verdict: "cannot-check", why: "this kind of answer is checked by a person" };
  if (typeof response !== "string" || response.trim() === "") return { verdict: "wrong" };
  if (math === null) return { verdict: "cannot-check", why: "this server has no math service" };
  const reply = await math.call({ op: "equal", body: JSON.stringify({ a: a.value, b: learnerExpression(a.value, response) }) });
  if (reply.kind === "no-math") return { verdict: "cannot-check", why: "the math service is not running" };
  if (reply.status === 422) return { verdict: "cannot-check", why: "the math service could not read this answer" };
  let verdict: unknown;
  try {
    verdict = (JSON.parse(reply.body) as { verdict?: unknown }).verdict;
  } catch {
    verdict = undefined;
  }
  if (reply.status !== 200 || (verdict !== "equal" && verdict !== "not-equal")) return { verdict: "cannot-check", why: "the math service could not decide" };
  return { verdict: verdict === "equal" ? "right" : "wrong" };
}

export function createStudyApi(study: Study, options: { math?: MathDoor | null } = {}): StudyApi {
  const math = options.math ?? null;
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
      if (path === API_GRAPH) return json(200, { graph: publicGraph(await study.graph()), mastered: await study.mastered() });
      if (path === API_NEXT) return json(200, { frontier: await study.next() });
      if (path.startsWith(API_CONCEPT)) {
        const id = conceptId(path);
        const result = id === null ? null : await study.explain(id);
        if (result === null) return problem(404, "not-found", "no concept has this id");
        if (!result.ok) return problem(422, "bad-graph", "this concept cannot be explained", { faults: result.faults });
        return json(200, { explain: publicExplanation(result.value) });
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

  const onProblem = async (route: { id: string; action: "hint" | "check" | "reveal" }, body: unknown): Promise<Response> => {
    if (route.action === "reveal") {
      const shown = await study.reveal(route.id);
      return shown === null ? problem(404, "not-found", "no problem has this id") : json(200, { solution: shown.solution });
    }
    const found = await study.problem(route.id);
    if (found === null) return problem(404, "not-found", "no problem has this id");
    if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
    if (route.action === "hint") {
      const n = body.n;
      if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) return problem(400, "bad-request", "n must be a whole number from 0");
      if (n >= found.hints.length) return problem(404, "not-found", "this problem has " + found.hints.length + " hint(s)");
      return json(200, { n, hint: found.hints[n], hintCount: found.hints.length });
    }
    const answer = body.answer;
    if (typeof answer === "string" && answer.length > MAX_ANSWER) return problem(400, "bad-request", "an answer is at most " + MAX_ANSWER + " characters");
    return json(200, await checkAnswer(found, answer, math));
  };

  const post = (path: string, raw: string) =>
    guarded(async () => {
      const route = problemRoute(path);
      if (path !== API_MASTERY && path !== API_PLAN && route === null) return null;
      // A reveal needs no body, so an empty one reads as {}.
      const parsed = route !== null && raw.trim() === "" ? { ok: true as const, body: {} } : parse(raw);
      if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
      if (route !== null) return onProblem(route, parsed.body);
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
      return json(200, { graph: publicGraph(result.value), mastered: await study.mastered() });
    });

  return { get, post, put };
}
