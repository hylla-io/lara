import { expect, test } from "bun:test";
import type { Model as BlickaModel } from "blicka";
import { fakeModel, type FakeStep, ModelError } from "uttag";
import { createCanvasStore } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { checkReply, convertPicture, convertSchema, convertTask, createConverter, LEAN_BY, LEAN_NO_VERDICT_NOTE, LEAN_TIMED_OUT_NOTE, leanStep, LINES_FORM, RESTART_MESSAGE, type Timers, timeoutMessage } from "./convert.ts";
import type { LeanRoute, MathAnswer, MathDoor } from "./math.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const H = "d".repeat(64);
const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const reply = (fields: Record<string, unknown>): FakeStep => ({ text: JSON.stringify({ ...empty, ...fields }), json: { ...empty, ...fields } });

/** A math door that answers each Lean route from a table and records what it was sent. */
function fakeMath(options: { ready?: boolean; answers?: Partial<Record<LeanRoute, MathAnswer>> } = {}) {
  const sent: Array<{ route: LeanRoute; body: unknown }> = [];
  const door: MathDoor = {
    status: async () => (options.ready === false ? { ready: false, why: "FUNDERA_SECRET is not set" } : { ready: true }),
    call: async () => ({ kind: "no-math", message: "not in this test" }),
    lean: async ({ route, body }) => {
      sent.push({ route, body: JSON.parse(body) as unknown });
      return options.answers?.[route] ?? { kind: "no-math", message: "the math service did not answer" };
    },
  };
  return { door, sent };
}

const model = (script: FakeStep[]) => fakeModel(script) as unknown as BlickaModel & { requests: readonly { messages: readonly { parts: readonly { type: string }[] }[]; json?: unknown; tag?: string }[] };

test("the reply is read as the wanted kind; auto may choose text, latex or graph; empty fields are left out", () => {
  expect(checkReply("text", { ...empty, kind: "text", text: " F = ma ", doubts: [{ text: "m", alternatives: ["rn", ""] }] })).toEqual({
    ok: true,
    value: { result: { kind: "text", text: "F = ma", doubts: [{ text: "m", alternatives: ["rn"] }] }, statement: "" },
  });
  expect(checkReply("auto", { ...empty, kind: "graph", nodes: [{ id: "a", label: "Force" }, { id: "b", label: "Mass" }], edges: [{ from: "a", to: "b", label: "" }] })).toEqual({
    ok: true,
    value: { result: { kind: "graph", graph: { nodes: [{ id: "a", label: "Force" }, { id: "b", label: "Mass" }], edges: [{ from: "a", to: "b" }] } }, statement: "" },
  });
  const cases: Array<[Parameters<typeof checkReply>[0], unknown]> = [
    ["text", { ...empty, kind: "latex", latex: "x" }],
    ["auto", { ...empty, kind: "lean", latex: "x" }],
    ["text", { ...empty, kind: "text" }],
    ["latex", { ...empty, kind: "latex", text: "words only" }],
    ["graph", { ...empty, kind: "graph" }],
    ["lean", { ...empty, kind: "lean" }],
    ["text", "not an object"],
    ["text", { ...empty, kind: "text", text: "x".repeat(20_001) }],
  ];
  for (const [want, r] of cases) expect({ want, ok: checkReply(want, r).ok }).toEqual({ want, ok: false });
});

test("the schema asks for exactly the wanted kind, or the three auto may choose", () => {
  const kindOf = (w: Parameters<typeof convertSchema>[0]) => (convertSchema(w) as { properties: { kind: { enum: string[] } } }).properties.kind.enum;
  expect([kindOf("latex"), kindOf("lean"), kindOf("auto")]).toEqual([["latex"], ["lean"], ["text", "latex", "graph"]]);
});

test("image keeps the picture with no model call; with no reader the rest fail plainly", async () => {
  const m = fakeMath();
  expect(await convertPicture({ model: null, math: m.door, want: "image", base64: "AA==" })).toEqual({ ok: true, result: { kind: "image" } });
  expect(await convertPicture({ model: null, math: m.door, want: "text", base64: "AA==" })).toEqual({ ok: false, error: "no reader is set up on the server" });
});

test("the picture and the task go to the reader in one message, under the convert tag", async () => {
  const fm = model([reply({ kind: "latex", latex: "\\frac{a}{b}" })]);
  const out = await convertPicture({ model: fm, math: fakeMath().door, want: "latex", base64: "iVBORw0K" });
  expect(out).toEqual({ ok: true, result: { kind: "latex", latex: "\\frac{a}{b}" } });
  expect(fm.requests[0]!.messages[0]!.parts.map((p) => p.type)).toEqual(["image", "text"]);
  expect(fm.requests[0]!.tag).toBe("lara-canvas-convert");
});

test("the daily cap, a broken reply and a failing reader each fail with a message that quotes no model output", async () => {
  const capped = await convertPicture({ model: model([new ModelError({ kind: "refused-by-limits", message: "cap" })]), math: fakeMath().door, want: "text", base64: "AA==" });
  expect(capped).toEqual({ ok: false, error: "converting this would pass the spending cap for today" });
  const broken = await convertPicture({ model: model([{ text: "SECRET-ish model words" }, { text: "still not JSON" }]), math: fakeMath().door, want: "text", base64: "AA==" });
  expect(broken).toEqual({ ok: false, error: "the reader's answer did not have the asked shape; convert again" });
  const down = await convertPicture({ model: model([new ModelError({ kind: "unreachable", message: "down" })]), math: fakeMath().door, want: "auto", base64: "AA==" });
  expect(down).toEqual({ ok: false, error: "the reader could not read this; convert again" });
});

test("lean: a statement that elaborates is checked yes; one that does not is no, with Lean's errors", async () => {
  const yes = fakeMath({ answers: { "check-statement": { kind: "passed", status: 200, body: JSON.stringify({ elaborates: true, errors: [], statement: "theorem x : printed by Lean" }) } } });
  expect(await leanStep(yes.door, "theorem sq (x : ℝ) : x ^ 2 ≥ 0", "x^2 \\ge 0")).toEqual({ lean: { statement: "theorem sq (x : ℝ) : x ^ 2 ≥ 0", checked: "yes", by: LEAN_BY } });
  expect(yes.sent).toEqual([{ route: "check-statement", body: { lean: "theorem sq (x : ℝ) : x ^ 2 ≥ 0" } }]);
  const no = fakeMath({ answers: { "check-statement": { kind: "passed", status: 200, body: JSON.stringify({ elaborates: false, errors: [{ line: 1, column: 4, message: "unknown identifier 'foo'" }, 7] }) } } });
  expect(await leanStep(no.door, "theorem t : foo", "")).toEqual({ lean: { statement: "theorem t : foo", checked: "no", by: LEAN_BY, errors: ["line 1: unknown identifier 'foo'"] } });
});

test("lean: a check that ran past Lean's time limit, or gave no verdict and no error, is not checked, and says why", async () => {
  const slow = fakeMath({ answers: { "check-statement": { kind: "passed", status: 200, body: JSON.stringify({ elaborates: false, errors: [], timed_out: true }) } } });
  const late = await leanStep(slow.door, "theorem two_plus_two : 2 + 2 = 4", "2+2=4");
  expect(late.lean).toEqual({ statement: "theorem two_plus_two : 2 + 2 = 4", checked: "not-run" });
  expect(late.note).toBe(LEAN_TIMED_OUT_NOTE);
  const mute = fakeMath({ answers: { "check-statement": { kind: "passed", status: 200, body: JSON.stringify({ elaborates: false, errors: [], timed_out: false }) } } });
  const none = await leanStep(mute.door, "theorem two_plus_two : 2 + 2 = 4", "2+2=4");
  expect(none.lean).toEqual({ statement: "theorem two_plus_two : 2 + 2 = 4", checked: "not-run" });
  expect(none.note).toBe(LEAN_NO_VERDICT_NOTE);
});

test("the reader is told the one form of several written lines: one line of LaTeX each, a newline between", () => {
  for (const want of ["latex", "lean", "auto"] as const) expect({ want, says: convertTask(want).includes(LINES_FORM) }).toEqual({ want, says: true });
});

test("lean: with no statement, one is built from the LaTeX by rule first", async () => {
  const m = fakeMath({
    answers: {
      skeleton: { kind: "passed", status: 200, body: JSON.stringify({ method: "by rule", lean: "theorem claim (a b : ℝ) : a + b = b + a" }) },
      "check-statement": { kind: "passed", status: 200, body: JSON.stringify({ elaborates: true }) },
    },
  });
  expect((await leanStep(m.door, "", "a+b=b+a")).lean).toEqual({ statement: "theorem claim (a b : ℝ) : a + b = b + a", checked: "yes", by: LEAN_BY });
  expect(m.sent.map((s) => s.route)).toEqual(["skeleton", "check-statement"]);
  expect(m.sent[0]!.body).toEqual({ latex: "a+b=b+a", kind: "claim" });
});

test("lean: every failure is checked not-run with a note, and nothing is thrown", async () => {
  const cases: Array<[string, ReturnType<typeof fakeMath>, string, string]> = [
    ["not ready", fakeMath({ ready: false }), "theorem t : True", ""],
    ["no answer", fakeMath(), "theorem t : True", ""],
    ["a 501", fakeMath({ answers: { "check-statement": { kind: "passed", status: 501, body: "{}" } } }), "theorem t : True", ""],
    ["an answer that does not read", fakeMath({ answers: { "check-statement": { kind: "passed", status: 200, body: "[]" } } }), "theorem t : True", ""],
    ["no skeleton", fakeMath({ answers: { skeleton: { kind: "passed", status: 200, body: JSON.stringify({ lean: null, unsupported: ["\\int"] }) } } }), "", "\\int x"],
    ["nothing read", fakeMath(), "", ""],
  ];
  for (const [what, m, statement, latex] of cases) {
    const step = await leanStep(m.door, statement, latex);
    expect({ what, checked: step.lean.checked, note: typeof step.note }).toEqual({ what, checked: "not-run", note: "string" });
  }
});

test("lean: a statement that would read a file or run code is never sent", async () => {
  for (const statement of [
    'example : (include_str "/etc/hosts" : String) = ""',
    "theorem t : True\n#eval IO.println 1",
    "theorem t : True := trivial",
    "set_option maxHeartbeats 0 in theorem t : True",
    "theorem t : True\naxiom bad : False",
  ]) {
    const m = fakeMath({ answers: { "check-statement": { kind: "passed", status: 200, body: JSON.stringify({ elaborates: true }) } } });
    const step = await leanStep(m.door, statement, "");
    expect({ statement, checked: step.lean.checked, sent: m.sent.length }).toEqual({ statement, checked: "not-run", sent: 0 });
  }
});

test("a lean conversion keeps the model's LaTeX and adds Lean's verdict and note", async () => {
  const fm = model([reply({ kind: "lean", latex: "x^2 \\ge 0", lean: "theorem sq (x : ℝ) : x ^ 2 ≥ 0" })]);
  const out = await convertPicture({ model: fm, math: fakeMath({ ready: false }).door, want: "lean", base64: "AA==" });
  expect(out).toEqual({
    ok: true,
    result: { kind: "lean", latex: "x^2 \\ge 0", lean: { statement: "theorem sq (x : ℝ) : x ^ 2 ≥ 0", checked: "not-run" }, note: "Lean did not check this: the math service is not ready." },
  });
});

async function converterSetup(script: FakeStep[]) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  let clock = 1;
  const canvas = createCanvasStore({ log, now: () => clock++, newId: counterIds() });
  const lines: string[] = [];
  let converted = 0;
  const converter = createConverter({ canvas, model: model(script), math: fakeMath().door, log: (l) => lines.push(l), onConverted: () => (converted += 1) });
  return { canvas, converter, lines, converted: () => converted };
}

test("one job per region: a second claim waits until the first job ends; the outcome is written once", async () => {
  const s = await converterSetup([reply({ kind: "text", text: "hello" })]);
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
  await s.canvas.setState("p1", "r1", { state: "converting", want: "text", image: { blob: H, width: 1, height: 1 } });
  expect(s.converter.claim("p1", "r1")).toBe(true);
  expect(s.converter.claim("p1", "r1")).toBe(false);
  expect(s.converter.claim("p1", "r2")).toBe(true);
  await s.converter.run({ page: "p1", id: "r1", want: "text", base64: "AA==" });
  expect(await s.canvas.region("p1", "r1")).toMatchObject({ state: "converted", result: { kind: "text", text: "hello" } });
  expect(s.converted()).toBe(1);
  expect(s.converter.claim("p1", "r1")).toBe(true);
});

test("a result the person set while the job ran stands", async () => {
  const s = await converterSetup([reply({ kind: "text", text: "from the reader" })]);
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
  await s.canvas.setState("p1", "r1", { state: "converting", want: "text", image: { blob: H, width: 1, height: 1 } });
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "by hand" }, by: "person" });
  s.converter.claim("p1", "r1");
  await s.converter.run({ page: "p1", id: "r1", want: "text", base64: "AA==" });
  expect((await s.canvas.region("p1", "r1"))?.result).toEqual({ kind: "text", text: "by hand" });
});

test("at start, a region left converting by a stopped server is marked failed with a plain message", async () => {
  const s = await converterSetup([]);
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
  await s.canvas.setRegion("p1", { id: "r2", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
  await s.canvas.setState("p1", "r1", { state: "converting", want: "text", image: { blob: H, width: 1, height: 1 } });
  expect(await s.converter.recover()).toBe(1);
  expect(await s.canvas.region("p1", "r1")).toMatchObject({ state: "failed", error: RESTART_MESSAGE });
  expect((await s.canvas.region("p1", "r2"))?.state).toBe("ink");
  expect(await s.converter.recover()).toBe(0);
});

test("a reader's answer too large for one change fails plainly instead of being lost at the next start", async () => {
  // Three bytes a character in UTF-8, so the limits on characters allow more than 256 KB in all.
  const big = "数".repeat(19_000);
  const doubts = Array.from({ length: 20 }, () => ({ text: "数".repeat(500), alternatives: Array.from({ length: 5 }, () => "数".repeat(500)) }));
  const s = await converterSetup([reply({ kind: "lean", text: big, latex: big, lean: "theorem t : True", note: "n".repeat(1900), doubts })]);
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
  await s.canvas.setState("p1", "r1", { state: "converting", want: "lean", image: { blob: H, width: 1, height: 1 } });
  s.converter.claim("p1", "r1");
  await s.converter.run({ page: "p1", id: "r1", want: "lean", base64: "AA==" });
  expect(await s.canvas.region("p1", "r1")).toMatchObject({ state: "failed", error: "the reader's answer is too large to keep; mark a smaller region" });
});

test("a graph edge to a node the reply does not name is dropped, as the page drops it, and the conversion stands", () => {
  // The page leaves such an edge out when it draws; failing the whole conversion over it lost a good reading.
  const got = checkReply("graph", { ...empty, kind: "graph", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "zz", label: "" }, { from: "a", to: "b", label: "x" }] });
  expect(got).toEqual({ ok: true, value: { result: { kind: "graph", graph: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b", label: "x" }] } }, statement: "" } });
});

/** Timers run by hand: fire() ends every time limit set so far. */
function handTimers(): Timers & { fire(): void; readonly pending: number } {
  const waiting = new Map<number, () => void>();
  let n = 0;
  return {
    set: (run) => (waiting.set(++n, run), n),
    clear: (h) => void waiting.delete(h as number),
    fire() {
      for (const [h, run] of [...waiting]) (waiting.delete(h), run());
    },
    get pending() {
      return waiting.size;
    },
  };
}

/** A model whose calls wait until a test answers them, and that hears an abort. */
function heldModel() {
  const calls: Array<{ answer: () => void; signal: AbortSignal | undefined }> = [];
  const model: BlickaModel = {
    complete: (req) =>
      new Promise((resolve, reject) => {
        const text = JSON.stringify({ ...empty, kind: "text", text: "read" });
        calls.push({ answer: () => resolve({ text, json: JSON.parse(text) as unknown, usage: { inputTokens: 1, outputTokens: 1 }, model: "held" }), signal: req.signal });
        req.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  };
  return { model, calls };
}

async function convertingRegions(ids: readonly string[], timers: Timers, m: BlickaModel) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  let clock = 1;
  const canvas = createCanvasStore({ log, now: () => clock++, newId: counterIds() });
  for (const id of ids) {
    await canvas.setRegion("p1", { id, rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] });
    await canvas.setState("p1", id, { state: "converting", want: "text", image: { blob: H, width: 1, height: 1 } });
  }
  const converter = createConverter({ canvas, model: m, math: fakeMath().door, log: () => {}, timers, timeoutMs: 120_000 });
  return { canvas, converter };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test("a conversion past its time limit is aborted and fails with a plain message", async () => {
  const timers = handTimers();
  const held = heldModel();
  const s = await convertingRegions(["r1"], timers, held.model);
  s.converter.claim("p1", "r1");
  const job = s.converter.run({ page: "p1", id: "r1", want: "text", base64: "AA==" });
  await settle();
  expect(held.calls.length).toBe(1);
  timers.fire();
  await job;
  expect(held.calls[0]!.signal?.aborted).toBe(true);
  expect(await s.canvas.region("p1", "r1")).toMatchObject({ state: "failed", error: timeoutMessage(120_000) });
  expect(timeoutMessage(120_000)).toBe("the conversion took longer than 120 seconds and was stopped; convert again");
  // The region's slot is free again.
  expect(s.converter.claim("p1", "r1")).toBe(true);
});

test("at most two model calls at once; a third region waits, still converting, and starts when one ends", async () => {
  const timers = handTimers();
  const held = heldModel();
  const s = await convertingRegions(["r1", "r2", "r3"], timers, held.model);
  const jobs = ["r1", "r2", "r3"].map((id) => (s.converter.claim("p1", id), s.converter.run({ page: "p1", id, want: "text", base64: "AA==" })));
  await settle();
  expect(held.calls.length).toBe(2);
  expect((await s.canvas.region("p1", "r3"))?.state).toBe("converting");
  held.calls[0]!.answer();
  await jobs[0];
  await settle();
  expect(held.calls.length).toBe(3);
  held.calls[1]!.answer();
  held.calls[2]!.answer();
  await Promise.all(jobs);
  for (const id of ["r1", "r2", "r3"]) expect((await s.canvas.region("p1", id))?.state).toBe("converted");
  expect(timers.pending).toBe(0);
});
