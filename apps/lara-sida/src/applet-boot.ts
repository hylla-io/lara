/**
 * Inside Zephium (window.appletHost with the door), once per page: the board over the host's log,
 * and the page's server on the device in front of appletHost.request (transport.ts installLocal).
 * Imported by dom.ts, so every page that talks to its server has it; in a browser it does nothing.
 *
 * A sync round's end (the applet-sync event) gives the server cursor new entries are written as
 * having seen, and, when it pulled entries, the board reads the log again.
 */
import { createLocalApi, type LocalApi } from "./applet-api.ts";
import { type BoardCache, type BoardHost, LogBoard, openIdbBoardCache } from "./log-board.ts";
import { ACCEPT_FORMAT } from "lara-delat";
import { newerNotes } from "./newer-notes.ts";
import { hostOf, installLocal, macReachable, noteSync } from "./transport.ts";

/** Zephium's words for a server it could not reach (applet/net.rs). */
const UNREACHABLE = [/cannot be reached/, /secure connection/, /took too long/, /connection to the applet's server broke/];
/** How long a press waits for the sync round a Mac action needs, before it says the Mac is not there. */
export const SYNC_FIRST_MS = 8000;

/** The sync status as the host gives it (apps/lara-applet/src/host.ts AppletSyncStatus). */
export interface AppletStatus {
  readonly pendingEntries: number;
  readonly refusedEntries: number;
  readonly pendingBlobs?: number;
  readonly lastSync: number | null;
  readonly lastError: string | null;
  readonly cursor?: string;
  readonly syncing?: boolean;
  readonly pulled?: number;
}

/** The parts of appletHost the page uses beyond request. */
export interface AppletPageHost extends BoardHost {
  request(r: { method: string; path: string; headers?: Record<string, string>; body?: string }): Promise<unknown>;
  readonly blobs: { put(data: Uint8Array): Promise<{ hash: string; size: number }>; get(hash: string): Promise<Uint8Array | null> };
  readonly sync: { status(): Promise<AppletStatus>; now(): Promise<AppletStatus> };
}

export interface AppletParts {
  readonly host: AppletPageHost;
  readonly board: LogBoard;
  readonly api: LocalApi;
}

/** Whether the words of a sync error say the Mac was not reached. */
export const isUnreachable = (error: string | null | undefined): boolean => typeof error === "string" && UNREACHABLE.some((r) => r.test(error));

/** The host with all the members the board needs, else null. */
export function boardHostOf(scope: unknown): AppletPageHost | null {
  const h = hostOf(scope) as unknown as Partial<AppletPageHost> | null;
  if (h === null) return null;
  const ok = typeof h.log?.append === "function" && typeof h.log.since === "function" && typeof h.kv?.get === "function" && typeof h.blobs?.get === "function" && typeof h.sync?.status === "function";
  return ok ? (h as AppletPageHost) : null;
}

/**
 * Runs a sync round, given at most ms: true when it finished with no error, so the Mac holds what
 * this device wrote. A round that takes longer, or fails, is false; nothing waits on it after.
 */
export async function syncRound(host: Pick<AppletPageHost, "sync">, ms: number, timer: (fn: () => void, ms: number) => unknown = (fn, t) => setTimeout(fn, t)): Promise<boolean> {
  const late = new Promise<null>((resolve) => void timer(() => resolve(null), ms));
  try {
    const s = await Promise.race([host.sync.now(), late]);
    if (s === null) return false;
    noteSync(s);
    return s.lastError === null;
  } catch {
    return false;
  }
}

/** The board and the local answers over a host; also what the tests build. */
export function buildAppletParts(host: AppletPageHost, cache: BoardCache, options: { syncMs?: number; newId?: () => string } = {}): AppletParts {
  const board = new LogBoard({ host, cache, ...(options.newId ? { newId: options.newId } : {}) });
  const forward = (method: string, path: string, body: string): void => {
    if (macReachable() === false) return;
    void host.request({ method, path, headers: { "content-type": "application/json", accept: ACCEPT_FORMAT }, body }).catch(() => undefined);
  };
  const api = createLocalApi({ board, blobs: host.blobs, forward, syncFirst: () => syncRound(host, options.syncMs ?? SYNC_FIRST_MS), ...(options.newId ? { newId: options.newId } : {}) });
  return { host, board, api };
}

let parts: AppletParts | null | undefined;

/**
 * Inside Zephium: a sync round, then the board read again, so what the Mac just did (a note deleted for good) is here
 * now. Resolves at once in a browser, or when the round does not end in time.
 */
export async function pullNow(ms = SYNC_FIRST_MS): Promise<void> {
  const p = appletParts();
  if (p === null) return;
  if (await syncRound(p.host, ms)) await p.board.refresh().catch(() => 0);
}

/** The page's applet parts, made on first ask; null in a browser. */
export function appletParts(): AppletParts | null {
  if (parts !== undefined) return parts;
  const host = boardHostOf(globalThis);
  if (host === null) return (parts = null);
  const idb = openIdbBoardCache();
  const cache: BoardCache = {
    load: async () => (await idb)?.load() ?? null,
    save: async (v) => {
      await (await idb)?.save(v);
    },
  };
  const made = buildAppletParts(host, cache);
  parts = made;
  // The log's own mark says when the notes are in a newer form than this Lära knows: at the open, and after each round.
  made.board.onChange(() => newerNotes.note(made.board.format));
  installLocal((method, path, body) => made.api.answer(method, path, body));
  const take = (s: AppletStatus | null | undefined): void => {
    if (s && typeof s.cursor === "string") made.board.seen = s.cursor;
  };
  host.sync.status().then(take, () => undefined);
  globalThis.addEventListener?.("applet-sync", (e) => {
    const d = (e as CustomEvent<AppletStatus>).detail;
    take(d);
    if ((d?.pulled ?? 0) > 0) void made.board.refresh().catch(() => undefined);
  });
  return made;
}

appletParts();
