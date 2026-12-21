import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import type { Json, LoggedEntry } from "lara-delat";
import type { LogBoard } from "./log-board.ts";
import { appletSyncWords, firstOpenWords, LogInk } from "./log-ink.ts";
import { pencilAction, parsePencilDetail } from "./pencil.ts";

const status = (o: Partial<{ pendingEntries: number; refusedEntries: number; lastError: string | null; lastSync: number | null }>) => ({ pendingEntries: 0, refusedEntries: 0, lastError: null, lastSync: 1, ...o });

test("the sync words inside Zephium say what waits for the Mac, in plain words", () => {
  expect(appletSyncWords(status({}))).toEqual({ state: "saved", text: "all saved" });
  expect(appletSyncWords(null)).toEqual({ state: "saved", text: "all saved" });
  expect(appletSyncWords(status({ pendingEntries: 3 }))).toEqual({ state: "saving", text: "3 changes wait for the Mac" });
  expect(appletSyncWords(status({ pendingEntries: 1, lastError: "the applet's server cannot be reached; check that Tailscale is on" }))).toEqual({ state: "offline", text: "1 change waits for the Mac" });
  // Changes being written to the host count too.
  expect(appletSyncWords(status({}), 2).text).toBe("2 changes wait for the Mac");
  expect(appletSyncWords(status({ pendingEntries: 4, refusedEntries: 1 }))).toEqual({ state: "offline", text: "the Mac refused 1 change; it stays on this device; 3 changes wait for the Mac" });
});

test("a first open inside ro says the notebook is coming, never that it needs the Mac: it works on this device", () => {
  const away = "the applet's server cannot be reached; check that Tailscale is on";
  // Nothing pulled, no round yet: it is coming.
  expect(firstOpenWords(true, null)).toBe("Getting your notebook from the Mac.");
  expect(firstOpenWords(true, status({ lastSync: null }))).toBe("Getting your notebook from the Mac.");
  // The Mac away: nothing on open; an action that needs the Mac says so itself.
  expect(firstOpenWords(true, status({ lastSync: null, lastError: away }))).toBeNull();
  expect(firstOpenWords(true, status({ lastSync: 5, lastError: away }))).toBeNull();
  // A round has run, or the notebook holds something: nothing.
  expect(firstOpenWords(true, status({ lastSync: 5 }))).toBeNull();
  expect(firstOpenWords(false, null)).toBeNull();
  expect(firstOpenWords(false, status({ lastSync: null, lastError: away }))).toBeNull();
});

test("a Pencil tap or squeeze maps to the canvas's actions once; hover is not read", () => {
  const d = (o: Record<string, unknown>) => parsePencilDetail({ v: 1, time: 1, ...o })!;
  expect(pencilAction(d({ kind: "tap", phase: "ended", preferred: "switch-eraser" }))).toBe("eraser");
  expect(pencilAction(d({ kind: "tap", preferred: "switch-previous" }))).toBe("previous");
  expect(pencilAction(d({ kind: "tap", phase: "began", preferred: "switch-eraser" }))).toBeNull();
  expect(pencilAction(d({ kind: "squeeze", phase: "began", preferred: "show-contextual-palette" }))).toBeNull();
  expect(pencilAction(d({ kind: "squeeze", phase: "ended", preferred: "show-contextual-palette" }))).toBe("palette");
  expect(pencilAction(d({ kind: "squeeze", phase: "ended", preferred: "switch-eraser" }))).toBe("eraser");
  expect(pencilAction(d({ kind: "tap", phase: "ended", preferred: "ignore" }))).toBeNull();
  expect(parsePencilDetail({ v: 1, kind: "hover", phase: "changed", time: 1 })).toBeNull();
});

/** A host log whose appends wait until the test lets them through, so a pull can come between. */
function slowBoard() {
  const entries: LoggedEntry[] = [];
  const held: Array<() => void> = [];
  let n = 0;
  const board = {
    open: async () => ({ fromCache: false }),
    refresh: async () => entries.length,
    entries: () => entries,
    append: (kind: string, payload: Json) =>
      new Promise<LoggedEntry>((resolve) =>
        held.push(() => {
          n += 1;
          const e: LoggedEntry = { at: n, entry: { id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), device: "d", seq: n, time: n, kind, payload } };
          entries.push(e);
          resolve(e);
        }),
      ),
  } as unknown as LogBoard;
  return { board, release: () => held.splice(0).forEach((go) => go()) };
}

const line = (id: string): Stroke => ({
  meta: { id, tool: "pen", color: "currentColor", baseWidth: 2.6, seed: 3, device: "pencil" },
  samples: Array.from({ length: 20 }, (_, i) => ({ x: i, y: 10, t: i * 8, pressure: 0.5 })),
});

test("a pull while a stroke is still being appended never takes it off the page, and a hide still being written is not shown again", async () => {
  const s = slowBoard();
  const ink = new LogInk({ page: "p1", board: s.board, api: { answer: async () => null }, level: () => "full", kv: { get: async () => null, set: async () => {} } });
  await ink.open();
  const written = ink.keepNow({ kind: "add", strokes: [{ stroke: line("a") }] });
  // The host has not kept it yet: the log read now lacks it.
  expect(await ink.pull()).toEqual({ add: [], show: [], hide: [] });
  s.release();
  await written;
  expect(await ink.pull()).toEqual({ add: [], show: [], hide: [] });
  const hidden = ink.keepNow({ kind: "remove", strokes: [{ stroke: line("a") }] });
  expect(await ink.pull()).toEqual({ add: [], show: [], hide: [] });
  s.release();
  await hidden;
  expect(await ink.pull()).toEqual({ add: [], show: [], hide: [] });
});

test("a section's change waits until the log has it, and no longer once its answer is heard", async () => {
  let keep: (r: Response) => void = () => undefined;
  const done: number[] = [];
  const ink: LogInk = new LogInk({
    page: "p1",
    board: slowBoard().board,
    api: { answer: () => new Promise((r) => (keep = r)) },
    level: () => "full",
    kv: { get: async () => null, set: async () => {} },
    events: { canvasDone: () => done.push(ink.canvasWaiting().length) },
  });
  await ink.open();
  const queued = ink.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: "{}", key: "region:r1" });
  expect(ink.canvasWaiting()).toEqual([{ id: "r1", gone: false }]);
  keep(new Response("{}"));
  await queued;
  expect(done).toEqual([0]);
});
