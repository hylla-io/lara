/**
 * What the host ("Zephium") gives a page opened from a bundle at applet://<name>/: the global
 * appletHost. The rules stated by the host's builder are kept in the comments; the exact
 * signatures are this package's reading of them and are listed as assumptions in the README.
 *
 * The page reaches its server only through request, and only under /api/; request follows no
 * redirect and passes only the content-type and accept headers. Notes go through log, files
 * through blobs, small settings through kv; sync state through sync.status() and the
 * "applet-sync" event.
 */

/** The only server path prefix a request may use. */
export const APPLET_API_PREFIX = "/api/";
/** The only request headers the host passes on, lower case. */
export const PASSED_HEADERS: readonly string[] = ["content-type", "accept"];
/** The event the host dispatches on window when the sync state changes. */
export const APPLET_SYNC_EVENT = "applet-sync";

/** The only methods request takes: GET, POST, PUT and DELETE. Any other is refused. */
export type AppletMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface AppletRequestInit {
  readonly method?: AppletMethod;
  /** Only content-type and accept are passed; the host drops every other header. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

/** JSON as the log keeps it. */
export type AppletJson = null | boolean | number | string | readonly AppletJson[] | { readonly [key: string]: AppletJson };

export interface AppletLogEntry {
  /** The host's position for the entry; later entries have larger positions. */
  readonly seq: number;
  readonly entry: AppletJson;
}

export interface AppletLog {
  /** Keeps a note; resolves its position. */
  append(entry: AppletJson): Promise<{ readonly seq: number }>;
  /** Entries after the position (0 for all), oldest first, at most limit. */
  since(seq: number, limit?: number): Promise<readonly AppletLogEntry[]>;
}

export interface AppletBlobs {
  /** Keeps bytes; resolves their sha256 as 64 lower-case hex digits. */
  put(bytes: Uint8Array, type: string): Promise<{ readonly sha256: string }>;
  get(sha256: string): Promise<{ readonly bytes: Uint8Array; readonly type: string } | null>;
}

export interface AppletKv {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export type AppletSyncState = "idle" | "syncing" | "offline" | "error";

export interface AppletSyncStatus {
  readonly state: AppletSyncState;
  /** Log entries and blobs not yet sent. */
  readonly pending: number;
  /** Epoch milliseconds of the last whole sync, or null before the first. */
  readonly lastSync: number | null;
}

export interface AppletSync {
  status(): Promise<AppletSyncStatus>;
}

export interface AppletHost {
  /** A request to the paired server; path must start with /api/. A 3xx answer comes back as it is. */
  request(path: string, init?: AppletRequestInit): Promise<Response>;
  readonly log: AppletLog;
  readonly blobs: AppletBlobs;
  readonly kv: AppletKv;
  readonly sync: AppletSync;
}

/** The "applet-sync" event's detail is the new status. */
export type AppletSyncEvent = CustomEvent<AppletSyncStatus>;

/** The host object when the page runs inside the host, else null (in a plain browser). */
export function findAppletHost(scope: unknown): AppletHost | null {
  if (typeof scope !== "object" || scope === null) return null;
  const h = (scope as { appletHost?: unknown }).appletHost;
  return typeof h === "object" && h !== null && typeof (h as { request?: unknown }).request === "function" ? (h as AppletHost) : null;
}
