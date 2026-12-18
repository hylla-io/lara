import { expect, test } from "bun:test";
import { BUILTIN_HAND, handToJson } from "handstil";
import { adviseBody, handFailure, handPutBody, parseAdvice, parseStoredHand, parseTrace, traceBody } from "./hand-api.ts";
import { serverError, serverMessage } from "./server-words.ts";

const handJson = JSON.parse(handToJson(BUILTIN_HAND)) as unknown;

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

test("a trace keeps letters with readable samples and drops the rest", () => {
  const letters = parseTrace({
    letters: [
      { char: "a", samples: [{ paths: [[[0.1, 0.2], [0.15, 0.25], ["x", 1]], [[0.3, 0.3]]], box: { x: 0.1, y: 0.2, w: 0.05, h: 0.05 } }, { paths: [], box: { x: 0, y: 0, w: 1, h: 1 } }] },
      { char: "b", samples: [{ paths: [[[0, 0], [1, 1]]], box: { x: 0, y: 0, w: 0, h: 1 } }] },
      { char: "", samples: [] },
      { char: 5 },
    ],
  });
  expect(letters).toEqual([{ char: "a", samples: [{ paths: [[[0.1, 0.2], [0.15, 0.25]]], box: { x: 0.1, y: 0.2, w: 0.05, h: 0.05 } }] }]);
  expect(parseTrace(null)).toEqual([]);
});

test("the trace request carries the photo and, when given, the expected characters", () => {
  expect(JSON.parse(traceBody({ mediaType: "image/jpeg", data: "QUJD", expect: " abc " }))).toEqual({ image: { mediaType: "image/jpeg", data: "QUJD" }, expect: "abc" });
  expect(JSON.parse(traceBody({ mediaType: "image/png", data: "QQ==", expect: "  " }))).toEqual({ image: { mediaType: "image/png", data: "QQ==" } });
});

test("advice keeps each adjustment's own fields only", () => {
  const a = parseAdvice({ adjustments: [{ glyph: "y", setting: "tail", change: 0.8, extra: "<b>" }, { setting: "slant", change: -2 }, { setting: "x", change: "big" }, { glyph: 3, setting: "tail", change: 1 }], explain: "Shorter tail." })!;
  expect(a).toEqual({ adjustments: [{ glyph: "y", setting: "tail", change: 0.8 }, { setting: "slant", change: -2 }], explain: "Shorter tail." });
  expect(parseAdvice({ explain: "no list" })).toBeUndefined();
  expect(JSON.parse(adviseBody("  my a varies too much "))).toEqual({ say: "my a varies too much" });
});

test("every failure is a plain sentence; the server's message is shown when it sent one", () => {
  const cases: Array<[number | null, unknown, "load" | "save" | "trace" | "advise", string]> = [
    [null, null, "save", "Not saved: the server cannot be reached. A copy is kept on this device."],
    [404, null, "trace", "This server cannot read photos of handwriting yet."],
    [404, null, "advise", "This server has no agent to ask yet."],
    [503, { error: "no-reader" }, "trace", "No reader is set up on this server, so this cannot be done right now."],
    [402, { error: "limit" }, "advise", "The spending limit for the reader is reached. Nothing was charged for this."],
    [502, { error: "reader-failed" }, "trace", "The reader did not give a usable answer. Try again."],
    [422, { error: "bad-hand", message: "glyphs.a[0].advance: must be a number" }, "save", "Not saved: the server says the hand is not valid (glyphs.a[0].advance: must be a number)."],
    [500, { error: "store", message: "disk\nfull" }, "load", "That did not work (the server answered 500: disk full)."],
  ];
  for (const [status, body, what, want] of cases) expect({ status, what, got: handFailure(status, body, what) }).toEqual({ status, what, got: want });
  expect(serverMessage({ message: "x".repeat(300) }).length).toBe(200);
  expect(serverMessage("text")).toBe("");
  expect(serverError({ error: "full" })).toBe("full");
});
