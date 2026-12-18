/**
 * The page reads POST /api/hand/trace as lara-server builds it. The fixture below is the server's
 * own test case (apps/lara-server/src/hand-api.test.ts, "trace runs the model's letters through
 * handstil's fromTraced"): the same four traced letters, one of them torn past handstil's stroke
 * cap, made into a reply the way the server's toSamples makes it, then sent through JSON.
 */
import { expect, test } from "bun:test";
import { DEFAULT_METRICS, fromTraced } from "handstil";
import { parseTrace } from "./hand-api.ts";

const char = (c: string, x: number, line = 0) => ({ char: c, line, box: { x, y: 0.1, w: 0.1, h: 0.2 }, paths: [[[x, 0.1], [x + 0.05, 0.2], [x + 0.1, 0.3]]] });
/** A letter whose one path jumps from corner to corner, so handstil splits it past its stroke cap. */
const torn = (c: string, x: number) => ({ char: c, line: 0, box: { x, y: 0.1, w: 0.1, h: 0.2 }, paths: [Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? [x, 0.1] : [x + 0.1, 0.3]))] });
const chars = [char("a", 0.1), char("b", 0.3), torn("c", 0.5), char("a", 0.7)];
const photo = { width: 1000, height: 500 };

/** lara-server's toSamples (apps/lara-server/src/hand-trace.ts), as the reply goes out. */
function serverReply(): unknown {
  const letters = chars.map((c) => ({ char: c.char, line: c.line, box: { x: c.box.x, y: c.box.y, width: c.box.w, height: c.box.h }, strokes: c.paths.map((p) => p.map(([x, y]) => ({ x: x!, y: y! }))) }));
  const done = fromTraced(letters, { imageSize: photo, metrics: DEFAULT_METRICS });
  const body = { samples: done.samples, left: done.problems.map((p) => ({ index: p.index, char: chars[p.index]?.char ?? "", problem: p.problem })) };
  return JSON.parse(JSON.stringify(body)) as unknown;
}

test("the server's reply { samples, left } gives the trainer every cleaned sample and each left-out letter with its reason", () => {
  const reply = serverReply() as { samples: { index: number; char: string; sample: { strokes: unknown[]; baseline: number; xHeight: number } }[]; left: unknown[] };
  expect(reply.samples.map((s) => [s.index, s.char])).toEqual([[0, "a"], [1, "b"], [3, "a"]]);
  const t = parseTrace(reply, photo);
  expect(t.writings.map((w) => w.char)).toEqual(["a", "b", "a"]);
  expect(t.writings.map((w) => w.sample.strokes)).toEqual(reply.samples.map((s) => s.sample.strokes) as never);
  expect(t.writings.map((w) => w.sample.xHeight)).toEqual(reply.samples.map((s) => s.sample.xHeight));
  expect(t.writings[0]!.sample.baseline).toBe(reply.samples[0]!.sample.baseline);
  expect(t.writings[0]!.sample.source).toBe("photo");
  expect(t.leftOut.length).toBe(1);
  expect(t.leftOut[0]!.index).toBe(2);
  expect(t.leftOut[0]!.char).toBe("c");
  expect(t.leftOut[0]!.reason).toContain("more than 32 strokes");
  // The count in handstil's words names a list the person never saw, so it is taken off.
  expect(t.leftOut[0]!.reason.startsWith("Letter")).toBe(false);
});

test("in the server's reply, a sample that does not hold is left out by its index, and a bad entry is skipped", () => {
  const reply = serverReply() as { samples: Record<string, unknown>[]; left: Record<string, unknown>[] };
  const broken = {
    samples: [reply.samples[0]!, { index: 5, char: "q", sample: { strokes: [], baseline: 1, xHeight: 1 } }, { index: -1, char: "z", sample: reply.samples[0]!.sample }, "junk"],
    left: [...reply.left, { index: 7, char: "", problem: "too faint" }, { index: 8, problem: "" }, { char: "x", problem: "no index" }],
  };
  const t = parseTrace(broken, photo);
  expect(t.writings.map((w) => w.char)).toEqual(["a"]);
  expect(t.leftOut.map((l) => [l.index, l.char])).toEqual([[2, "c"], [5, "q"], [7, undefined]]);
  expect(t.leftOut[2]!.reason).toBe("too faint");
  expect(parseTrace({ samples: [], left: [] }, photo)).toEqual({ writings: [], leftOut: [] });
});
