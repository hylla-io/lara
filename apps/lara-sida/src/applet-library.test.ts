// The Library inside ro: previews, pins and a page's copy answered from the host log and blobs, with the Mac off.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { strokeToJson } from "linje";
import { createLocalApi } from "./applet-api.ts";
import { isLibraryRoute, pngSize } from "./applet-library.ts";
import { type BoardHost, type HostEntry, LogBoard, MemoryBoardCache } from "./log-board.ts";

/** A tiny PNG header and body, enough for the size check. */
function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(45);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(out.buffer).setUint32(16, width);
  new DataView(out.buffer).setUint32(20, height);
  return out;
}
const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

function setup() {
  const log: HostEntry[] = [
    { order: 1, id: "c1", device: "mac", seq: 1, time: 1, kind: "page.create", payload: { v: 1, page: "p1", title: "Algebra" } },
    { order: 2, id: "s1", device: "mac", seq: 2, time: 2, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: strokeToJson({ meta: { id: "a", tool: "pen", color: "currentColor", baseWidth: 2.6, seed: 3, device: "pencil" }, samples: Array.from({ length: 10 }, (_, i) => ({ x: i, y: 10, t: i * 8, pressure: 0.5 })) }) as never } },
  ];
  let mine = 0;
  const host: BoardHost = {
    log: {
      append: async (e) => {
        mine += 1;
        const got = { order: log.length + 1, id: e.id, device: "this-device", seq: mine, time: 100 + mine, kind: e.kind, payload: e.payload };
        log.push(got);
        return got;
      },
      since: async (order = 0, limit = 500) => {
        const out = log.filter((e) => e.order > order).slice(0, limit);
        return { entries: out, last: out.at(-1)?.order ?? order, more: false };
      },
    },
    kv: { get: async () => null, set: async () => undefined },
  };
  const blobs = new Map<string, Uint8Array>();
  let n = 0;
  const board = new LogBoard({ host, cache: new MemoryBoardCache(), newId: () => "id-" + ++n });
  const api = createLocalApi({
    board,
    blobs: { put: async (d) => { const hash = createHash("sha256").update(d).digest("hex"); blobs.set(hash, d); return { hash, size: d.length }; }, get: async (h) => blobs.get(h) ?? null },
    newId: () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0"),
  });
  const call = async (method: string, path: string, body?: string) => {
    const r = (await api.answer(method, path, body))!;
    return { status: r.status, response: r };
  };
  return { log, blobs, call };
}

test("the library's routes are the device's own", () => {
  expect(isLibraryRoute("GET", "/api/library")).toBe(true);
  expect(isLibraryRoute("PUT", "/api/library/thumb")).toBe(true);
  expect(isLibraryRoute("GET", "/api/library/thumb/" + "a".repeat(64))).toBe(true);
  expect(isLibraryRoute("POST", "/api/library/pin")).toBe(true);
  expect(isLibraryRoute("POST", "/api/pages/p1/duplicate")).toBe(true);
  expect(isLibraryRoute("GET", "/api/library/pin")).toBe(false);
  expect(pngSize(png(480, 360))).toEqual({ width: 480, height: 360 });
  expect(pngSize(new Uint8Array(40))).toBeNull();
});

test("a preview goes into the host's blobs and log once, and comes back by its hash", async () => {
  const s = setup();
  const put = await s.call("PUT", "/api/library/thumb", JSON.stringify({ of: "p1", png: b64(png(480, 360)), paper: "auto", strokes: 1 }));
  expect(put.status).toBe(200);
  const thumb = ((await put.response.json()) as { thumb: { blob: string; width: number } }).thumb;
  expect(thumb.width).toBe(480);
  await s.call("PUT", "/api/library/thumb", JSON.stringify({ of: "p1", png: b64(png(480, 360)), paper: "auto", strokes: 1 }));
  expect(s.log.filter((e) => e.kind === "library.thumb").length).toBe(1);
  const got = await s.call("GET", "/api/library/thumb/" + thumb.blob);
  expect(got.status).toBe(200);
  expect(new Uint8Array(await got.response.arrayBuffer())).toEqual(png(480, 360));
  const lib = (await (await s.call("GET", "/api/library")).response.json()) as { thumbs: Record<string, unknown> };
  expect(Object.keys(lib.thumbs)).toEqual(["p1"]);
  expect((await s.call("PUT", "/api/library/thumb", JSON.stringify({ of: "p1", png: b64(new Uint8Array(50)), paper: "auto", strokes: 1 }))).status).toBe(400);
  expect((await s.call("PUT", "/api/library/thumb", JSON.stringify({ of: "p9", png: b64(png(4, 4)), paper: "auto", strokes: 1 }))).status).toBe(404);
  expect((await s.call("GET", "/api/library/thumb/" + "c".repeat(64))).status).toBe(404);
});

test("a pin is one entry; a copy of a page is a new page with its ink", async () => {
  const s = setup();
  const pinned = (await (await s.call("POST", "/api/library/pin", JSON.stringify({ of: "p1", pinned: true }))).response.json()) as { pins: string[] };
  expect(pinned.pins).toEqual(["p1"]);
  const copy = await s.call("POST", "/api/pages/p1/duplicate", "{}");
  expect(copy.status).toBe(200);
  const page = ((await copy.response.json()) as { page: { id: string; title: string; strokes: number } }).page;
  expect(page.title).toBe("Algebra copy");
  expect(page.strokes).toBe(1);
  expect((await s.call("POST", "/api/pages/zz/duplicate", "{}")).status).toBe(404);
});
