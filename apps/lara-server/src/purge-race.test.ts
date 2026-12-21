/**
 * A removal for good is decided in the log's write turn, over the rows as they are then: whatever landed after the
 * question was asked and keeps the note, the project or the ink wins, and nothing is removed.
 */
import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import type { Entry, Json } from "lara-delat";
import { createCanvasStore } from "./canvas.ts";
import { type ChangeLog, openChangeLog } from "./changelog.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { createProjectsRoute } from "./projects.ts";
import { DAY_MS } from "./storage.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const stroke = (id: string): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] })) as Json;

async function setup() {
  const clock = { t: 1_700_000_000_000 };
  const now = () => clock.t;
  const raw = await openChangeLog({ dir: "/data", files: memoryLogFiles(), backup: { now } });
  /** Run once, just before the next write of the server's own takes its turn: after all it read to decide it. */
  let between: (() => Promise<unknown>) | null = null;
  const slow: ChangeLog = {
    ...raw,
    async appendLocal(build) {
      const run = between;
      between = null;
      await run?.();
      return raw.appendLocal(build);
    },
  };
  const log = guardRemovedPages(slow);
  const newId = counterIds();
  let seq = 0;
  const device = (kind: string, payload: Json, time = clock.t): Entry => ({ id: "10000000-0000-4000-8000-" + String(++seq).padStart(12, "0"), device: "dev-1", seq, time, kind, payload });
  return { clock, now, raw, log, newId, device, pages: createPageStore({ log, now, newId }), strokes: createStrokeStore({ log, now, newId }), beforeNextWrite: (run: () => Promise<unknown>) => (between = run) };
}
const kinds = (log: ChangeLog, page: string): string[] => log.rows().filter((r) => r.page === page).map((r) => r.kind);

test("a device's write the delete had not seen, landing while the purge is decided, keeps the note", async () => {
  const s = await setup();
  const p = (await s.pages.create({ title: "Notes" })).id;
  await s.pages.remove(p);
  const late = s.device("stroke.add", { v: 1, page: p, stroke: stroke("late") });
  // Both ways round: asked at the same moment, and landing between the reading and the write.
  const [done] = await Promise.all([s.pages.purge(p), s.raw.append([late])]);
  if (done === "purged") {
    // The purge's turn came first: the late write is then a stub. It must not have been in the log before the purge.
    expect(kinds(s.raw, p).indexOf("page.purge")).toBe(2);
  } else expect(done).toBe("live");
  const q = (await s.pages.create({ title: "More" })).id;
  await s.pages.remove(q);
  s.beforeNextWrite(() => s.raw.append([s.device("stroke.add", { v: 1, page: q, stroke: stroke("late2") })]));
  expect(await s.pages.purge(q)).toBe("live");
  expect(kinds(s.raw, q)).not.toContain("page.purge");
  expect((await s.pages.listAll()).pages.map((x) => x.id)).toContain(q);
  expect((await s.strokes.changes(q, null)).strokes.map((x) => x.id)).toEqual(["late2"]);
});

test("a restore landing while the purge is decided wins; deleted again after it, the note can still go", async () => {
  const s = await setup();
  const p = (await s.pages.create({ title: "Notes" })).id;
  await s.pages.remove(p);
  s.beforeNextWrite(() => s.raw.append([s.device("page.restore", { v: 1, page: p }, s.clock.t + 1000)]));
  expect(await s.pages.purge(p)).toBe("live");
  expect(kinds(s.raw, p)).not.toContain("page.purge");
  s.clock.t += 5000;
  await s.pages.remove(p);
  expect(await s.pages.purge(p)).toBe("purged");
});

test("a project restored while its purge is decided is not deleted for good", async () => {
  const s = await setup();
  const route = createProjectsRoute({ log: s.log, known: async () => [], now: s.now, newId: s.newId });
  const post = async (path: string, body: unknown) => {
    const r = (await route.post(path, JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as { id?: string; error?: string } };
  };
  const made = await post("/api/projects/entry", { v: 1, kind: "parm.project.set", payload: { v: 1, project: "geo", name: "Geometry", order: "V", base: [] } });
  const removed = await post("/api/projects/entry", { v: 1, kind: "parm.project.remove", payload: { v: 1, project: "geo", base: [made.body.id] } });
  expect(removed.status).toBe(200);
  s.beforeNextWrite(() => s.raw.append([s.device("parm.project.set", { v: 1, project: "geo", restore: true, base: [removed.body.id!] }, s.clock.t + 1000)]));
  const asked = await post("/api/projects/geo/purge", {});
  expect([asked.status, asked.body.error]).toEqual([409, "project-live"]);
  expect(s.raw.rows().some((r) => r.kind === "project.purge")).toBe(false);
});

test("Keep this ink, or a longer kept time, landing while the daily sweep is planned is kept to", async () => {
  for (const change of ["pin", "setting"] as const) {
    const s = await setup();
    const canvas = createCanvasStore({ log: s.log, now: s.now, newId: s.newId, guard: { afterStartMs: 0, holdMs: 0 } });
    await canvas.patchSettings({ ink: { original: "1d" } });
    await s.strokes.add("p1", JSON.stringify(stroke("a")));
    await canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ["a"] });
    await canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "a" }, by: "reader" });
    s.clock.t += 5 * DAY_MS;
    s.beforeNextWrite(() =>
      change === "setting"
        ? s.raw.append([s.device("settings.set", { v: 1, patch: { ink: { original: "forever" } } })])
        : canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ["a"], keepInk: true }),
    );
    expect(await canvas.sweepInk()).toBe(0);
    expect(s.raw.rows().some((r) => r.kind === "stroke.purge")).toBe(false);
  }
});
