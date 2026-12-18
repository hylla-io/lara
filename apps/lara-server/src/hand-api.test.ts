import { expect, test } from "bun:test";
import type { Model as BlickaModel } from "blicka";
import { fakeModel, type FakeStep, ModelError } from "uttag";
import { createHandApi } from "./hand-api.ts";
import { describeForAgent, MAX_DESCRIPTION } from "./hand-advise.ts";
import { createHandStore } from "./hand.ts";
import { checkTrace, TRACE_LIMITS } from "./hand-trace.ts";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const HAND = {
  format: "handstil.hand",
  version: 1,
  name: "mine",
  metrics: { xHeight: 0.5, capHeight: 0.7, ascent: 0.8, descent: 0.28 },
  settings: { slant: 6, size: 48, letterGap: 0.04, wordGap: 0.34, lineHeight: 1.5, baselineWander: 0.02, joined: false, jitter: { starts: 0.015, ends: 0.015, curvature: 0.012, width: 0.04, gaps: 0.03, pressure: 0.12 }, jitterScale: 1, tool: "pen" },
  glyphs: {
    a: [{ advance: 0.5, paths: [[{ x: 0, y: 0, s: 0.02 }, { x: 0.3, y: -0.5, s: 0.04 }]], jitter: { starts: 0.02 } }],
    y: [{ advance: 0.45, paths: [[{ x: 0, y: -0.5 }, { x: 0.2, y: 0.3 }]] }],
  },
};
const PROGRESS = { format: "handstil.trainer", version: 1, queue: ["a", "y"], entries: { a: { status: "accepted", samples: [{}, {}, {}] } } };
const PNG = { mediaType: "image/png", data: "iVBORw0KGgo=" };

async function setup(script: FakeStep[], options: { ready?: boolean; stored?: boolean } = {}) {
  const model = fakeModel(script);
  const handFile = memoryTextFile(options.stored === false ? null : JSON.stringify(HAND));
  const store = createHandStore({
    handFile,
    progressFile: memoryTextFile(JSON.stringify(PROGRESS)),
    blobs: await openBlobStore({ files: memoryBlobFiles() }),
    log: await openChangeLog({ dir: "/d", files: memoryLogFiles() }),
    now: () => 0,
    newId: counterIds(),
  });
  const lines: string[] = [];
  const reader = options.ready === false ? { ready: false as const, why: "no key" } : { ready: true as const, model: model as unknown as BlickaModel, modelName: "vendor/m", providers: [] };
  const api = createHandApi({ store, reader, log: (l) => lines.push(l) });
  const post = async (path: string, body: unknown) => {
    const r = (await api.post(path, JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { model, post, lines, handFile };
}

const char = (c: string, x: number) => ({ char: c, box: { x, y: 0.1, w: 0.1, h: 0.2 }, paths: [[[x, 0.1], [x + 0.05, 0.2], [x + 0.05, 0.2], [x + 0.1, 0.3]]] });
const reply = (json: unknown) => ({ text: JSON.stringify(json), json });

test("trace sends the image and a careful prompt, and answers letters grouped by character, cleaned", async () => {
  const s = await setup([reply({ chars: [char("a", 0.1), char("b", 0.3), char("a", 0.5)] })]);
  const r = await s.post("/api/hand/trace", { image: PNG, expect: "a b a" });
  expect(r.status).toBe(200);
  const letters = r.body.letters as Array<{ char: string; samples: Array<{ paths: number[][][]; box: unknown }> }>;
  expect(letters.map((l) => [l.char, l.samples.length])).toEqual([["a", 2], ["b", 1]]);
  expect(letters[0]!.samples[0]!.paths[0]!.length).toBe(3);
  const sent = s.model.requests[0]!;
  expect(sent.tag).toBe("lara-hand-trace");
  expect(sent.json?.name).toBe("handstil_trace");
  expect(sent.messages[0]!.parts[0]).toEqual({ type: "image", mediaType: "image/png", data: PNG.data });
  const task = (sent.messages[0]!.parts[1] as { text: string }).text;
  for (const words of ["reading order", "middle of the stroke", "fractions of the image", '"a b a"']) expect(task).toContain(words);
});

test("a malformed trace gets one repair round naming its problems, then 502 reader-failed", async () => {
  const bad = reply({ chars: [{ char: "ab", box: { x: 0, y: 0, w: 0, h: 1 }, paths: [[[0, 0]]] }] });
  const fixed = await setup([bad, reply({ chars: [char("a", 0.1)] })]);
  expect((await fixed.post("/api/hand/trace", { image: PNG })).status).toBe(200);
  const repair = (fixed.model.requests[1]!.messages[2]!.parts[0] as { text: string }).text;
  expect(repair).toContain("exactly one character");
  const failed = await setup([bad, bad]);
  const r = await failed.post("/api/hand/trace", { image: PNG });
  expect(r).toEqual({ status: 502, body: { error: "reader-failed", message: "the agent could not do this; try again" } });
  expect(failed.lines).toEqual(["lara-server: a hand trace failed (malformed)"]);
});

test("a trace that differs from the person's list is asked again once, then kept", async () => {
  const s = await setup([reply({ chars: [char("o", 0.1)] }), reply({ chars: [char("o", 0.1)] })]);
  const r = await s.post("/api/hand/trace", { image: PNG, expect: "a" });
  expect(r.status).toBe(200);
  expect(s.model.requests.length).toBe(2);
});

test("trace refuses before any call: no reader 503, bad image 400, too large 413; the cap 402", async () => {
  expect((await (await setup([], { ready: false })).post("/api/hand/trace", { image: PNG })).body.error).toBe("no-reader");
  const s = await setup([]);
  expect((await s.post("/api/hand/trace", { image: { mediaType: "image/gif", data: "AA==" } })).status).toBe(400);
  expect((await s.post("/api/hand/trace", { image: { mediaType: "image/png", data: "not base64!" } })).status).toBe(400);
  expect((await s.post("/api/hand/trace", { image: { mediaType: "image/png", data: "A".repeat(6 * 1024 * 1024 + 4) } })).status).toBe(413);
  expect((await s.post("/api/hand/trace", { image: PNG, expect: "x".repeat(401) })).status).toBe(400);
  expect(s.model.requests.length).toBe(0);
  const capped = await setup([new ModelError({ kind: "refused-by-limits", message: "cap" })]);
  expect((await capped.post("/api/hand/trace", { image: PNG })).body.error).toBe("limit");
});

test("checkTrace caps counts and keeps points inside the image", () => {
  const many = { chars: Array.from({ length: TRACE_LIMITS.chars + 1 }, () => char("a", 0.1)) };
  expect(checkTrace(many, null).ok).toBe(false);
  const longPath = { chars: [{ ...char("a", 0.1), paths: [Array.from({ length: TRACE_LIMITS.pointsPerPath + 1 }, (_, i) => [0.1, i / 1000])] }] };
  expect(checkTrace(longPath, null).ok).toBe(false);
  const outside = { chars: [{ ...char("a", 0.1), paths: [[[0.1, 0.1], [1.5, 0.1]]] }] };
  expect(checkTrace(outside, null).ok).toBe(false);
  const edge = checkTrace({ chars: [{ ...char("a", 0.1), paths: [[[-0.01, 0.1], [1.01, 0.1]]] }] }, null);
  expect(edge.ok && edge.value[0]!.samples[0]!.paths[0]).toEqual([[0, 0.1], [1, 0.1]]);
});

test("advise describes the stored hand, converts the agent's adjustments to handstil's form and applies none", async () => {
  const s = await setup([
    reply({
      explain: "Shorter tail on y; a varies less.",
      adjustments: [
        { glyph: "y", setting: "tail", change: { kind: "scale", value: 0.8 }, why: "The tail is shorter." },
        { glyph: "a", setting: "spread", change: { kind: "scale", value: 0.7 }, why: "a varies less." },
        { glyph: null, setting: "slant", change: { kind: "set", value: 4 }, why: "Less lean." },
        { glyph: null, setting: "jitterScale", change: { kind: "scale", value: 1.5 }, why: "More life." },
        { glyph: null, setting: "letterGap", change: { kind: "add", value: 0.01 }, why: "Air." },
      ],
    }),
  ]);
  const before = s.handFile.text;
  const r = await s.post("/api/hand/advise", { say: "the tail of y is too long and my a varies too much" });
  expect(r.status).toBe(200);
  expect(r.body).toEqual({
    explain: "Shorter tail on y; a varies less.",
    adjustments: [
      { glyph: "y", setting: "tail", change: 0.8, why: "The tail is shorter." },
      { glyph: "a", setting: "spread", change: 0.7, why: "a varies less." },
      { setting: "slant", change: -2, why: "Less lean." },
      { setting: "jitterScale", change: 0.5, why: "More life." },
      { setting: "letterGap", change: 0.01, why: "Air." },
    ],
  });
  expect(s.handFile.text).toBe(before);
  const sent = s.model.requests[0]!;
  expect(sent.tag).toBe("lara-hand-advise");
  const task = (sent.messages[0]!.parts[0] as { text: string }).text;
  expect(task).toContain('"key":"a","variants":1,"strokes":1,"points":2,"advance":0.5,"spread":0.03,"jitter":{"starts":0.02},"samples":3');
  expect(task).toContain("the tail of y is too long");
});

test("advise repairs a reply naming a glyph the hand lacks or the wrong kind; 404 with no hand; 400 bad say", async () => {
  const bad = reply({ explain: "x", adjustments: [{ glyph: "q", setting: "tail", change: { kind: "scale", value: 0.8 }, why: "w" }, { glyph: "y", setting: "raise", change: { kind: "scale", value: 2 }, why: "w" }] });
  const s = await setup([bad, bad]);
  expect((await s.post("/api/hand/advise", { say: "less" })).status).toBe(502);
  const repair = (s.model.requests[1]!.messages[2]!.parts[0] as { text: string }).text;
  expect(repair).toContain("glyph must be a key the hand has");
  expect(repair).toContain("raise of a glyph takes kind add");
  expect((await (await setup([], { stored: false })).post("/api/hand/advise", { say: "less" })).body.error).toBe("no-hand");
  for (const say of ["", "x".repeat(2001), 5]) expect((await s.post("/api/hand/advise", { say })).status).toBe(400);
});

test("the description of a large hand stays under its cap and counts what it leaves out", () => {
  const glyphs: Record<string, unknown[]> = {};
  for (let i = 0; i < 2000; i++) glyphs["g" + i] = [{ advance: 0.5, paths: [[{ x: 0, y: 0 }, { x: 1, y: 1 }]] }];
  const text = describeForAgent({ ...HAND, glyphs }, null);
  expect(text.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
  expect((JSON.parse(text) as { glyphsNotListed: number }).glyphsNotListed).toBeGreaterThan(0);
});
