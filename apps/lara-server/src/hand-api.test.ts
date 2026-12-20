import { expect, test } from "bun:test";
import type { Model as BlickaModel } from "blicka";
import { ADJUSTABLE_SETTINGS, BUILTIN_HAND, DEFAULT_METRICS, fromTraced, type Hand, validateHand } from "handstil";
import { fakeModel, type FakeStep, ModelError } from "uttag";
import { createHandApi } from "./hand-api.ts";
import { ADVISE_SCHEMA, describeForAgent, MAX_DESCRIPTION } from "./hand-advise.ts";
import { createHandStore } from "./hand.ts";
import { checkTrace, TRACE_LIMITS } from "./hand-trace.ts";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const HAND = JSON.parse(JSON.stringify(BUILTIN_HAND)) as Record<string, unknown>;
const PROGRESS = { format: "handstil.trainer", version: 2, entries: { a: { status: "accepted", samples: [{}, {}, {}] } } };

/** The first bytes of a PNG of the given size: its signature and the IHDR chunk. */
function pngHeader(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const PNG = { mediaType: "image/png", data: base64(pngHeader(1000, 500)) };

async function setup(script: FakeStep[], options: { ready?: boolean; stored?: boolean; storedText?: string } = {}) {
  const model = fakeModel(script);
  const handFile = memoryTextFile(options.storedText ?? (options.stored === false ? null : JSON.stringify(HAND)));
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
  const put = async (body: unknown) => {
    const r = (await api.put("/api/hand", JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { model, post, put, lines, handFile, api };
}

const char = (c: string, x: number, line = 0) => ({ char: c, line, box: { x, y: 0.1, w: 0.1, h: 0.2 }, paths: [[[x, 0.1], [x + 0.05, 0.2], [x + 0.05, 0.2], [x + 0.1, 0.3]]] });
/** A letter whose one path jumps from corner to corner, so handstil splits it past its stroke cap. */
const torn = (c: string, x: number) => ({ char: c, line: 0, box: { x, y: 0.1, w: 0.1, h: 0.2 }, paths: [Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? [x, 0.1] : [x + 0.1, 0.3]))] });
const reply = (json: unknown) => ({ text: JSON.stringify(json), json });

test("trace runs the model's letters through handstil's fromTraced: samples in the trainer's units, and what it left out", async () => {
  const chars = [char("a", 0.1), char("b", 0.3), torn("c", 0.5), char("a", 0.7)];
  const s = await setup([reply({ chars })]);
  const r = await s.post("/api/hand/trace", { image: PNG, expect: "a b c a" });
  expect(r.status).toBe(200);
  // The same as handstil gives for these letters, on a picture of 1000 by 500 pixels.
  const want = fromTraced(
    chars.map((c) => ({ char: c.char, line: c.line, box: { x: c.box.x, y: c.box.y, width: c.box.w, height: c.box.h }, strokes: c.paths.map((p) => dedupe(p).map(([x, y]) => ({ x, y }))) })),
    { imageSize: { width: 1000, height: 500 }, metrics: (validateHand(HAND) as Hand).metrics },
  );
  const samples = r.body.samples as Array<{ index: number; char: string; box?: unknown; sample: { strokes: unknown[]; baseline: number; xHeight: number } }>;
  expect(JSON.parse(JSON.stringify(want.samples))).toEqual(samples.map(({ box: _box, ...s }) => s));
  // Each sample says where its letter is on the photo, so the page can show the letter as it is there.
  expect(samples.map((x) => x.box)).toEqual(samples.map((x) => chars[x.index]!.box));
  expect(samples.map((x) => [x.index, x.char])).toEqual([[0, "a"], [1, "b"], [3, "a"]]);
  expect(samples.every((x) => x.sample.strokes.length > 0 && x.sample.xHeight > 0)).toBe(true);
  expect(r.body.left).toEqual([{ index: 2, char: "c", problem: want.problems[0]!.problem }]);
  expect(String((r.body.left as Array<{ problem: string }>)[0]!.problem)).toContain("more than 32 strokes");
  const sent = s.model.requests[0]!;
  expect(sent.tag).toBe("lara-hand-trace");
  expect(sent.json?.name).toBe("handstil_trace");
  expect(sent.messages[0]!.parts[0]).toEqual({ type: "image", mediaType: "image/png", data: PNG.data });
  const task = (sent.messages[0]!.parts[1] as { text: string }).text;
  for (const words of ["reading order", "middle of the stroke", "fractions of the image", "line of writing", '"a b c a"']) expect(task).toContain(words);
});

/** Points rounded to 1e-4 and repeats dropped, as checkTrace does. */
function dedupe(path: number[][]): number[][] {
  const r = path.map((p) => p.map((v) => Math.round(v * 10_000) / 10_000));
  return r.filter((p, i) => i === 0 || p[0] !== r[i - 1]![0] || p[1] !== r[i - 1]![1]);
}

test("trace measures letters in handstil's default metrics when no hand is stored", async () => {
  const s = await setup([reply({ chars: [char("x", 0.1)] })], { stored: false });
  const r = await s.post("/api/hand/trace", { image: PNG });
  const want = fromTraced([{ char: "x", line: 0, box: { x: 0.1, y: 0.1, width: 0.1, height: 0.2 }, strokes: [dedupe(char("x", 0.1).paths[0]!).map(([x, y]) => ({ x: x!, y: y! }))] }], { imageSize: { width: 1000, height: 500 }, metrics: DEFAULT_METRICS });
  expect((r.body.samples as Array<{ box?: unknown }>).map(({ box: _box, ...s }) => s)).toEqual(JSON.parse(JSON.stringify(want.samples)));
});

test("a malformed trace gets one repair round naming its problems, then 502 reader-failed", async () => {
  const bad = reply({ chars: [{ char: "ab", line: -1, box: { x: 0, y: 0, w: 0, h: 1 }, paths: [[[0, 0]]] }] });
  const fixed = await setup([bad, reply({ chars: [char("a", 0.1)] })]);
  expect((await fixed.post("/api/hand/trace", { image: PNG })).status).toBe(200);
  const repair = (fixed.model.requests[1]!.messages[2]!.parts[0] as { text: string }).text;
  expect(repair).toContain("exactly one character");
  expect(repair).toContain("line must be a whole number");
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

test("trace takes PNG, JPEG and WebP and says so; refuses before any call: no reader 503, bad image 400, too large 413; the cap 402", async () => {
  expect((await (await setup([], { ready: false })).post("/api/hand/trace", { image: PNG })).body.error).toBe("no-reader");
  const s = await setup([]);
  const gif = await s.post("/api/hand/trace", { image: { mediaType: "image/gif", data: "R0lGODlh" } });
  expect(gif).toEqual({ status: 400, body: { error: "bad-request", message: "the picture must be PNG, JPEG or WebP (image/png, image/jpeg, image/webp)" } });
  expect((await s.post("/api/hand/trace", { image: { mediaType: "image/png", data: "not base64!" } })).status).toBe(400);
  // Bytes that are not a picture, or a PNG sent as a JPEG, have no size to measure by.
  const notPicture = await s.post("/api/hand/trace", { image: { mediaType: "image/png", data: "iVBORw0KGgo=" } });
  expect(notPicture.status).toBe(400);
  expect(String(notPicture.body.message)).toContain("PNG, JPEG or WebP");
  expect((await s.post("/api/hand/trace", { image: { mediaType: "image/jpeg", data: PNG.data } })).status).toBe(400);
  expect((await s.post("/api/hand/trace", { image: { mediaType: "image/png", data: "A".repeat(6 * 1024 * 1024 + 4) } })).status).toBe(413);
  expect((await s.post("/api/hand/trace", { image: PNG, expect: "x".repeat(401) })).status).toBe(400);
  expect(s.model.requests.length).toBe(0);
  const capped = await setup([new ModelError({ kind: "refused-by-limits", message: "cap" })]);
  expect((await capped.post("/api/hand/trace", { image: PNG })).body.error).toBe("limit");
});

test("checkTrace caps counts and keeps points and boxes inside the image", () => {
  const many = { chars: Array.from({ length: TRACE_LIMITS.chars + 1 }, () => char("a", 0.1)) };
  expect(checkTrace(many, null).ok).toBe(false);
  const longPath = { chars: [{ ...char("a", 0.1), paths: [Array.from({ length: TRACE_LIMITS.pointsPerPath + 1 }, (_, i) => [0.1, i / 1000])] }] };
  expect(checkTrace(longPath, null).ok).toBe(false);
  const outside = { chars: [{ ...char("a", 0.1), paths: [[[0.1, 0.1], [1.5, 0.1]]] }] };
  expect(checkTrace(outside, null).ok).toBe(false);
  const edge = checkTrace({ chars: [{ ...char("a", 0.915), paths: [[[-0.01, 0.1], [1.01, 0.1]]] }] }, null);
  expect(edge.ok && edge.value[0]!.paths[0]).toEqual([[0, 0.1], [1, 0.1]]);
  expect(edge.ok && edge.value[0]!.box.x + edge.value[0]!.box.w).toBeLessThanOrEqual(1);
});

test("PUT /api/hand runs handstil's validator on the hand and the progress; a refusal is 422 with its message", async () => {
  const s = await setup([], { stored: false });
  const bad = await s.put({ hand: { ...HAND, version: 99 } });
  expect(bad.status).toBe(422);
  expect(bad.body.error).toBe("bad-hand");
  expect(String(bad.body.message)).toStartWith("handstil: version:");
  const badProgress = await s.put({ hand: HAND, progress: { format: "handstil.trainer", version: 2, queue: [] } });
  expect(badProgress.status).toBe(422);
  expect(String(badProgress.body.message)).toStartWith("handstil: ");
  expect(s.handFile.writes).toBe(0);
  const big = await s.put({ hand: { ...HAND, name: "x".repeat(4 * 1024 * 1024) } });
  expect(big).toEqual({ status: 413, body: { error: "too-large", message: "the hand is larger than 4 MiB" } });
  expect((await s.put({ hand: HAND })).status).toBe(200);
});

test("PUT /api/hand takes the page's own body, progress apart from the hand, and GET answers it in the same split form", async () => {
  const { createTrainer, saveTrainer } = await import("handstil/trainer");
  const { handPutBody, parseStoredHand } = await import("lara-sida");
  const s = await setup([], { stored: false });
  const whole = saveTrainer(createTrainer({ queue: ["a", "b"] }));
  const body = JSON.parse(handPutBody(validateHand(HAND), whole)) as { hand: unknown; progress: Record<string, unknown> };
  expect(body.progress).not.toHaveProperty("hand");
  const saved = await s.put(body);
  expect(saved).toEqual({ status: 200, body: { ok: true } });
  const got = (await (await s.api.get("/api/hand"))!.json()) as { hand: unknown; progress: Record<string, unknown> };
  expect(got.progress).toEqual(body.progress);
  // The page joins it again with the hand beside it.
  const read = parseStoredHand(got);
  expect(read.progress === null ? null : (JSON.parse(read.progress) as Record<string, unknown>).queue).toEqual(["a", "b"]);
});

const ADVICE = {
  explain: "Shorter tail on y; a varies less in size.",
  adjustments: [
    { glyph: "y", setting: "tail", change: 0.8, why: "The tail is shorter." },
    { glyph: "a", setting: "variation.size", change: -0.3, why: "a changes size less." },
    { glyph: null, setting: "jitter.slant", change: 0.5, why: "Letters lean a little more apart." },
    { glyph: null, setting: "natural.drift", change: -0.2, why: "Less drift along a line." },
  ],
};

test("advise describes the hand with handstil's describeHand, offers every setting handstil accepts, and returns each adjustment's why", async () => {
  const s = await setup([reply(ADVICE)]);
  const before = s.handFile.text;
  const r = await s.post("/api/hand/advise", { say: "the tail of y is too long and my a varies too much" });
  expect(r.status).toBe(200);
  expect(r.body).toEqual({
    explain: "Shorter tail on y; a varies less in size.",
    adjustments: [
      { glyph: "y", setting: "tail", change: 0.8, why: "The tail is shorter." },
      { glyph: "a", setting: "variation.size", change: -0.3, why: "a changes size less." },
      { setting: "jitter.slant", change: 0.5, why: "Letters lean a little more apart." },
      { setting: "natural.drift", change: -0.2, why: "Less drift along a line." },
    ],
  });
  expect(s.handFile.text).toBe(before);
  const sent = s.model.requests[0]!;
  expect(sent.tag).toBe("lara-hand-advise");
  const task = (sent.messages[0]!.parts[0] as { text: string }).text;
  expect(task).toContain(describeForAgent(validateHand(HAND), PROGRESS));
  expect(task).toContain('"key":"a","variants":1');
  expect(task).toContain('"samples":3');
  for (const s2 of ADJUSTABLE_SETTINGS) expect(task).toContain(JSON.stringify(s2));
  const names = (ADVISE_SCHEMA.properties.adjustments.items.properties.setting.enum as readonly string[]).slice().sort();
  expect(names).toEqual(ADJUSTABLE_SETTINGS.map((x) => x.name).sort());
  for (const name of ["jitter.size", "jitter.slant", "jitter.baseline", "natural.speed", "natural.drift", "natural.shape", "natural.context", "variation.all", "variation.size"]) expect(names).toContain(name);
  expect(task).toContain("the tail of y is too long");
});

test("advise checks the reply by a dry run of handstil's applyAdjustments: one repair round, then 502", async () => {
  const bad = reply({
    explain: "x",
    adjustments: [
      { glyph: "☃", setting: "tail", change: 0.8, why: "w" },
      { glyph: null, setting: "slant", change: 50, why: "w" },
      { glyph: "a", setting: "tail", change: 0.8, why: "w" },
      { glyph: null, setting: "spread", change: 1.1, why: "w" },
    ],
  });
  const s = await setup([bad, bad]);
  expect((await s.post("/api/hand/advise", { say: "less" })).status).toBe(502);
  const repair = (s.model.requests[1]!.messages[2]!.parts[0] as { text: string }).text;
  expect(repair).toContain('adjustments[0]: glyph: the hand has no glyph for "☃"');
  expect(repair).toContain("adjustments[1]");
  expect(repair).toContain("at most 10");
  expect(repair).toContain("adjustments[2]");
  expect(repair).toContain("no ink below the baseline");
  expect(repair).toContain('adjustments[3]: setting: no hand setting named "spread"');
});

test("advise describes the page's unsaved hand when it sends one; 404 no-hand only when neither exists", async () => {
  const mine = { ...HAND, name: "my unsaved hand" };
  const s = await setup([reply(ADVICE)]);
  expect((await s.post("/api/hand/advise", { say: "less", hand: mine })).status).toBe(200);
  expect((s.model.requests[0]!.messages[0]!.parts[0] as { text: string }).text).toContain('"name":"my unsaved hand"');
  const none = await setup([reply(ADVICE)], { stored: false });
  expect((await none.post("/api/hand/advise", { say: "less", hand: mine })).status).toBe(200);
  const neither = await (await setup([], { stored: false })).post("/api/hand/advise", { say: "less" });
  expect(neither).toEqual({ status: 404, body: { error: "no-hand", message: "no hand was sent and none is stored; send one or save one first" } });
  const badHand = await s.post("/api/hand/advise", { say: "less", hand: { ...HAND, version: 99 } });
  expect(badHand.status).toBe(422);
  expect(String(badHand.body.message)).toStartWith("handstil: version:");
  for (const say of ["", "x".repeat(2001), 5]) expect((await s.post("/api/hand/advise", { say })).status).toBe(400);
  const broken = await (await setup([], { storedText: JSON.stringify({ format: "handstil.hand", version: 99 }) })).post("/api/hand/advise", { say: "less" });
  expect(broken.status).toBe(500);
});

test("the description of a large hand stays under its cap and counts what it leaves out", () => {
  const a = (HAND.glyphs as Record<string, unknown>).a;
  const glyphs: Record<string, unknown> = {};
  for (let i = 0; i < 2000; i++) glyphs["g" + i] = a;
  const text = describeForAgent(validateHand({ ...HAND, glyphs }), null);
  expect(text.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
  expect((JSON.parse(text) as { glyphsNotListed: number }).glyphsNotListed).toBeGreaterThan(0);
});
