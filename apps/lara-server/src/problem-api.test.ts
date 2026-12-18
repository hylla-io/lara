import { expect, test } from "bun:test";
import { simpleScheduler } from "karta";
import { type MathDoor } from "./math.ts";
import { createStudy } from "./study.ts";
import { createStudyApi } from "./study-api.ts";
import { graphWithProblems } from "./study-fixture.ts";
import { memoryTextFile } from "./test-fakes.ts";

const DAY = 86_400_000;

/** A math door that answers /equal with the verdict given, and records each body. */
function fakeMath(answer: { status: number; body: string } | "down") {
  const calls: Array<{ op: string; body: string }> = [];
  const door: MathDoor = {
    status: async () => ({ ready: answer !== "down" }),
    call: async ({ op, body }) => {
      calls.push({ op, body });
      return answer === "down" ? { kind: "no-math", message: "down" } : { kind: "passed", status: answer.status, body: answer.body };
    },
    lean: async () => ({ kind: "no-math", message: "no Lean in this test" }),
  };
  return { door, calls };
}

function setup(math: MathDoor | null = null) {
  const masteryFile = memoryTextFile();
  const api = createStudyApi(createStudy({ graphFile: memoryTextFile(JSON.stringify(graphWithProblems())), masteryFile, scheduler: simpleScheduler(), now: () => 3 * DAY }), { math });
  const post = async (path: string, body: unknown) => {
    const r = (await api.post(path, typeof body === "string" ? body : JSON.stringify(body)))!;
    return { status: r.status, text: await r.clone().text(), body: (await r.json()) as Record<string, unknown> };
  };
  return { api, masteryFile, post };
}

test("GET /api/concept/<id> sends no answer value, hint or solution to the browser", async () => {
  const r = (await setup().api.get("/api/concept/a"))!;
  const text = await r.text();
  for (const secret of ["42", "SECRET-EXPR", "SECRET-PROOF", "HINT-ZERO", "HINT-ONE", "SOLUTION-NUM", "SOLUTION-EXPR", '"o2"]']) {
    expect({ secret, found: text.includes(secret) }).toEqual({ secret, found: false });
  }
  const problems = (JSON.parse(text) as { explain: { problems: Array<{ problems: Array<Record<string, unknown>> }> } }).explain.problems[0]!.problems;
  expect(problems.map((p) => [p.id, p.hintCount, (p.answer as { kind: string }).kind])).toEqual([
    ["p-num", 2, "number"],
    ["p-expr", 0, "expr"],
    ["p-choice", 0, "choice"],
    ["p-proof", 0, "proof"],
  ]);
  expect(problems[2]!.answer).toEqual({ kind: "choice", options: [{ id: "o1", blocks: [{ kind: "text", text: "one" }] }, { id: "o2", blocks: [{ kind: "text", text: "two" }] }] });
});

test("POST /api/problem/<id>/hint answers the nth hint only", async () => {
  const s = setup();
  const one = await s.post("/api/problem/p-num/hint", { n: 1 });
  expect(one.status).toBe(200);
  expect(one.body).toEqual({ n: 1, hint: [{ kind: "text", text: "HINT-ONE" }], hintCount: 2 });
  expect(one.text).not.toContain("HINT-ZERO");
  expect(one.text).not.toContain("SOLUTION");
  expect((await s.post("/api/problem/p-num/hint", { n: 2 })).status).toBe(404);
  for (const bad of [{ n: -1 }, { n: 0.5 }, { n: "0" }, {}]) expect({ bad, status: (await s.post("/api/problem/p-num/hint", bad)).status }).toEqual({ bad, status: 400 });
  expect((await s.post("/api/problem/nope/hint", { n: 0 })).status).toBe(404);
});

test("POST /api/problem/<id>/check grades numbers and choices without the math service", async () => {
  const s = setup();
  const verdict = async (id: string, answer: unknown) => (await s.post("/api/problem/" + id + "/check", { answer })).body;
  expect(await verdict("p-num", 42.3)).toEqual({ verdict: "right" });
  expect(await verdict("p-num", "42")).toEqual({ verdict: "right" });
  expect(await verdict("p-num", 41)).toEqual({ verdict: "wrong" });
  expect(await verdict("p-num", "")).toEqual({ verdict: "wrong" });
  expect(await verdict("p-choice", ["o2"])).toEqual({ verdict: "right" });
  expect(await verdict("p-choice", ["o1", "o2"])).toEqual({ verdict: "wrong" });
  expect(await verdict("p-proof", "it is so")).toEqual({ verdict: "cannot-check", why: "this kind of answer is checked by a person" });
  expect(await verdict("p-expr", "x")).toEqual({ verdict: "cannot-check", why: "this server has no math service" });
});

test("an expression goes to the math door's /equal, and only the verdict comes back", async () => {
  const equal = fakeMath({ status: 200, body: JSON.stringify({ verdict: "equal", method: "symbolic", reason: "SECRET-EXPR" }) });
  const right = await setup(equal.door).post("/api/problem/p-expr/check", { answer: "x+1" });
  expect(right.body).toEqual({ verdict: "right" });
  expect(equal.calls).toEqual([{ op: "equal", body: JSON.stringify({ a: "SECRET-EXPR", b: "x+1" }) }]);
  const notEqual = fakeMath({ status: 200, body: JSON.stringify({ verdict: "not-equal", counterexample: { point: { x: "1" } }, reason: "SECRET-EXPR" }) });
  const wrong = await setup(notEqual.door).post("/api/problem/p-expr/check", { answer: "x" });
  expect(wrong.text).toBe(JSON.stringify({ verdict: "wrong" }));
  expect((await setup(fakeMath({ status: 200, body: '{"verdict":"unknown"}' }).door).post("/api/problem/p-expr/check", { answer: "x" })).body.verdict).toBe("cannot-check");
  expect((await setup(fakeMath({ status: 422, body: '{"error":"SECRET-EXPR"}' }).door).post("/api/problem/p-expr/check", { answer: "x" })).text).not.toContain("SECRET");
  expect((await setup(fakeMath("down").door).post("/api/problem/p-expr/check", { answer: "x" })).body).toEqual({ verdict: "cannot-check", why: "the math service is not running" });
});

test("POST /api/problem/<id>/reveal answers the solution and records a reveal in the mastery file", async () => {
  const s = setup();
  const r = await s.post("/api/problem/p-num/reveal", "");
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ solution: [{ kind: "text", text: "SOLUTION-NUM" }] });
  expect(JSON.parse(s.masteryFile.text!)).toEqual({ v: 1, histories: {}, reveals: [{ at: 3 * DAY, problem: "p-num" }] });
  await s.post("/api/mastery", { concept: "a", grade: "good" });
  const after = JSON.parse(s.masteryFile.text!) as { histories: Record<string, unknown[]>; reveals: unknown[] };
  expect(after.reveals).toEqual([{ at: 3 * DAY, problem: "p-num" }]);
  expect(after.histories.a!.length).toBe(1);
  expect((await s.post("/api/problem/nope/reveal", {})).status).toBe(404);
});
