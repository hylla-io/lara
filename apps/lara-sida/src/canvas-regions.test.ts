import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import { rasterise, type Surface2D } from "lara-yta";
import type { Region, RegionResult } from "./canvas-api.ts";
import {
  afterDot, bytesToBase64, canCheckLean, checkLeanFailure, checkLeanPath, CONVERT_CHOICES, dotOpens, goesLine, outlineLook, defaultShow, doubtSegments, formulaSpans, editResult, fixDoubt, inkHidden, leanPieces, leanTruthBy, leanWords, makePortal, portalTip, portalWords, parseAt, parsePendingPortal, parseShowModes, placeQuery,
  pngFits, pollDelay, rasterScale, regionName, regionStatus, resultPlace, sectionOf, shownAs, showChoices, showName, stateChanges, stateWords, strokesInShape, portalEndAt,
  stillConverting,
} from "./canvas-regions.ts";

const stroke = (id: string, x: number, y: number, baseWidth = 2.6): Stroke => ({
  meta: { id, tool: "pen", color: "currentColor", baseWidth, seed: 1, device: "pencil" },
  samples: Array.from({ length: 10 }, (_, i) => ({ x: x + i * 3, y, t: i * 5, pressure: 0.5 })),
});

const region = (o: Partial<Region> = {}): Region => ({ id: "r1", page: "p1", rect: { x: 0, y: 0, w: 100, h: 50 }, state: "ink", strokeIds: [], created: 0, changed: 0, ...o });

test("a section takes the strokes with at least half their samples inside, by rectangle or lasso", () => {
  const strokes = [stroke("in", 10, 10), stroke("half", 80, 20), stroke("out", 200, 10)];
  expect(strokesInShape({ rect: { x: 0, y: 0, w: 100, h: 50 } }, strokes)).toEqual(["in", "half"]);
  const lasso = [[0, 0], [60, 0], [60, 40], [0, 40]] as const;
  expect(strokesInShape({ rect: { x: 0, y: 0, w: 60, h: 40 }, lasso }, strokes)).toEqual(["in"]);
});

test("the picture draws the section's strokes dark on white at a legible scale, within the caps", async () => {
  const strokes = [stroke("a", 0, 0, 1.3), stroke("b", 0, 20, 1.3)];
  const scale = rasterScale(strokes);
  expect(scale).toBeCloseTo(4 / 1.3, 5);
  expect(rasterScale([])).toBe(2);
  expect(rasterScale([stroke("big", 0, 0, 100)])).toBe(0.5);
  const fills: string[] = [];
  const surface: Surface2D = { fillStyle: "", globalAlpha: 1, setTransform() {}, fillRect() { fills.push("ground " + surface.fillStyle); }, fillPath() { fills.push("ink " + surface.fillStyle); } };
  const r = await rasterise(sectionOf(region({ strokeIds: ["a", "b"] })), (id) => strokes.find((s) => s.meta.id === id), { scale, background: "#ffffff", ink: () => "#000000" }, () => ({ context: surface, png: async () => new Uint8Array([1, 2, 3]) }));
  expect(fills).toEqual(["ground #ffffff", "ink #000000", "ink #000000"]);
  expect(r.width).toBeGreaterThan(80);
  expect(pngFits(6 * 1024 * 1024)).toBe(true);
  expect(pngFits(6 * 1024 * 1024 + 1)).toBe(false);
});

test("bytes become base64 in pieces, so a large PNG does not overflow", () => {
  expect(bytesToBase64(new Uint8Array([104, 105]))).toBe("aGk=");
  const big = new Uint8Array(200_000).fill(65);
  expect(bytesToBase64(big).length).toBe(Math.ceil(200_000 / 3) * 4);
});

test("a converted region shows its result in place, beside, or not at all, as the person chooses", () => {
  const done = region({ state: "converted", result: { kind: "text", text: "hi" } });
  expect(resultPlace(done, "result")).toBe("over");
  expect(resultPlace(done, "both")).toBe("beside");
  expect(resultPlace(done, "ink")).toBeNull();
  expect(inkHidden(done, "result")).toBe(true);
  expect(inkHidden(done, "both")).toBe(false);
  expect(resultPlace(region({ state: "converting" }), "result")).toBeNull();
  // The result stands in place of the ink by default, with ink or without.
  expect(defaultShow(true)).toBe("result");
  expect(defaultShow(false)).toBe("result");
  expect(parseShowModes('{"r1":"result","r2":"x"}')).toEqual({ r1: "result" });
  expect(parseShowModes("nope")).toEqual({});
});

test("text can also be shown in the person's hand, in place of the ink; a typed block offers no ink", () => {
  const text = region({ state: "converted", strokeIds: ["s1"], result: { kind: "text", text: "hi" } });
  expect(resultPlace(text, "hand")).toBe("over");
  expect(inkHidden(text, "hand")).toBe(true);
  expect(parseShowModes('{"r1":"hand"}')).toEqual({ r1: "hand" });
  expect(showChoices(text).map((m) => showName(m, "text"))).toEqual(["My ink", "Typed", "In my hand", "Both"]);
  expect(showChoices(region({ state: "converted", strokeIds: ["s1"], result: { kind: "latex", latex: "x" } })).map((m) => showName(m, "latex"))).toEqual(["My ink", "Result", "Both"]);
  expect(showChoices(region({ strokeIds: [], result: { kind: "text", text: "typed" } }))).toEqual(["result", "hand"]);
});

test("the menu offers the six conversions, and each state has its words", () => {
  expect(CONVERT_CHOICES.map((c) => c.want)).toEqual(["text", "latex", "lean", "graph", "image", "auto"]);
  for (const c of CONVERT_CHOICES) expect(c.note.length > 0 && c.action.length > 0).toBe(true);
  expect(stateWords(region({ state: "converting" }))).toBe("Converting");
  expect(stateWords(region({ state: "converted", result: { kind: "latex", latex: "x" } }))).toBe("Converted to LaTeX");
  expect(stateWords(region({ state: "failed", error: "no picture" }))).toBe("Could not convert: no picture");
  expect(regionName({ title: " Limits " }, 2)).toBe("Limits");
  expect(regionName({}, 2)).toBe("Section 2");
});

test("doubts are underlined at their first place; one that is not in the text is listed apart", () => {
  const { segments, unplaced } = doubtSegments("the cat sat", [{ text: "cat" }, { text: "dog" }, { text: "at" }]);
  expect(segments).toEqual([{ text: "the " }, { text: "cat", doubt: 0 }, { text: " s" }, { text: "at", doubt: 2 }]);
  expect(unplaced).toEqual([1]);
});

test("a doubt never cuts a formula in two: it takes in the whole formula it touches, so the formula is drawn whole", () => {
  const text = "Solve $x^2 - 5x + 6 = 0$ for $x$.";
  expect(formulaSpans(text)).toEqual([[6, 24], [29, 32]]);
  const cases: Array<[string, { text: string; doubt?: number }[]]> = [
    ["5x", [{ text: "Solve " }, { text: "$x^2 - 5x + 6 = 0$", doubt: 0 }, { text: " for $x$." }]],
    ["Solve $x", [{ text: "Solve $x^2 - 5x + 6 = 0$", doubt: 0 }, { text: " for $x$." }]],
    ["for", [{ text: "Solve $x^2 - 5x + 6 = 0$ " }, { text: "for", doubt: 0 }, { text: " $x$." }]],
  ];
  for (const [doubt, want] of cases) expect([doubt, doubtSegments(text, [{ text: doubt }]).segments]).toEqual([doubt, want]);
  // Two doubts in one formula: the second overlaps the first once widened, so it is listed apart.
  expect(doubtSegments(text, [{ text: "x^2" }, { text: "6 = 0" }]).unplaced).toEqual([1]);
  expect(formulaSpans("a \\(x\\) and \\[y\\] and $$z$$")).toEqual([[2, 7], [12, 17], [22, 27]]);
});

test("fixing a doubt replaces its words and settles it; a hand edit of Lean is no longer checked", () => {
  const r: RegionResult = { kind: "text", text: "the cat sat", doubts: [{ text: "cat", alternatives: ["cot"] }, { text: "sat" }] };
  expect(fixDoubt(r, 0, "cot")).toEqual({ kind: "text", text: "the cot sat", doubts: [{ text: "sat" }] });
  expect(fixDoubt(r, 5, "x")).toBe(r);
  expect(editResult({ kind: "latex", latex: "x", doubts: [{ text: "x" }] }, "y")).toEqual({ kind: "latex", latex: "y" });
  const lean = editResult({ kind: "lean", lean: { statement: "a", checked: "yes", by: "Lean 4" } }, "b");
  expect(lean.lean).toEqual({ statement: "b", checked: "not-run" });
});

test("Lean's words say the true state: read, proved, false or undecided, refused with its errors, or not checked and why", () => {
  const cases: Array<[NonNullable<RegionResult["lean"]>, string | undefined, string]> = [
    [{ statement: "theorem t : 2 + 2 = 4", checked: "yes", by: "Lean" }, undefined, "Lean can read this statement. It has not checked whether it is true."],
    [{ statement: "theorem t : 2 + 2 = 4", checked: "yes", truth: { verdict: "proved", tactic: "rfl" } }, undefined, "Lean proved this."],
    [{ statement: "theorem t : 2 + 2 = 5", checked: "yes", truth: { verdict: "refuted", tactic: "norm_num" } }, undefined, "Lean shows this is false."],
    [{ statement: "theorem t (x : ℝ) : x ^ 2 > 0", checked: "yes", truth: { verdict: "unknown" } }, undefined, "Lean can read this statement. It could not decide whether it is true."],
    [{ statement: "t", checked: "no", errors: ["e"] }, undefined, "Lean found 1 error in this statement."],
    [{ statement: "t", checked: "no", errors: ["e", "f"] }, undefined, "Lean found 2 errors in this statement."],
    // A stored "no" with no errors (a check that ran out of time, before the server said so) never reads as a pass.
    [{ statement: "t", checked: "no" }, undefined, "Lean did not accept this statement and gave no reason."],
    [{ statement: "t", checked: "not-run" }, undefined, "Not checked by Lean."],
    [{ statement: "t", checked: "not-run" }, "Lean did not check this: the math service is not ready.", "Not checked by Lean: the math service is not ready."],
    // An older server's note says "convert again"; the card's one action is Check again, so the words say that verb.
    [{ statement: "t", checked: "not-run" }, "Lean did not check this: it ran past its time limit. Lean is likely still warming up; convert again in a minute.", 'Not checked by Lean: it ran past its time limit. Lean is likely still warming up. Try "Check again" in a minute.'],
    [{ statement: "t", checked: "not-run" }, 'Lean did not check this: Lean is likely still warming up. Try "Check again" in a minute.', 'Not checked by Lean: Lean is likely still warming up. Try "Check again" in a minute.'],
  ];
  for (const [lean, note, words] of cases) expect({ lean, note, words: leanWords(lean, note) }).toEqual({ lean, note, words });
  for (const [lean, note] of cases) expect(/\b0 errors|Checked by Lean|accepts/.test(leanWords(lean, note))).toBe(false);
  expect(leanTruthBy({ statement: "t", checked: "yes", truth: { verdict: "refuted", tactic: "norm_num" } })).toBe("Lean proved its negation with the tactic norm_num, one of a short fixed list it tries on every statement.");
  expect(leanTruthBy({ statement: "t", checked: "yes", truth: { verdict: "unknown" } })).toBeNull();
  expect(leanTruthBy({ statement: "t", checked: "yes" })).toBeNull();
});

test("Check again is offered only on a converted Lean result Lean did not settle, with a statement", () => {
  const lean = (checked: "yes" | "no" | "not-run", statement = "theorem t : 2 + 2 = 4", truth?: "proved" | "refuted" | "unknown") => ({ kind: "lean" as const, lean: { statement, checked, ...(truth ? { truth: { verdict: truth } } : {}) } });
  const cases: Array<[string, { state: string; result?: RegionResult }, boolean]> = [
    ["not-run", { state: "converted", result: lean("not-run") }, true],
    ["yes, no truth tried", { state: "converted", result: lean("yes") }, true],
    ["yes, undecided", { state: "converted", result: lean("yes", undefined, "unknown") }, true],
    ["yes, proved", { state: "converted", result: lean("yes", undefined, "proved") }, false],
    ["yes, refuted", { state: "converted", result: lean("yes", undefined, "refuted") }, false],
    ["no", { state: "converted", result: lean("no") }, false],
    ["empty statement", { state: "converted", result: lean("not-run", "  ") }, false],
    ["converting", { state: "converting", result: lean("not-run") }, false],
    ["latex", { state: "converted", result: { kind: "latex", latex: "x" } }, false],
  ];
  for (const [name, r, want] of cases) expect([name, canCheckLean(r)]).toEqual([name, want]);
  expect(checkLeanPath("r 1")).toBe("/api/canvas/region/r%201/check-lean");
  expect(checkLeanFailure(409, "busy")).toContain("busy");
  expect(checkLeanFailure(null, undefined)).toContain("could not be reached");
});

test("a portal's name says truly where it goes: a section or a place on this page, or another page by its name", () => {
  const p = (to: { page: string; region?: string }, more: { label?: string; by?: "person" | "agent" } = {}) => ({ to: { x: 0, y: 0, ...to }, by: more.by ?? ("person" as const), ...(more.label ? { label: more.label } : {}) });
  const names = { here: "p1", regionName: (id: string) => (id === "r2" ? "Section 2" : undefined), pageName: (id: string) => (id === "p2" ? "Algebra" : undefined) };
  expect(portalWords(p({ page: "p1" }), names)).toBe("Portal to a place on this page");
  expect(portalWords(p({ page: "p1", region: "r2" }), names)).toBe("Portal to Section 2 on this page");
  expect(portalWords(p({ page: "p1", region: "gone" }), names)).toBe("Portal to a place on this page");
  expect(portalWords(p({ page: "p2" }), names)).toBe("Portal to page Algebra");
  expect(portalWords(p({ page: "p3" }), names)).toBe("Portal to page p3");
  expect(portalWords(p({ page: "p2" }, { label: "proof", by: "agent" }), names)).toBe("Portal proof to page Algebra, made by the agent");
});

test("a portal chip's tooltip says what pressing it does: go to where it leads", () => {
  const names = { here: "p1", regionName: (id: string) => (id === "r2" ? "Section 2" : undefined), pageName: (id: string) => (id === "p2" ? "Algebra" : undefined) };
  const cases: Array<[{ page: string; region?: string }, string]> = [
    [{ page: "p1" }, "Go to a place on this page"],
    [{ page: "p1", region: "r2" }, "Go to Section 2 on this page"],
    [{ page: "p2" }, "Go to page Algebra"],
    [{ page: "p3" }, "Go to page p3"],
  ];
  for (const [to, want] of cases) expect([to, portalTip({ to }, names)]).toEqual([to, want]);
});

test("a Lean statement is cut into pieces that keep together: its name, each binder, and its claim", () => {
  expect(leanPieces("theorem two_plus_two : 2 + 2 = 4")).toEqual(["theorem two_plus_two", ": 2 + 2 = 4"]);
  expect(leanPieces("theorem sq (x : ℝ) (h : 0 < x) : x ^ 2 ≥ 0")).toEqual(["theorem sq", "(x : ℝ)", "(h : 0 < x)", ": x ^ 2 ≥ 0"]);
  expect(leanPieces("theorem t {α : Type} [Group α] (f : α → α) : f = f")).toEqual(["theorem t", "{α : Type}", "[Group α]", "(f : α → α)", ": f = f"]);
  expect(leanPieces("2 + 2 = 4")).toEqual(["2 + 2 = 4"]);
  expect(leanPieces("")).toEqual([]);
});

test("a portal's end is the region under the point, else the place; its address round-trips", () => {
  expect(portalEndAt({ x: 10, y: 10 }, [region()])).toEqual({ x: 10, y: 10, region: "r1" });
  expect(portalEndAt({ x: 500, y: 10 }, [region()])).toEqual({ x: 500, y: 10 });
  const p = makePortal({ id: "q", page: "p1", from: { x: 1, y: 2 }, toPage: "p2", to: { x: 3, y: 4 }, label: "  ", created: 9 });
  expect(p).toEqual({ id: "q", page: "p1", from: { x: 1, y: 2 }, to: { x: 3, y: 4, page: "p2" }, by: "person", created: 9 });
  const query = new URLSearchParams(placeQuery({ page: "p2", x: 3, y: 4, zoom: 1.5, region: "r1", back: "p1" }));
  expect(parseAt(query.get("at"))).toEqual({ x: 3, y: 4, zoom: 1.5 });
  expect([query.get("page"), query.get("region"), query.get("back")]).toEqual(["p2", "r1", "p1"]);
  expect(parseAt("1,x")).toBeNull();
  expect(parseAt("1,2,0")).toBeNull();
  expect(parsePendingPortal(JSON.stringify({ page: "p1", from: { x: 1, y: 2, region: "r" } }))).toEqual({ page: "p1", from: { x: 1, y: 2, region: "r" } });
  expect(parsePendingPortal("{}")).toBeNull();
});

test("polling slows down, and only a change to converted or failed is announced", () => {
  expect(pollDelay(0)).toBe(1000);
  expect(pollDelay(20)).toBe(10_000);
  const before = new Map([["r1", region({ state: "converting" })], ["r2", region({ id: "r2", state: "converting" })]]);
  const after = [region({ state: "converted", result: { kind: "image" } }), region({ id: "r2", state: "converting" }), region({ id: "r3", state: "failed" })];
  expect(stateChanges(before, after).map((r) => r.id)).toEqual(["r1"]);
});

test("the page polls only while a region converts; a failed or converted one ends the polling", () => {
  expect(stillConverting([region({ state: "converting" }), region({ id: "r2", state: "failed" })])).toBe(true);
  expect(stillConverting([region({ state: "failed" }), region({ id: "r2", state: "converted" })])).toBe(false);
  expect(stillConverting([])).toBe(false);
});

test("the convert sheet says what leaves the device: a picture goes to no model; other kinds name the reader, or why none reads", () => {
  expect(goesLine("image", { ready: true, name: "M" })).toContain("No model reads it");
  expect(goesLine("latex", { ready: true, name: "Gemini through OpenRouter" })).toContain("goes to Gemini through OpenRouter");
  expect(goesLine("text", { ready: false, why: "OPENROUTER_API_KEY is not set" })).toBe("Reading handwriting is not set up on your Mac yet. Picture still works.");
  expect(goesLine("text", { ready: false, why: "" })).not.toMatch(/server|OPENROUTER|_KEY/);
  expect(goesLine("auto", null)).toContain("the reader set up on your Mac");
});

test("a converted section's dot opens its card; any other section's dot opens the convert sheet", () => {
  const done = region({ state: "converted", result: { kind: "latex", latex: "x" } });
  expect(dotOpens(done)).toBe("card");
  expect(dotOpens(region())).toBe("sheet");
  expect(dotOpens(region({ state: "converting" }))).toBe("sheet");
  expect(dotOpens(region({ state: "failed" }))).toBe("sheet");
  expect(dotOpens(region({ state: "converted" }))).toBe("sheet");
});

test("one card at a time: a dot opens its own and closes another; pressed again it closes", () => {
  expect(afterDot(null, "a")).toBe("a");
  expect(afterDot("a", "b")).toBe("b");
  expect(afterDot("a", "a")).toBeNull();
});

test("a section's outline is faint at rest, plain while it is in use, the accent while converting", () => {
  const rest = outlineLook("converted", false);
  const hot = outlineLook("converted", true);
  expect(rest.alpha).toBeLessThan(0.25);
  expect(hot.alpha).toBeGreaterThan(rest.alpha);
  expect(rest.accent || hot.accent).toBe(false);
  expect(outlineLook("ink", false)).toEqual(rest);
  expect(outlineLook("converting", false)).toEqual({ alpha: 0.9, accent: true });
});

test("how a region is shown: its kept choice, else this device's, else the result in place; a choice it cannot take is the result", () => {
  const withInk = { strokeIds: ["a"], result: { kind: "latex" as const, latex: "x" } };
  expect(shownAs(withInk, undefined)).toBe("result");
  expect(shownAs(withInk, "both")).toBe("both");
  expect(shownAs({ ...withInk, show: "ink" }, "both")).toBe("ink");
  expect(shownAs({ ...withInk, show: "hand" }, undefined)).toBe("result");
  expect(shownAs({ strokeIds: [], result: { kind: "latex" as const, latex: "x" }, show: "ink" }, undefined)).toBe("result");
});

test("the quiet line under an unsettled section: busy, failed with Try again, none for the cap or no key", () => {
  const busy = "The reading service is busy. Trying again…";
  expect(regionStatus({ state: "converting", progress: busy })).toEqual({ text: busy, retry: false });
  expect(regionStatus({ state: "converting" })).toBeNull();
  expect(regionStatus({ state: "converted" })).toBeNull();
  const failed = "The reading service is busy right now (provider: Wafer is rate-limited). Your ink is safe. Try again.";
  expect(regionStatus({ state: "failed", error: failed })).toEqual({ text: "The reading service is busy right now. Your ink is safe. Try again.", retry: true, route: "Wafer is rate-limited." });
  expect(regionStatus({ state: "failed", error: "Today's reading budget is spent (the daily cap). Your ink is safe. Try again tomorrow, or raise the cap on your Mac." })?.retry).toBe(false);
  expect(regionStatus({ state: "failed", error: "The reading service has no working key on your Mac (OPENROUTER_API_KEY). Your ink is safe." })?.retry).toBe(false);
  expect(regionStatus({ state: "failed", error: "no picture" })).toEqual({ text: "Could not convert: no picture.", retry: true });
  expect(stateWords(region({ state: "converting", progress: busy }))).toBe("The reading service is busy. Trying again…");
  expect(stateWords(region({ state: "failed", error: failed }))).toBe(failed.slice(0, -1));
});

test("a reader's failure says what it means; the provider waits apart", async () => {
  const { providerApart, regionStatus } = await import("./canvas-regions.ts");
  expect(providerApart("The reading service is busy right now (provider: Wafer is rate-limited). Your ink is safe. Try again.")).toEqual({ head: "The reading service is busy right now. Your ink is safe. Try again.", route: "Wafer is rate-limited." });
  expect(providerApart("Could not convert.")).toEqual({ head: "Could not convert.", route: null });
  const st = regionStatus({ state: "failed", error: "The reading service is busy right now (provider: Wafer is rate-limited). Your ink is safe. Try again." });
  expect(st?.text).toBe("The reading service is busy right now. Your ink is safe. Try again.");
  expect(st?.route).toBe("Wafer is rate-limited.");
  expect(st?.text).not.toMatch(/provider|\(/u);
});
