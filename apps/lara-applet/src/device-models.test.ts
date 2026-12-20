/**
 * Device models end to end, over the fake host with connections (BRIDGE.md): the page's own modules
 * (lara-sida device-*.ts) with a fake OpenAI-compatible endpoint behind the host. No network.
 */
import { describe, expect, test } from "bun:test";
import { DEVICE_LEAN_NOTE, foldCanvas, type Json, READ_WORDS } from "lara-delat";
import { LogBoard, MemoryBoardCache } from "../../lara-sida/src/log-board.ts";
import { convertOnDevice } from "../../lara-sida/src/device-convert.ts";
import { type DeviceHost, deviceModel, deviceState, usedToday } from "../../lara-sida/src/device-models.ts";
import { CAP_USED_LINE, deviceFailure, KV_CAP_TOKENS, KV_CONNECTION, KV_USAGE, localDay, READ_PROVIDERS } from "../../lara-sida/src/device-settings.ts";
import { askOnDevice, DEVICE_TUTOR_KEY, explainOnDevice, keptTurnsAt } from "../../lara-sida/src/device-tutor.ts";
import { createFakeHost, type FakeConnectionsOptions, type OutsideSeen } from "./fake-host.ts";

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const tutorBlock = (kind: string, text: string) => ({ kind, text, latex: null, display: null, conceptId: null, source: null, chapter: null, section: null, level: null, question: null, answer: null, note: null });
const doc = { lara: "explainer", v: 1, title: "What a slope is", concepts: [], gist: "A slope says how fast a line climbs.", steps: [{ idea: "Walk right one step; the line climbs by its slope." }] };

/** A fake OpenRouter: answers by the schema the request names, whole or as server-sent events. */
function endpoint(o: { reading?: unknown; usage?: number } = {}) {
  const seen: { req: OutsideSeen; body: Record<string, unknown> }[] = [];
  const handler = (req: OutsideSeen): Response => {
    const body = JSON.parse(new TextDecoder().decode(req.body)) as { stream?: boolean; response_format?: { json_schema?: { name?: string } } };
    seen.push({ req, body: body as Record<string, unknown> });
    const name = body.response_format?.json_schema?.name;
    const content = JSON.stringify(name === "region" ? (o.reading ?? { ...empty, kind: "text", text: "hej" }) : name === "lara_explainer" ? doc : { blocks: [tutorBlock("text", "A slope is rise over run. Your course is on the Mac, so I cannot point you to its section.")] });
    const usage = { prompt_tokens: 100, completion_tokens: o.usage ?? 50, total_tokens: 100 + (o.usage ?? 50) };
    if (body.stream !== true) return Response.json({ model: "qwen/qwen3.8-27b-0412", choices: [{ message: { role: "assistant", content } }], usage });
    const chunks = [...content.match(/[\s\S]{1,9}/g)!].map((c, i) => ({ ...(i === 0 ? { model: "qwen/qwen3.8-27b-0412" } : {}), choices: [{ delta: { content: c } }] }));
    const sse = ": OPENROUTER PROCESSING\r\n\r\n" + [...chunks, { choices: [], usage }].map((c) => "data: " + JSON.stringify(c) + "\r\n\r\n").join("") + "data: [DONE]\r\n\r\n";
    return new Response(sse, { headers: { "content-type": "text/event-stream" } });
  };
  return { seen, handler };
}

async function setup(o: { connections?: Partial<FakeConnectionsOptions>; chosen?: string | null; reading?: unknown; cap?: number } = {}) {
  const events = new EventTarget();
  const ep = endpoint(o.reading !== undefined ? { reading: o.reading } : {});
  const host = createFakeHost({
    server: () => new Response("{}"),
    events,
    connections: { list: [{ name: "openrouter", base: "https://openrouter.ai/api/v1", key: "sk-or-not-a-real-key" }], outside: ep.handler, ...o.connections },
  });
  if (o.chosen !== null) await host.kv.set(KV_CONNECTION, o.chosen ?? "openrouter");
  if (o.cap !== undefined) await host.kv.set(KV_CAP_TOKENS, o.cap);
  const board = new LogBoard({ host, cache: new MemoryBoardCache() });
  await board.open();
  return { host, events, board, ep, dh: host as unknown as DeviceHost };
}

async function readyModel(s: Awaited<ReturnType<typeof setup>>, purpose: "read" | "tutor") {
  const st = await deviceState(s.dh);
  if (st.kind !== "ready") throw new Error("not ready: " + st.kind);
  return deviceModel(purpose, { host: s.dh, events: s.events, connection: st.connection, settings: st.settings });
}

describe("which connection", () => {
  test("none, an older Zephium, one not chosen, one chosen, one chosen and since removed", async () => {
    const old = createFakeHost({ server: () => new Response("{}") });
    expect((await deviceState(old as unknown as DeviceHost)).kind).toBe("no-connections");
    expect((await deviceState((await setup({ connections: { list: [] } })).dh)).kind).toBe("no-connections");
    expect((await deviceState((await setup({ chosen: null })).dh)).kind).toBe("not-chosen");
    expect(await deviceState((await setup()).dh)).toMatchObject({ kind: "ready", connection: "openrouter", settings: { readModel: "qwen/qwen3.8-27b", capTokens: 200000 } });
    expect((await deviceState((await setup({ chosen: "gone" })).dh)).kind).toBe("not-chosen");
  });
});

describe("converting a section on the device", () => {
  test("the host log holds the same canvas.region.state entries the Mac writes, by the reader with the model named", async () => {
    const s = await setup();
    await s.board.append("canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 100, h: 50 }, strokeIds: [] } } as unknown as Json);
    const out = await convertOnDevice({ model: await readyModel(s, "read"), append: (k, p) => s.board.append(k, p), putBlob: (b) => s.host.blobs.put(b) }, { page: "p1", region: "r1", want: "auto", png: PNG, width: 10, height: 5 });
    expect(out).toEqual({ ok: true, result: { kind: "text", text: "hej" }, model: "qwen/qwen3.8-27b-0412" });
    const states = s.board.entries().filter((e) => e.entry.kind === "canvas.region.state").map((e) => e.entry.payload as Record<string, unknown>);
    expect(states.map((p) => p.state)).toEqual(["converting", "converted"]);
    expect(states[0]).toMatchObject({ want: "auto", image: { width: 10, height: 5 } });
    expect(states[1]).toMatchObject({ result: { kind: "text", text: "hej" }, by: "reader", model: "qwen/qwen3.8-27b-0412" });
    const region = foldCanvas(s.board.entries(), "p1").regions[0]!;
    expect(region).toMatchObject({ state: "converted", by: "reader", model: "qwen/qwen3.8-27b-0412", result: { kind: "text", text: "hej" } });
    // The picture is kept for the Mac, by its hash.
    expect(await s.host.blobs.get((states[0]!.image as { blob: string }).blob)).toEqual(PNG);
    // One request, to the connection's chat endpoint: the picture, the Mac's providers in order with no fallbacks, no key from the page.
    const sent = s.ep.seen[0]!;
    expect(sent.req.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(sent.body.provider).toEqual({ order: [...READ_PROVIDERS], only: [...READ_PROVIDERS], allow_fallbacks: false });
    expect(sent.body.model).toBe("qwen/qwen3.8-27b");
    expect(JSON.stringify(sent.body)).toContain("data:image/png;base64,");
    expect(sent.req.headers.authorization).toBe("Bearer sk-or-not-a-real-key");
    // The answer's tokens are counted for today.
    expect(await usedToday(s.dh)).toBe(150);
  });

  test("a Lean reading is kept not-run with the note that the Mac checks it", async () => {
    const s = await setup({ reading: { ...empty, kind: "lean", latex: "1+1=2", lean: "theorem t : 1 + 1 = 2" } });
    await s.board.append("canvas.region.set", { v: 1, page: "p1", region: { id: "r2", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } } as unknown as Json);
    const out = await convertOnDevice({ model: await readyModel(s, "read"), append: (k, p) => s.board.append(k, p), putBlob: (b) => s.host.blobs.put(b) }, { page: "p1", region: "r2", want: "lean", png: PNG, width: 1, height: 1 });
    expect(out.ok && out.result.lean).toEqual({ statement: "theorem t : 1 + 1 = 2", checked: "not-run" });
    expect(out.ok && out.result.note).toBe(DEVICE_LEAN_NOTE);
  });

  test("at Lära's own daily cap nothing is sent, and the section fails with the cap words", async () => {
    const s = await setup({ cap: 1000 });
    await s.host.kv.set(KV_USAGE, { day: localDay(Date.now()), tokens: 1000 });
    await s.board.append("canvas.region.set", { v: 1, page: "p1", region: { id: "r3", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } } as unknown as Json);
    const out = await convertOnDevice({ model: await readyModel(s, "read"), append: (k, p) => s.board.append(k, p), putBlob: (b) => s.host.blobs.put(b) }, { page: "p1", region: "r3", want: "text", png: PNG, width: 1, height: 1 });
    expect(out).toEqual({ ok: false, error: READ_WORDS.cap });
    expect(s.ep.seen.length).toBe(0);
    expect(foldCanvas(s.board.entries(), "p1").regions[0]).toMatchObject({ state: "failed", error: READ_WORDS.cap });
    expect(CAP_USED_LINE).toContain("used up");
  });

  test("over Zephium's own daily cap: the section fails with Zephium's one sentence, as it is", async () => {
    const s = await setup({ connections: { list: [{ name: "openrouter", base: "https://openrouter.ai/api/v1", key: "k", tokenCap: 100 }] } });
    await s.board.append("canvas.region.set", { v: 1, page: "p1", region: { id: "r4", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } } as unknown as Json);
    const deps = async () => ({ model: await readyModel(s, "read"), append: (k: string, p: Json) => s.board.append(k, p), putBlob: (b: Uint8Array) => s.host.blobs.put(b) });
    expect((await convertOnDevice(await deps(), { page: "p1", region: "r4", want: "text", png: PNG, width: 1, height: 1 })).ok).toBe(true);
    // 150 tokens counted by Zephium: at or over its cap of 100, the next request is refused unsent.
    expect(await s.host.connections!.usage!("openrouter")).toMatchObject({ tokensToday: 150, requestsToday: 1, tokenCap: 100 });
    const SENTENCE = "This connection has used its tokens for today; the cap resets at midnight, this device's time.";
    const out = await convertOnDevice(await deps(), { page: "p1", region: "r4", want: "text", png: PNG, width: 1, height: 1 });
    expect(out).toEqual({ ok: false, error: SENTENCE });
    expect(s.ep.seen.length).toBe(1);
    expect(foldCanvas(s.board.entries(), "p1").regions[0]).toMatchObject({ state: "failed", error: SENTENCE });
  });
});

describe("the tutor and explainers on the device", () => {
  test("a streamed answer, cut at awkward places, is put together, checked and kept on this device; the tutor is told what it cannot see", async () => {
    const s = await setup();
    const deltas: string[] = [];
    const reply = await askOnDevice({ model: await readyModel(s, "tutor"), kv: s.dh.kv }, { question: "What is a slope?", place: { kind: "concept", id: "c/slope", title: "Slope" }, onDelta: (t) => deltas.push(t) });
    expect(reply.blocks).toEqual([{ kind: "text", text: "A slope is rise over run. Your course is on the Mac, so I cannot point you to its section." }]);
    expect(deltas.length).toBeGreaterThan(3);
    const sent = s.ep.seen[0]!;
    expect(sent.body.stream).toBe(true);
    expect(sent.body.stream_options).toEqual({ include_usage: true });
    // The tutor goes only to the allowed providers, in the reader's order (uttag's allowed-providers.ts).
    expect(sent.body.provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
    const user = JSON.stringify(sent.body.messages);
    expect(user).toContain("Not available to you this time");
    expect(user).toContain("the concept \\\"Slope\\\" (id c/slope)");
    expect((await s.host.kv.get(DEVICE_TUTOR_KEY)) !== null).toBe(true);
    expect((await keptTurnsAt(s.dh.kv, { kind: "concept", id: "c/slope" })).map((t) => t.question)).toEqual(["What is a slope?"]);
    expect(await keptTurnsAt(s.dh.kv, null)).toEqual([]);
    expect(await usedToday(s.dh)).toBe(150);
  });

  test("leaving cancels the stream: the host's stream is cancelled and the question is not kept", async () => {
    const s = await setup({ connections: { split: (t) => t.match(/[\s\S]{1,4}/g) ?? [] } });
    const controller = new AbortController();
    const asked = askOnDevice({ model: await readyModel(s, "tutor"), kv: s.dh.kv }, { question: "Slow?", place: null, signal: controller.signal, onDelta: () => controller.abort() });
    const e = await asked.catch((x: unknown) => x);
    expect((e as { kind?: string }).kind).toBe("aborted");
    await new Promise((r) => setTimeout(r, 20));
    expect(s.host.openStreams()).toBe(0);
    expect(await s.host.kv.get(DEVICE_TUTOR_KEY)).toBeNull();
  });

  test("Zephium counts a streamed answer's tokens (stream_options.include_usage), and over its request cap the tutor says its sentence", async () => {
    const s = await setup({ connections: { list: [{ name: "openrouter", base: "https://openrouter.ai/api/v1", key: "k", requestCap: 1 }] } });
    await askOnDevice({ model: await readyModel(s, "tutor"), kv: s.dh.kv }, { question: "What is a slope?", place: null });
    expect(await s.host.connections!.usage!("openrouter")).toMatchObject({ tokensToday: 150, requestsToday: 1, requestCap: 1 });
    const e = await askOnDevice({ model: await readyModel(s, "tutor"), kv: s.dh.kv }, { question: "And a curve?", place: null }).catch((x: unknown) => x);
    expect((e as { kind?: string }).kind).toBe("refused-by-limits");
    expect(deviceFailure(e)).toBe("This connection has made its requests for today; the cap resets at midnight, this device's time.");
    expect(s.ep.seen.length).toBe(1);
  });

  test("an explainer is made with the Mac's maker and checked by paj", async () => {
    const s = await setup();
    const out = await explainOnDevice(await readyModel(s, "tutor"), { place: null, question: "What is a slope?" });
    expect(out.ok && out.doc.title).toBe("What a slope is");
    expect(JSON.stringify(s.ep.seen[0]!.body.messages)).toContain("Not available to you this time");
  });
});
