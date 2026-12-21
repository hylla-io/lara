import { expect, test } from "bun:test";
import { ACCEPT_FORMAT, HEADER_FORMAT, type Json, KIND_LOG_FORMAT, LARA_FORMAT, OLDER_WORDS, OlderLaraError } from "lara-delat";
import { createFakeHost } from "../../lara-applet/src/fake-host.ts";
import { buildAppletParts } from "./applet-boot.ts";
import { httpTransport } from "./canvas-transport.ts";
import { LogBoard, MemoryBoardCache } from "./log-board.ts";
import { createNewerNotes } from "./newer-notes.ts";
import { createTransport, type HostRequester } from "./transport.ts";
import { line } from "./test-strokes.ts";
import { strokeToJson } from "linje";

test("a newer form is said once and stays; this Lära's own form, an older one or none says nothing", () => {
  const said: string[] = [];
  const notes = createNewerNotes((w) => said.push(w));
  for (const f of [null, 1, LARA_FORMAT, Number.NaN]) notes.note(f);
  expect([notes.met, said.length]).toEqual([false, 0]);
  notes.note(LARA_FORMAT + 1);
  notes.note(LARA_FORMAT + 2);
  notes.note(1);
  expect([notes.met, said]).toEqual([true, [OLDER_WORDS]]);
});

test("in a browser: a write says the form it knows; once the Mac names a newer one no write is sent, and reads go on", async () => {
  const fetched: { path: string; init?: RequestInit }[] = [];
  const notes = createNewerNotes(() => undefined);
  let form = String(LARA_FORMAT);
  const t = createTransport({
    host: () => null, form: { accept: ACCEPT_FORMAT, notes }, setTimeout: () => 0, clearTimeout: () => undefined,
    fetch: async (path, init) => (fetched.push(init === undefined ? { path } : { path, init }), new Response("{}", { status: 200, headers: { [HEADER_FORMAT]: form } })),
  });
  await t.send("/api/pages");
  await t.send("/api/ops", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await t.send("/map.json", { method: "POST" });
  expect(fetched).toEqual([{ path: "/api/pages" }, { path: "/api/ops", init: { method: "POST", headers: { Accept: ACCEPT_FORMAT, "Content-Type": "application/json" }, body: "{}" } }, { path: "/map.json", init: { method: "POST" } }]);
  form = String(LARA_FORMAT + 1);
  await t.send("/api/pages");
  expect(notes.met).toBe(true);
  const n = fetched.length;
  const refused = await t.send("/api/ops", { method: "POST", body: "{}" });
  expect([refused.status, await refused.json()]).toEqual([409, { error: "older", message: OLDER_WORDS }]);
  expect(fetched).toHaveLength(n);
  expect((await t.send("/api/pages")).status).toBe(200);
  // The changes of the page wait on this device: they are not refusals, and none is dropped.
  const ink = httpTransport((path, init) => t.send(path, init as never));
  expect(await ink.postOps("p", '{"page":"p","ops":[]}')).toEqual({ kind: "unreachable" });
  expect(await ink.canvasCall({ op: "canvas", method: "PUT", path: "/api/canvas/region", key: "region:r" })).toEqual({ kind: "unreachable" });
});

test("inside ro every call to the Mac says it, the copy of a change too, and no other header is added", async () => {
  const calls: Parameters<HostRequester["request"]>[0][] = [];
  const h: HostRequester = { request: async (c) => (calls.push(c), { status: 200, body: "{}" }) };
  const t = createTransport({ host: () => h, form: { accept: ACCEPT_FORMAT, notes: createNewerNotes(() => undefined) }, fetch: () => Promise.reject(new Error("no fetch")), setTimeout: () => 0, clearTimeout: () => undefined });
  await t.send("/api/config");
  await t.send("/api/convert", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json;v=1" }, body: "{}" });
  expect(calls.map((c) => c.headers)).toEqual([{ accept: ACCEPT_FORMAT }, { "content-type": "application/json", accept: "application/json;v=1" }]);
  // The host takes at most 256 printable ASCII characters in a header.
  expect(ACCEPT_FORMAT).toMatch(/^[\x20-\x7e]{1,256}$/);
});

test("inside ro: a log marked with a newer form is shown and never written, from the cache too; its mark arrives by a pull", async () => {
  const host = createFakeHost({ server: () => new Response("{}", { status: 200 }) });
  const cache = new MemoryBoardCache();
  const parts = buildAppletParts(host as never, cache);
  const { board } = parts;
  await board.open();
  await board.append("page.create", { v: 1, page: "p", title: "Kept" });
  expect(board.format).toBe(1);
  await host.log.append({ kind: KIND_LOG_FORMAT, payload: { v: 1, format: LARA_FORMAT + 1 } });
  await board.refresh();
  expect(board.format).toBe(LARA_FORMAT + 1);
  const stroke = strokeToJson(line({ id: "s", from: [0, 0], to: [9, 9] })) as unknown as Json;
  await expect(board.append("stroke.add", { v: 1, page: "p", stroke })).rejects.toBeInstanceOf(OlderLaraError);
  const renamed = await parts.api.answer("POST", "/api/pages/p/rename", '{"title":"New"}');
  expect([renamed!.status, await renamed!.json()]).toEqual([409, { error: "older", message: OLDER_WORDS }]);
  expect(((await (await parts.api.answer("GET", "/api/pages", undefined))!.json()) as { pages: { title: string }[] }).pages.map((x) => x.title)).toEqual(["Kept"]);
  const again = new LogBoard({ host: host as never, cache });
  const told: number[] = [];
  again.onChange(() => told.push(again.format));
  expect((await again.open()).fromCache).toBe(true);
  expect(again.format).toBe(LARA_FORMAT + 1);
  // Told at this open too, with nothing new in the log: the page says it each time it opens.
  expect(told).toEqual([LARA_FORMAT + 1]);
  expect((await host.log.since(0, 500)).entries).toHaveLength(2);
});
