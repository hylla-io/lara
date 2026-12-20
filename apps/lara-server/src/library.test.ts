import { expect, test } from "bun:test";
import { foldCanvas, foldSections, foldStrokes, outlineStroke, validateEntry } from "lara-delat";
import { bodyLimit, isApiPath } from "./api.ts";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { API_LIBRARY, API_LIBRARY_PIN, API_LIBRARY_THUMB, createLibraryRoute, isDuplicatePath, libraryMethods, MAX_LIBRARY_BODY } from "./library.ts";
import { createPageStore } from "./pages.ts";
import { checkEntry } from "./sync.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, pngBytes, toBase64 } from "./test-fakes.ts";

async function setup() {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const blobs = await openBlobStore({ files: memoryBlobFiles() });
  const newId = counterIds();
  let clock = 1000;
  const pages = createPageStore({ log, now: () => clock, newId });
  await pages.ensureFirst();
  const route = createLibraryRoute({ log, blobs, pages, now: () => ++clock, newId });
  const read = async (r: Response | null) => ({ status: r!.status, body: (await r!.json()) as Record<string, any> });
  return { log, blobs, pages, route, read };
}

test("the library's paths are API paths with their methods and a body cap", () => {
  expect(isApiPath(API_LIBRARY)).toBe(true);
  expect(isApiPath(API_LIBRARY_THUMB + "/" + "a".repeat(64))).toBe(true);
  expect(libraryMethods(API_LIBRARY)).toEqual(["GET"]);
  expect(libraryMethods(API_LIBRARY_THUMB)).toEqual(["PUT"]);
  expect(libraryMethods(API_LIBRARY_PIN)).toEqual(["POST"]);
  expect(bodyLimit(API_LIBRARY_THUMB)).toBe(MAX_LIBRARY_BODY);
  expect(isDuplicatePath("/api/pages/p1/duplicate")).toBe(true);
  expect(isDuplicatePath("/api/pages/p1/rename")).toBe(false);
});

test("a preview is kept once as a blob and one entry, served by its hash, and the same picture again writes nothing", async () => {
  const s = await setup();
  const png = pngBytes(480, 360);
  const put = await s.read(await s.route.put(API_LIBRARY_THUMB, JSON.stringify({ of: "p1", png: toBase64(png), paper: "auto", strokes: 2 })));
  expect(put.status).toBe(200);
  expect(put.body.thumb).toMatchObject({ page: "p1", bytes: png.length, width: 480, height: 360, paper: "auto" });
  const key = put.body.thumb.blob as string;
  const again = await s.route.put(API_LIBRARY_THUMB, JSON.stringify({ of: "p1", png: toBase64(png), paper: "auto", strokes: 2 }));
  expect(again!.status).toBe(200);
  const entries = (await s.log.all()).filter((x) => x.entry.kind === "library.thumb");
  expect(entries.length).toBe(1);
  // It is not a change to the page: the page's row is not moved by it.
  expect(entries[0]!.entry.payload).not.toHaveProperty("page");
  expect(() => checkEntry(validateEntry(entries[0]!.entry))).not.toThrow();
  const got = await s.route.get(API_LIBRARY_THUMB + "/" + key);
  expect(got!.status).toBe(200);
  expect(got!.headers.get("content-type")).toBe("image/png");
  expect([...new Uint8Array(await got!.arrayBuffer())]).toEqual([...png]);
  expect((await s.route.get(API_LIBRARY_THUMB + "/" + "c".repeat(64)))!.status).toBe(404);
  const view = await s.read(await s.route.get(API_LIBRARY));
  expect(Object.keys(view.body.thumbs)).toEqual(["p1"]);
  expect(view.body.pins).toEqual([]);
});

test("a preview that is not a small PNG of a known page is refused with a reason", async () => {
  const s = await setup();
  const cases: [unknown, number, RegExp][] = [
    [{ of: "p1", png: "!!", paper: "auto", strokes: 2 }, 400, /base64/],
    [{ of: "p1", png: toBase64(new Uint8Array([1, 2, 3, 4])), paper: "auto", strokes: 2 }, 400, /PNG/],
    [{ of: "p1", png: toBase64(pngBytes(2000, 10)), paper: "auto", strokes: 2 }, 400, /pixels/],
    [{ of: "p1", png: toBase64(new Uint8Array(70 * 1024)), paper: "auto", strokes: 2 }, 413, /at most/],
    [{ of: "p1", png: toBase64(pngBytes(4, 4)), paper: "pink", strokes: 2 }, 400, /paper/],
    [{ of: "nope", png: toBase64(pngBytes(4, 4)), paper: "auto", strokes: 2 }, 404, /no page/],
    [{ of: "p1", png: toBase64(pngBytes(4, 4)), paper: "auto", strokes: 2, page: "p1" }, 400, /unknown field/],
  ];
  for (const [body, status, why] of cases) {
    const r = await s.read(await s.route.put(API_LIBRARY_THUMB, JSON.stringify(body)));
    expect({ status: r.status, ok: why.test(r.body.message) }).toEqual({ status, ok: true });
  }
  expect((await s.log.all()).some((x) => x.entry.kind.startsWith("library."))).toBe(false);
});

test("a pin and an unpin, latest first, and the reply is the library", async () => {
  const s = await setup();
  const other = await s.pages.create({ title: "Two" });
  await s.route.post(API_LIBRARY_PIN, JSON.stringify({ of: "p1", pinned: true }));
  const two = await s.read(await s.route.post(API_LIBRARY_PIN, JSON.stringify({ of: other.id, pinned: true })));
  expect(two.body.pins).toEqual([other.id, "p1"]);
  const un = await s.read(await s.route.post(API_LIBRARY_PIN, JSON.stringify({ of: "p1", pinned: false })));
  expect(un.body.pins).toEqual([other.id]);
  expect((await s.read(await s.route.post(API_LIBRARY_PIN, JSON.stringify({ of: "p1", pinned: 1 })))).status).toBe(400);
  expect((await s.read(await s.route.post(API_LIBRARY_PIN, JSON.stringify({ of: "zz", pinned: true })))).status).toBe(404);
});

test("duplicate makes a new page with a copy of the ink and sections, titled as a copy", async () => {
  const s = await setup();
  await s.log.appendLocal((turn) => [
    { id: "00000000-0000-4000-8000-000000000901", device: "mac-page", seq: turn.nextSeq("mac-page"), time: 5, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: { v: 1, id: "a", samples: [] } } },
    { id: "00000000-0000-4000-8000-000000000902", device: "mac-page", seq: turn.nextSeq("mac-page"), time: 6, kind: "canvas.region.set", payload: { v: 1, page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: ["a"] } } },
  ]);
  const made = await s.read(await s.route.post("/api/pages/p1/duplicate", ""));
  expect(made.status).toBe(200);
  expect(made.body.page.title).toBe("Page 1 copy");
  const id = made.body.page.id as string;
  expect((await s.pages.list()).map((p) => p.id)).toContain(id);
  const copied = await s.log.entriesOfPage(id);
  expect(foldStrokes(copied, id, outlineStroke).strokes.length).toBe(1);
  expect(foldCanvas(copied, id).regions.map((r) => r.strokeIds.length)).toEqual([1]);
  const named = await s.read(await s.route.post("/api/pages/p1/duplicate", JSON.stringify({ title: "Mine" })));
  expect(named.body.page.title).toBe("Mine");
  expect((await s.read(await s.route.post("/api/pages/zz/duplicate", ""))).status).toBe(404);
  expect((await s.read(await s.route.post("/api/pages/p1/duplicate", JSON.stringify({ title: "a\u0001" })))).status).toBe(400);
});

test("duplicate copies a portal and an older section, and the copy's canvas shows them (the device route uses the same plan)", async () => {
  const s = await setup();
  const at = (n: number, kind: string, payload: unknown) => ({ id: "00000000-0000-4000-8000-0000000009" + String(10 + n), device: "mac-page", seq: 0, time: 10 + n, kind, payload });
  await s.log.appendLocal((turn) =>
    [
      at(1, "stroke.add", { v: 1, page: "p1", stroke: { v: 1, id: "a", samples: [] } }),
      at(2, "canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: ["a"] } }),
      at(3, "canvas.portal.set", { v: 1, page: "p1", portal: { id: "po", from: { x: 1, y: 1, region: "r1" }, to: { page: "p1", x: 5, y: 5, region: "r1" }, by: "person" } }),
      at(4, "section.add", { v: 1, page: "p1", section: "sec", order: "V", kind: "ink", ink: { strokeIds: ["a"] }, show: { as: "typed" } }),
    ].map((x) => ({ ...x, seq: turn.nextSeq("mac-page") })) as never,
  );
  const made = await s.read(await s.route.post("/api/pages/p1/duplicate", ""));
  const id = made.body.page.id as string;
  const copied = await s.log.entriesOfPage(id);
  const canvas = foldCanvas(copied, id);
  const region = canvas.regions[0]!;
  expect(region.id).not.toBe("r1");
  expect(canvas.portals.length).toBe(1);
  expect(canvas.portals[0]).toMatchObject({ from: { region: region.id }, to: { page: id, region: region.id } });
  const sections = foldSections(copied, id).sections;
  expect(sections.map((x) => x.kind)).toEqual(["ink"]);
  expect(sections[0]!.id).not.toBe("sec");
  expect(sections[0]!.ink!.strokeIds.length).toBe(1);
});
