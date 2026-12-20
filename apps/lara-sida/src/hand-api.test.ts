import { expect, test } from "bun:test";
import { BUILTIN_HAND, fromTraced, handToJson } from "handstil";
import { createTrainer, loadTrainer, saveTrainer, splitProgress } from "handstil/trainer";
import { adviseBody, handFailure, handPutBody, parseAdvice, parseStoredHand, parseTrace, traceBody } from "./hand-api.ts";
import { serverError, serverMessage } from "./server-words.ts";

const handJson = JSON.parse(handToJson(BUILTIN_HAND)) as unknown;

test("the hand travels once: PUT sends the progress without the hand inside it, and GET joins them again", () => {
  const progress = saveTrainer(createTrainer({ hand: BUILTIN_HAND, queue: ["l", "i"] }));
  const text = handPutBody(BUILTIN_HAND, progress);
  const body = JSON.parse(text) as { hand: unknown; progress: Record<string, unknown> };
  expect(Object.hasOwn(body.progress, "hand")).toBe(false);
  expect(body.progress.format).toBe("handstil.trainer");
  expect(text.length).toBeLessThan(progress.length + handToJson(BUILTIN_HAND).length * 0.2);
  const back = parseStoredHand(body);
  expect(loadTrainer(back.progress!).hand).toEqual(loadTrainer(progress).hand);
  // An older copy that still holds its hand reads as it is.
  expect(parseStoredHand({ hand: handJson, progress: JSON.parse(progress) as unknown }).progress).toBe(progress);
});

test("the server keeps hand and progress apart and joins them itself: PUT sends them split, and a split GET is joined with joinProgress", () => {
  const progress = saveTrainer(createTrainer({ hand: BUILTIN_HAND, queue: ["a", "b"] }));
  const parts = splitProgress(progress);
  // PUT: the progress part as handstil splits it, never a second hand.
  const put = JSON.parse(handPutBody(BUILTIN_HAND, progress)) as { progress: unknown };
  expect(put.progress).toEqual(JSON.parse(parts.progress));
  // GET, as the server answers: the two parts side by side, through JSON.
  const reply = JSON.parse(JSON.stringify({ hand: JSON.parse(parts.hand), progress: JSON.parse(parts.progress) })) as unknown;
  const got = parseStoredHand(reply);
  expect(loadTrainer(got.progress!)).toEqual(loadTrainer(progress));
});

test("GET /api/hand: a valid hand and progress are kept, anything else is null", () => {
  const got = parseStoredHand({ hand: handJson, progress: { format: "x" } });
  expect(got.hand?.name).toBe(BUILTIN_HAND.name);
  expect(got.progress).toBe('{"format":"x"}');
  expect(parseStoredHand({ hand: { format: "nope" }, progress: "text" })).toEqual({ hand: null, progress: "text" });
  expect(parseStoredHand({ hand: null, progress: null })).toEqual({ hand: null, progress: null });
  expect(parseStoredHand("junk")).toEqual({ hand: null, progress: null });
});

test("PUT /api/hand sends the progress as an object, and leaves it out when there is none", () => {
  const body = JSON.parse(handPutBody(BUILTIN_HAND, '{"a":1}')) as { hand: { name: string }; progress: unknown };
  expect(body.hand.name).toBe(BUILTIN_HAND.name);
  expect(body.progress).toEqual({ a: 1 });
  expect(Object.keys(JSON.parse(handPutBody(BUILTIN_HAND, null)) as object)).toEqual(["hand"]);
  expect(Object.keys(JSON.parse(handPutBody(BUILTIN_HAND, "{broken")) as object)).toEqual(["hand"]);
});

const photo = { width: 1000, height: 500 };
/** One "l" written top to bottom, as an older server sent it: paths and box in fractions of the image. */
const oldL = { paths: [[[0.3, 0.32], [0.3, 0.41], [0.3, 0.5]] as [number, number][]], box: { x: 0.29, y: 0.32, w: 0.02, h: 0.18 } };
const cleaned = fromTraced([{ char: "l", box: { x: 0.29, y: 0.32, width: 0.02, height: 0.18 }, strokes: [[{ x: 0.3, y: 0.32 }, { x: 0.3, y: 0.41 }, { x: 0.3, y: 0.5 }]] }], { imageSize: photo }).samples[0]!.sample;

test("a current server's cleaned samples are used as they are, and its left-out letters keep their reasons", () => {
  const t = parseTrace({
    letters: [{ char: "l", samples: [cleaned, { strokes: [], baseline: 1, xHeight: 1 }] }],
    leftOut: [{ char: "g", index: 3, reason: "its height\ncould not be measured" }, { index: 5, reason: "x".repeat(400) }, { index: -1, reason: "bad" }, { index: 6 }],
  }, photo);
  expect(t.writings).toEqual([{ char: "l", sample: cleaned }]);
  expect(t.leftOut.map((l) => [l.char, l.index])).toEqual([["l", 1], ["g", 3], [undefined, 5]]);
  expect(t.leftOut[0]!.reason).toBe("This writing could not be read.");
  expect(t.leftOut[2]!.reason.length).toBe(200);
  expect(t.leftOut[1]!.reason).toBe("its height could not be measured");
});

test("an older server's paths in image fractions go through handstil's fromTraced, so both servers give the same sample", () => {
  const t = parseTrace({ letters: [{ char: "l", samples: [oldL] }] }, photo);
  expect(t.writings.length).toBe(1);
  expect(t.writings[0]!.sample).toEqual(cleaned);
  expect(t.writings[0]!.place).toEqual(oldL);
  expect(t.leftOut).toEqual([]);
  // Not the page's old making: pressure comes from the speed model, not a flat 0.5, and the samples sit in the guide box.
  expect(t.writings[0]!.sample.strokes[0]!.samples.every((q) => q.pressure === 0.5)).toBe(false);
});

test("an older server's writings: a sign takes its line's size; one that does not read is left out with a reason", () => {
  const sign = { paths: [[[0.5, 0.5], [0.52, 0.5]]], box: { x: 0.5, y: 0.49, w: 0.02, h: 0.02 } };
  const t = parseTrace({ letters: [{ char: "+", samples: [sign] }, { char: "l", samples: [oldL] }] }, photo);
  expect(t.writings.map((w) => w.char)).toEqual(["+", "l"]);
  const lonely = parseTrace({ letters: [{ char: "l", samples: [{ paths: [[[0.1, 0.2], [0.15, 0.25], ["x", 1]], [[0.3, 0.3]]], box: { x: 0.1, y: 0.2, w: 0, h: 0.05 } }] }, { char: "", samples: [] }, { char: 5 }] }, photo);
  expect(lonely.writings).toEqual([]);
  expect(lonely.leftOut).toEqual([{ char: "l", index: 0, reason: "This writing could not be read." }]);
  expect(parseTrace(null, photo)).toEqual({ writings: [], leftOut: [] });
});

test("the trace request carries the photo and, when given, the expected characters", () => {
  expect(JSON.parse(traceBody({ mediaType: "image/jpeg", data: "QUJD", expect: " abc " }))).toEqual({ image: { mediaType: "image/jpeg", data: "QUJD" }, expect: "abc" });
  expect(JSON.parse(traceBody({ mediaType: "image/png", data: "QQ==", expect: "  " }))).toEqual({ image: { mediaType: "image/png", data: "QQ==" } });
});

test("advice keeps each adjustment's own fields and its reason, as plain text", () => {
  const a = parseAdvice({
    adjustments: [{ glyph: "y", setting: "tail", change: 0.8, why: " The tail\nreaches the next line. ", extra: "<b>" }, { setting: "slant", change: -2 }, { setting: "x", change: "big" }, { glyph: 3, setting: "tail", change: 1 }, { setting: "size", change: 1, why: "w".repeat(500) }],
    explain: "Shorter tail.",
  })!;
  expect(a.proposals.slice(0, 2)).toEqual([{ adjustment: { glyph: "y", setting: "tail", change: 0.8 }, why: "The tail reaches the next line." }, { adjustment: { setting: "slant", change: -2 }, why: "" }]);
  expect(a.proposals[2]!.why.length).toBe(300);
  expect(a.explain).toBe("Shorter tail.");
  expect(parseAdvice({ explain: "no list" })).toBeUndefined();
});

test("every advise request carries the hand the page holds now", () => {
  const body = JSON.parse(adviseBody("  my a varies too much ", BUILTIN_HAND)) as { say: string; hand: unknown };
  expect(body.say).toBe("my a varies too much");
  expect(body.hand).toEqual(handJson);
});

test("every failure is a plain sentence; the server's message is shown when it sent one", () => {
  const cases: Array<[number | null, unknown, "load" | "save" | "trace" | "advise", string]> = [
    [null, null, "save", "Not saved: Lära on your Mac cannot be reached. A copy is kept on this device."],
    [404, null, "trace", "Lära on your Mac cannot read photos of handwriting yet."],
    [404, { error: "no-hand", message: "no hand is stored yet; save one first" }, "advise", "There is no hand to change yet: write a few letters first."],
    [404, { error: "not-found" }, "advise", "Lära on your Mac cannot propose changes to a hand yet."],
    [413, { error: "too-large", message: "the body is too large" }, "save", "Not saved: the hand and its samples are too large to keep. Remove some samples, then it saves again."],
    [413, { error: "too-large" }, "trace", "The photo is too large to send. Try a smaller photo."],
    [503, { error: "no-reader" }, "trace", "The reader is not switched on on your Mac yet, so this cannot be done right now."],
    [402, { error: "limit" }, "advise", "The spending limit for the reader is reached. Nothing was charged for this."],
    [502, { error: "reader-failed" }, "trace", "The reader did not give a usable answer. Try again."],
    [422, { error: "bad-hand", message: "glyphs.a[0].advance: must be a number" }, "save", "Not saved: Lära on your Mac says the hand is not valid (glyphs.a[0].advance: must be a number)."],
    [500, { error: "store", message: "disk\nfull" }, "load", "That did not work (Lära on your Mac said: disk full)."],
  ];
  expect(handFailure(null, null, "save", { deviceFull: true })).toBe("Not saved: Lära on your Mac cannot be reached. This device's storage is full too, so the change is kept only in this open page until it saves.");
  expect(handFailure(413, null, "save", { deviceFull: true })).toContain("kept only in this open page");
  for (const [status, body, what, want] of cases) expect({ status, what, got: handFailure(status, body, what) }).toEqual({ status, what, got: want });
  expect(serverMessage({ message: "x".repeat(300) }).length).toBe(200);
  expect(serverMessage("text")).toBe("");
  expect(serverError({ error: "full" })).toBe("full");
});

test("a current tracing's letter keeps its box on the photo, when the server gives one that lies inside it", () => {
  const done = fromTraced([{ char: "a", line: 0, box: { x: 0.1, y: 0.1, width: 0.1, height: 0.2 }, strokes: [[{ x: 0.1, y: 0.12 }, { x: 0.15, y: 0.25 }, { x: 0.19, y: 0.12 }]] }], { imageSize: { width: 1000, height: 500 } });
  const s = done.samples[0]!;
  const t = parseTrace({ samples: [{ ...s, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.2 } }, { ...s, index: 1, box: { x: 0.95, y: 0.1, w: 0.2, h: 0.2 } }], left: [] }, { width: 1000, height: 500 });
  expect(t.writings[0]!.place?.box).toEqual({ x: 0.1, y: 0.1, w: 0.1, h: 0.2 });
  // A box past the photo's edge is not used: that letter is shown by its traced shape.
  expect(t.writings[1]!.place).toBeUndefined();
});
