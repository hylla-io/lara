import { describe, expect, test } from "bun:test";
import type { Graph } from "karta";
import { COURSE_NOT_BUILT, TUTOR_OFF } from "lara-delat";
import { fakeModel, type FakeStep } from "uttag";
import { type ApiDeps, handleApi } from "./api.ts";
import { courseReader, createCourse, createCourseApi } from "./course.ts";
import { builtCourse, courseGraph } from "./course-fixture.ts";
import { memoryTextFile } from "./test-fakes.ts";
import { creditView } from "./credit.ts";
import { API_TUTOR, API_TUTOR_ASK, createTutorRoute, larareTutorMaker, type TutorLike, type TutorMaker, tutorWhoWords, type UnitPlace } from "./tutor-route.ts";
import { simpleScheduler } from "karta";

type B = Record<string, unknown>;
const reply = (...blocks: B[]): FakeStep => ({ text: JSON.stringify({ blocks }), json: { blocks } });

function route(make: TutorMaker | null, graph: Graph | null = courseGraph(), session = memoryTextFile()) {
  const logs: string[] = [];
  const r = createTutorRoute({ make, graph: async () => graph, strengths: async () => ({ "c/limit": 0.5 }), sessionFile: session, log: (l) => logs.push(l) });
  const ask = async (body: unknown) => {
    const res = (await r.post(API_TUTOR_ASK, typeof body === "string" ? body : JSON.stringify(body)))!;
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ask, session, logs };
}

/** A tutor that answers with the blocks given and records what it was asked. */
function scripted(blocks: unknown[] = [{ kind: "text", text: "A limit is where the values head." }]) {
  const asked: { question: string; options: unknown; graph: Graph; saved: unknown }[] = [];
  const make: TutorMaker = (graph, saved) => {
    const t: TutorLike = {
      async ask(question, options) {
        asked.push({ question, options, graph, saved });
        return { blocks, hintLevel: 0, gaveAnswer: false };
      },
      state: () => ({ turns: asked.length }),
    };
    return t;
  };
  return { make, asked };
}

describe("the tutor route", () => {
  test("off: says so plainly, after the body is checked", async () => {
    const { ask } = route(null);
    expect(await ask({ question: "What is a limit?" })).toEqual({ status: 200, body: { on: false, reason: TUTOR_OFF } });
    expect((await ask({ question: "" })).status).toBe(400);
  });

  test("the course not built: says so", async () => {
    const { ask } = route(scripted().make, null);
    expect((await ask({ question: "What is a limit?" })).body).toEqual({ on: false, reason: COURSE_NOT_BUILT });
  });

  test("on: passes the question, where he is and his strengths, answers the blocks and keeps the conversation", async () => {
    const s = scripted();
    const { ask, session } = route(s.make);
    const r = await ask({ question: "What is a limit?", concept: "c/limit" });
    expect(r).toEqual({ status: 200, body: { on: true, blocks: [{ kind: "text", text: "A limit is where the values head." }], hintLevel: 0, gaveAnswer: false } });
    expect(s.asked[0]).toMatchObject({ question: "What is a limit?", options: { where: { kind: "concept", conceptId: "c/limit" }, mastery: { "c/limit": 0.5 } } });
    expect(JSON.parse(session.text!)).toEqual({ turns: 1 });
  });

  test("a kept conversation is resumed when the route starts again", async () => {
    const s = scripted();
    const { ask } = route(s.make, courseGraph(), memoryTextFile(JSON.stringify({ turns: 3 })));
    await ask({ question: "Go on" });
    expect(s.asked[0]!.saved).toEqual({ turns: 3 });
  });

  test("GET says whether the tutor can be asked, in plain words, before anything is asked", async () => {
    const off = createTutorRoute({ make: null, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined });
    const body = await (await off.get(API_TUTOR))!.json();
    expect(body).toEqual({ v: 1, on: false, reason: TUTOR_OFF, turns: [] });
    expect(body.reason).not.toMatch(/LARA_|server|--/);
    const unbuilt = createTutorRoute({ make: scripted().make, graph: async () => null, strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined });
    expect(await (await unbuilt.get(API_TUTOR))!.json()).toMatchObject({ on: false, reason: COURSE_NOT_BUILT });
    // A session that does not read gives no turns, not an error.
    const damaged = createTutorRoute({ make: scripted().make, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: memoryTextFile("{"), log: () => undefined });
    expect(await (await damaged.get(API_TUTOR))!.json()).toEqual({ v: 1, on: true, reason: null, turns: [] });
    expect(await off.get("/api/tutor/else")).toBeNull();
  });

  test("bad bodies are 400; an id not in the course graph is 404", async () => {
    const { ask } = route(scripted().make);
    expect((await ask("nope")).status).toBe(400);
    expect((await ask({ question: "x".repeat(2001) })).status).toBe(400);
    expect((await ask({ question: "q", concept: "c/limit", problem: "p/limit-1" })).status).toBe(400);
    expect((await ask({ question: "q", concept: 3 })).status).toBe(400);
    expect((await ask({ question: "q", concept: "c/none" })).status).toBe(404);
    expect((await ask({ question: "q", problem: "p/none" })).status).toBe(404);
  });

  test("a model failure is 503 with a plain message", async () => {
    const make: TutorMaker = () => ({ ask: async () => { throw new Error("down"); }, state: () => ({}) });
    const { ask, logs } = route(make);
    expect(await ask({ question: "q" })).toEqual({ status: 503, body: { error: "tutor", message: "The tutor could not answer just now. Try again in a moment." } });
    expect(logs[0]).toContain("down");
  });
});

describe("with lara-larare's tutor on a fake model", () => {
  const maker = (script: FakeStep[]) => larareTutorMaker({ model: fakeModel(script), dataDir: "/nonexistent/lara-server-tutor-test", now: () => 1000 });

  test("on a problem it gives a hint, not the answer, and keeps a pointer to the book", async () => {
    const { ask } = route(maker([reply({ kind: "hint", level: 1, text: "Put the number in." }, { kind: "section", source: "calc", chapter: "1 Limits", section: "1.2 Limits" })]));
    const r = await ask({ question: "I am stuck", problem: "p/limit-1" });
    // The book it points at comes with its credit, so the page can credit it under the reply.
    const credits = [creditView(courseGraph().sources[0]!)];
    expect(r.body).toEqual({ on: true, blocks: [{ kind: "hint", level: 1, text: "Put the number in." }, { kind: "section", source: "calc", chapter: "1 Limits", section: "1.2 Limits" }], hintLevel: 1, gaveAnswer: false, credits });
  });

  test("a pointer to a concept the course does not hold keeps only its words", async () => {
    const { ask } = route(maker([reply({ kind: "concept", conceptId: "c/nowhere", text: "See continuity." }), reply({ kind: "concept", conceptId: "c/nowhere", text: "See continuity." })]));
    expect((await ask({ question: "What next?" })).body.blocks).toEqual([{ kind: "text", text: "See continuity." }]);
  });

  test("GET gives the kept conversation of the place asked back, so leaving the page loses nothing", async () => {
    const session = memoryTextFile();
    const first = createTutorRoute({ make: maker([reply({ kind: "hint", level: 1, text: "Put the number in." })]), graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: session, log: () => undefined });
    await first.post(API_TUTOR_ASK, JSON.stringify({ question: "I am stuck", problem: "p/limit-1" }));
    // A new route, as after the server starts again, reads it from the file.
    const again = createTutorRoute({ make: maker([]), graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: session, log: () => undefined });
    expect(await (await again.get(API_TUTOR, new URLSearchParams({ problem: "p/limit-1" })))!.json()).toEqual({
      v: 1, on: true, reason: null,
      turns: [{ question: "I am stuck", about: { problem: "p/limit-1" }, blocks: [{ kind: "hint", level: 1, text: "Put the number in." }], hintLevel: 1, gaveAnswer: false }],
    });
    // Another place, or none, has its own conversation.
    expect(((await (await again.get(API_TUTOR))!.json()) as { turns: unknown[] }).turns).toEqual([]);
  });

  test("a unit, a concept, a problem and a note are places: the server adds the place's data, each keeps its own turns", async () => {
    const session = memoryTextFile();
    const asked: unknown[] = [];
    const make: TutorMaker = (graph, saved) => larareTutorMaker({ model: fakeModel(Array.from({ length: 4 }, (_, i) => (r: { messages: readonly { parts: readonly { type: string; text?: string }[] }[] }) => {
      asked.push(r.messages.map((m) => m.parts.map((p) => p.text ?? "").join("")).join(String.fromCharCode(10)));
      return { text: "", json: { blocks: [{ kind: "text", text: "Answer " + i }] }, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
    })), dataDir: "/nonexistent-lara-test", now: () => 1 })(graph, saved);
    const units = { "unit/calculus-1/1": { id: "unit/calculus-1/1", title: "Limits", concepts: ["c/function", "c/limit"], problems: ["p/limit-1"] } } as Record<string, UnitPlace>;
    const r = createTutorRoute({ make, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: session, unit: async (id) => units[id] ?? null, log: () => undefined });
    const post = async (b: unknown) => (await r.post(API_TUTOR_ASK, JSON.stringify(b)))!;
    expect((await post({ question: "What is in here?", unit: "unit/calculus-1/1" })).status).toBe(200);
    expect(asked[0]).toContain('unit "Limits" of the course, with 2 concepts and 1 problems');
    expect(asked[0]).toContain("concept c/limit:");
    expect((await post({ question: "Is this right?", note: { page: "p1", section: "s1", text: "2x at 3 is 6" } })).status).toBe(200);
    expect(asked[1]).toContain("a marked part of his notebook page p1, section s1");
    expect(asked[1]).toContain("it holds: 2x at 3 is 6");
    expect(asked[1]).not.toContain("What is in here?");
    expect((await post({ question: "Again?", unit: "unit/calculus-1/1" })).status).toBe(200);
    expect(asked[2]).toContain("What is in here?");
    const turns = async (q: Record<string, string>) => ((await (await r.get(API_TUTOR, new URLSearchParams(q)))!.json()) as { turns: { question: string; about: unknown }[] }).turns;
    expect((await turns({ unit: "unit/calculus-1/1" })).map((t) => t.question)).toEqual(["What is in here?", "Again?"]);
    expect((await turns({ unit: "unit/calculus-1/1" }))[0]!.about).toEqual({ unit: "unit/calculus-1/1" });
    expect(await turns({ concept: "c/limit" })).toEqual([]);
    expect((await post({ question: "x", unit: "unit/none" })).status).toBe(404);
    expect((await post({ question: "x", unit: "unit/calculus-1/1", concept: "c/limit" })).status).toBe(400);
    expect((await post({ question: "x", note: { page: "p1", text: "y".repeat(5000) } })).status).toBe(400);
    expect((await r.get(API_TUTOR, new URLSearchParams({ concept: "c/limit", problem: "p/limit-1" })))!.status).toBe(400);
    // A note's turns come back by its page and section, as ask named it; another section has none.
    expect((await turns({ note: "p1", section: "s1" })).map((t) => [t.question, t.about])).toEqual([["Is this right?", { note: { page: "p1", section: "s1" } }]]);
    expect(await turns({ note: "p1", section: "s2" })).toEqual([]);
    expect(await turns({ note: "p1" })).toEqual([]);
    expect((await r.get(API_TUTOR, new URLSearchParams({ section: "s1" })))!.status).toBe(400);
    expect((await r.get(API_TUTOR, new URLSearchParams({ note: "p1", concept: "c/limit" })))!.status).toBe(400);
  });

  test("the conversation is kept and read back by a new route", async () => {
    const session = memoryTextFile();
    await route(maker([reply({ kind: "text", text: "One." })]), courseGraph(), session).ask({ question: "First?" });
    expect(JSON.parse(session.text!)).toMatchObject({ format: "lara-tutor-session", learner: "me", turns: [{ question: "First?" }] });
    await route(maker([reply({ kind: "text", text: "Two." })]), courseGraph(), session).ask({ question: "Second?" });
    expect(JSON.parse(session.text!).turns.map((t: { question: string }) => t.question)).toEqual(["First?", "Second?"]);
  });
});

describe("through handleApi", () => {
  const deps = () => {
    const course = createCourse({ built: courseReader(builtCourse()), progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1 });
    const none = { get: async () => null, post: async () => null, put: async () => null, delete: async () => null };
    return {
      store: {}, notebook: none, study: none, hand: none, sections: none, exporter: null, log: () => undefined,
      course: createCourseApi(course), tutor: createTutorRoute({ make: null, graph: async () => null, strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined }),
    } as unknown as ApiDeps;
  };
  const call = (d: ApiDeps, method: string, path: string, body?: unknown, headers: Record<string, string> = { "content-type": "application/json" }) =>
    handleApi(d, new Request("http://127.0.0.1:8000" + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), { path, host: "127.0.0.1:8000", secure: false });

  test("the course routes answer by method; writes keep the Origin and JSON rules", async () => {
    const d = deps();
    expect((await call(d, "GET", "/api/course")).status).toBe(200);
    expect((await call(d, "POST", "/api/course", {})).status).toBe(405);
    expect((await call(d, "GET", "/api/course/answer")).status).toBe(405);
    expect((await call(d, "GET", "/api/tutor/ask")).status).toBe(405);
    expect((await call(d, "POST", "/api/tutor", {})).status).toBe(405);
    expect(await (await call(d, "GET", "/api/tutor")).json()).toEqual({ v: 1, on: false, reason: TUTOR_OFF, turns: [] });
    expect((await call(d, "POST", "/api/course/answer", { problem: "p/limit-1", answer: 6 })).status).toBe(200);
    expect((await call(d, "POST", "/api/course/answer", { problem: "p/limit-1", answer: 6 }, { "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
    expect((await call(d, "POST", "/api/course/hint", { problem: "p/limit-1", n: 0 }, { "content-type": "text/plain" })).status).toBe(415);
    expect(await (await call(d, "POST", "/api/tutor/ask", { question: "q" })).json()).toEqual({ on: false, reason: TUTOR_OFF });
  });
});

test("an answer says what its calls cost, as the tutor's ledger recorded them, and GET gives today's total", async () => {
  let clock = 1000;
  const ledger: import("uttag").LedgerEntry[] = [{ at: 10, model: "m", inputTokens: 1, outputTokens: 1, outcome: "ok", costUsd: 0.1, tag: "tutor" }];
  const make: TutorMaker = () => ({
    async ask() {
      ledger.push({ at: 1001, model: "m", inputTokens: 1, outputTokens: 1, outcome: "ok", costUsd: 0.04, tag: "tutor" });
      // An explainer made at the same time is the explainer route's to count.
      ledger.push({ at: 1002, model: "m", inputTokens: 1, outputTokens: 1, outcome: "ok", costUsd: 0.5, tag: "explainer" });
      clock = 1005;
      return { blocks: [{ kind: "text", text: "Yes." }], hintLevel: 0, gaveAnswer: false };
    },
    state: () => ({}),
  });
  const r = createTutorRoute({
    make, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined,
    cost: { kind: "list-price-subscription", now: () => clock, entries: async () => ledger },
  });
  const res = (await r.post(API_TUTOR_ASK, JSON.stringify({ question: "Is it?" })))!;
  const body = (await res.json()) as any;
  expect(body.cost).toEqual({ usd: 0.04, calls: 1, unknownCalls: 0, kind: "list-price-subscription" });
  const state = (await (await r.get(API_TUTOR))!.json()) as any;
  expect(state.today.calls).toBe(3);
  expect(state.today.usd).toBeCloseTo(0.64, 9);
  // Without a ledger nothing is said: no cost is invented.
  const plain = createTutorRoute({ make, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined });
  const quiet = (await (await plain.post(API_TUTOR_ASK, JSON.stringify({ question: "Is it?" })))!.json()) as any;
  expect(quiet.cost).toBeUndefined();
});

test("GET names the tutor's model and who serves it, for the notebook's sends line; nothing when it is not known", async () => {
  const base = { make: null, graph: async () => courseGraph(), strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined };
  expect((await (await createTutorRoute({ ...base, who: "Claude Opus, through Claude Code" }).get(API_TUTOR))!.json()).who).toBe("Claude Opus, through Claude Code");
  expect("who" in (await (await createTutorRoute(base).get(API_TUTOR))!.json())).toBe(false);
  expect(tutorWhoWords({ kind: "claude-code", model: "opus" })).toBe("Claude Opus, through Claude Code");
  expect(tutorWhoWords({ kind: "openrouter", model: "moonshotai/kimi-k2", providers: ["wafer", "groq"] })).toBe("Kimi K2, through OpenRouter on Wafer and Groq");
  expect(tutorWhoWords({ error: "no" })).toBeNull();
});
