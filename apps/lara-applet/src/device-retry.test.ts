/**
 * The device path tries a busy reading service again, as the Mac does: over the fake host's
 * connections, a 429 with Retry-After, then an answer. No network, no real waiting.
 */
import { expect, test } from "bun:test";
import { BUSY_PROGRESS, busyWords, foldCanvas, type Json } from "lara-delat";
import { convertOnDevice } from "../../lara-sida/src/device-convert.ts";
import { type DeviceHost, deviceModel, deviceState } from "../../lara-sida/src/device-models.ts";
import { KV_CONNECTION } from "../../lara-sida/src/device-settings.ts";
import { LogBoard, MemoryBoardCache } from "../../lara-sida/src/log-board.ts";
import { createFakeHost } from "./fake-host.ts";

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const busy = (): Response => Response.json({ error: { message: "rate-limited upstream", code: 429, metadata: { provider_name: "Wafer" } } }, { status: 429, headers: { "retry-after": "1" } });
const good = (): Response => Response.json({ model: "qwen/qwen3.8-27b-0412", choices: [{ message: { role: "assistant", content: JSON.stringify({ ...empty, kind: "text", text: "hej" }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

async function setup(answers: (() => Response)[]) {
  const events = new EventTarget();
  let calls = 0;
  const host = createFakeHost({
    server: () => new Response("{}"),
    events,
    connections: { list: [{ name: "openrouter", base: "https://openrouter.ai/api/v1", key: "sk-or-not-a-real-key" }], outside: () => (calls++, (answers.shift() ?? busy)()) },
  });
  await host.kv.set(KV_CONNECTION, "openrouter");
  const board = new LogBoard({ host, cache: new MemoryBoardCache() });
  await board.open();
  await board.append("canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 100, h: 50 }, strokeIds: [] } } as unknown as Json);
  const st = await deviceState(host as unknown as DeviceHost);
  if (st.kind !== "ready") throw new Error("not ready");
  const waits: number[] = [];
  let t = 0;
  const model = deviceModel("read", { host: host as unknown as DeviceHost, events, connection: st.connection, settings: st.settings, now: () => t, sleep: async (ms) => void (waits.push(ms), (t += ms)) });
  const run = () => convertOnDevice({ model, append: (k, p) => board.append(k, p), putBlob: (b) => host.blobs.put(b) }, { page: "p1", region: "r1", want: "text", png: PNG, width: 10, height: 5 });
  return { board, waits, run, calls: () => calls };
}

test("a 429 on the device is tried again after its Retry-After; the section says it is busy meanwhile", async () => {
  const s = await setup([busy, good]);
  const out = await s.run();
  expect(out).toMatchObject({ ok: true, result: { kind: "text", text: "hej" } });
  expect(s.calls()).toBe(2);
  expect(s.waits).toEqual([1000]);
  const states = s.board.entries().filter((e) => e.entry.kind === "canvas.region.state").map((e) => e.entry.payload as Record<string, unknown>);
  expect(states.map((p) => [p.state, p.progress ?? null])).toEqual([["converting", null], ["converting", BUSY_PROGRESS], ["converted", null]]);
  expect(foldCanvas(s.board.entries(), "p1").regions[0]).not.toHaveProperty("progress");
});

test("still busy after four tries: failed with the busy words, naming the provider", async () => {
  const s = await setup([]);
  const out = await s.run();
  expect(out).toEqual({ ok: false, error: busyWords("provider: Wafer is rate-limited") });
  expect(s.calls()).toBe(4);
});
