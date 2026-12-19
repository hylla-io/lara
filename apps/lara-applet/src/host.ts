/**
 * What Zephium gives a page, read from Zephium's own source (crates/zephium-mobile/src). Two
 * scripts build window.appletHost at document start in the main frame:
 *
 * - the Pencil support script (pencil_event.rs:458-484) runs in EVERY page view, an https page
 *   too: name, version, pencil, pencilStream, pencilFeedback, inkSurface;
 * - the door script (applet/calls.rs door_script, 642-678) adds log, blobs, kv, sync and request, but only in
 *   the main frame of an applet://<name>/ document.
 *
 * So "appletHost is there" does not mean "inside the applet": findAppletHost asks for request.
 * Every call answers by a promise; a refusal rejects with new Error(<the host's words>)
 * (calls.rs door_script, the settle function).
 *
 * Zephium's source was changing while this was written (calls.rs and connections.rs of Dec 18,
 * 21:17; app/applet_host.rs not yet calling the new send_api). The calls, connections and their
 * contract (BRIDGE.md) have since moved to crates/zephium-applet/src; the glue is still
 * crates/zephium-mobile/src/app/applet_host.rs. In that newest calls.rs: request
 * takes bytes (bodyBase64), answers bytes as bodyBase64, and is signed with the device key like a
 * sync request (calls.rs send_api); connections.* reaches an outside OpenAI-compatible API under a
 * key the page never sees (connections.rs). Line numbers below are of that file.
 */

/** The only server path prefix a request may use (calls.rs api_request, 330). */
export const APPLET_API_PREFIX = "/api/";
/** The only request headers the host takes, lower case; any other REFUSES the call (calls.rs:208, 336-345). */
export const PASSED_HEADERS: readonly string[] = ["content-type", "accept"];
/** The only answer headers the page sees (calls.rs:520). */
export const ANSWER_HEADERS: readonly string[] = ["content-type", "location", "content-disposition"];
/** The methods request takes, any case; the host upper-cases them (calls.rs plain_method, 211-217). */
export const APPLET_METHODS = ["GET", "HEAD", "POST", "PUT", "DELETE"] as const;
export type AppletMethod = (typeof APPLET_METHODS)[number];
/** Request bounds (calls.rs:60-67): body 13 MB, answer 16 MB, path 2048 bytes, 60 s. */
export const MAX_REQUEST_BODY = 13 * 1024 * 1024;
export const MAX_API_ANSWER = 16 * 1024 * 1024;
export const MAX_API_PATH = 2048;
export const API_TIME_MS = 60_000;
/** Requests and blob fetches running at once (app/applet_host.rs:46). */
export const MAX_SIDE_CALLS = 4;
/** Calls one document may have waiting (calls.rs:651). */
export const MAX_WAITING_CALLS = 256;
/** Log bounds (applet/store.rs:34-42, calls.rs:59, 408): payload 256 KB, since 1..500 (200 by default), about 8 MB a page. */
export const MAX_PAYLOAD_BYTES = 256 * 1024;
export const MAX_SINCE_LIMIT = 500;
export const DEFAULT_SINCE_LIMIT = 200;
export const SINCE_BYTES = 8 * 1024 * 1024;
/** Blob and kv bounds (store.rs:36-40). */
export const MAX_BLOB_BYTES = 32 * 1024 * 1024;
export const MAX_KEY_BYTES = 256;
export const MAX_VALUE_BYTES = 64 * 1024;
export const MAX_KEYS = 1024;
/** The DOM event on window when a sync round ends (calls.rs:50, app/applet_host.rs:276-279). */
export const APPLET_SYNC_EVENT = "applet-sync";
/** The DOM event on window for Pencil (pencil_event.rs:25). */
export const APPLET_PENCIL_EVENT = "applet-pencil";

/** A lower-case uuid, as log.append's id must be (applet/wire.rs:37-44). */
export const isLowerUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
/** An entry kind: 1 to 64 of a-z, 0-9, ".", "_" and "-", starting with a letter (wire.rs:55-62). */
export const isEntryKind = (v: unknown): v is string => typeof v === "string" && /^[a-z][a-z0-9._-]{0,63}$/.test(v);

/** JSON as the log and kv keep it. */
export type AppletJson = null | boolean | number | string | readonly AppletJson[] | { readonly [key: string]: AppletJson };

/**
 * request's one argument; only these keys (calls.rs RequestArgs, 181-194). body is text, or bytes
 * the door sends as bodyBase64 (calls.rs:663-664); not both (calls.rs request_body). binary asks
 * for the answer as bodyBase64 even when it is text. Before the newest calls.rs, body was text
 * only and bodyBase64 and binary were refused as unknown keys.
 */
export interface AppletRequest {
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array | ArrayBuffer | ArrayBufferView | Blob;
  readonly bodyBase64?: string;
  readonly binary?: boolean;
}

/**
 * request's answer (calls.rs answer_json, 522-551): body as text, or body "" and bodyBase64 when
 * the answer is not UTF-8 or binary was asked. A header sent twice is left out (net.rs
 * single_header). An older Zephium refuses a non-UTF-8 answer with "the server's answer is not text".
 */
export interface AppletAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyBase64?: string;
}

/** What log.append gives back once the entry is on disk (app/applet_host.rs:332-337). */
export interface AppletAppended {
  /** Local order: this device's place for the entry; log.since reads after it. */
  readonly order: number;
  readonly id: string;
  readonly device: string;
  readonly seq: number;
  /** Epoch milliseconds the host stamped. */
  readonly time: number;
}

/** One entry log.since gives (calls.rs entry_json, 493-499): this device's (mine) and pulled ones. */
export interface AppletEntry extends AppletAppended {
  readonly kind: string;
  readonly payload: AppletJson;
  readonly mine: boolean;
  /** Mine and accepted by the server. */
  readonly sent: boolean;
}

/** log.since's answer (app/applet_host.rs:339-345): last is the order to read after next time. */
export interface AppletLogPage {
  readonly entries: readonly AppletEntry[];
  readonly last: number;
  readonly more: boolean;
}

export interface AppletLog {
  /** id, when given, must be a lower-case uuid; an id kept already returns that entry (store.rs:170-205). */
  append(entry: { readonly kind: string; readonly payload: AppletJson; readonly id?: string }): Promise<AppletAppended>;
  /** Entries after local order (0 for all), oldest first; limit 1..500, 200 when left out. */
  since(order?: number, limit?: number): Promise<AppletLogPage>;
}

export interface AppletBlobs {
  /** Keeps bytes (at most 32 MB); hash is their sha256, 64 lower-case hex digits. No media type is kept. */
  put(data: Uint8Array | ArrayBuffer | ArrayBufferView | Blob): Promise<{ readonly hash: string; readonly size: number }>;
  /** The bytes, fetched from the server when not here; null when neither has them. */
  get(hash: string): Promise<Uint8Array | null>;
}

/** Small local JSON values, never synced (store.rs:38-40, 495-520). */
export interface AppletKv {
  get(key: string): Promise<AppletJson | null>;
  set(key: string, value: AppletJson): Promise<void>;
  /** Whether there was a value. */
  delete(key: string): Promise<boolean>;
}

/** sync.status()'s answer and the applet-sync event's detail (calls.rs status_json, 501-513). */
export interface AppletSyncStatus {
  readonly name: string;
  /** The paired server's origin. */
  readonly server: string;
  readonly pendingEntries: number;
  readonly refusedEntries: number;
  readonly pendingBlobs: number;
  /** Epoch milliseconds of the last round that finished, or null. */
  readonly lastSync: number | null;
  /** The last round's error words; cleared by a round that finishes (store.rs:556-567). */
  readonly lastError: string | null;
  readonly cursor: string;
  readonly syncing: boolean;
}

/** The applet-sync event's detail: the status after a round, and the entries it pulled. */
export interface AppletSyncDetail extends AppletSyncStatus {
  readonly pulled: number;
}

export interface AppletSync {
  status(): Promise<AppletSyncStatus>;
  /** Runs a round (refused entries go again) and answers with the status after it. */
  now(): Promise<AppletSyncStatus>;
}

/** What the app has learned of the pencil (pencil_event.rs:413-470); getters, they change as it learns. */
export interface PencilCapabilities {
  readonly model: "unknown" | "pro" | string;
  readonly hover: boolean;
  readonly squeeze: boolean;
  readonly roll: boolean;
  readonly haptics: boolean;
}

/** The applet-pencil event's detail (pencil_event.rs:210-232); x and y are viewport CSS px. */
export interface PencilDetail {
  readonly v: 1;
  readonly kind: "tap" | "squeeze" | "hover" | "sample";
  readonly phase: "began" | "changed" | "ended" | "cancelled";
  readonly preferred?: string;
  readonly hover?: { readonly x: number; readonly y: number; readonly altitude: number; readonly azimuth: number; readonly roll?: number; readonly z?: number };
  readonly x?: number;
  readonly y?: number;
  readonly roll?: number;
  readonly time: number;
}

/** What every Zephium page view has, an https page too (pencil_event.rs:470-482). */
export interface ZephiumPageHost {
  readonly name: "zephium";
  readonly version: 1;
  readonly pencil: PencilCapabilities;
  /** Turns the page's own hover and sample streams on or off. */
  pencilStream(options: { readonly hover?: boolean; readonly samples?: boolean }): void;
  /** A Pencil Pro haptic at a viewport point; only "snap" exists. */
  pencilFeedback(kind: "snap", at: { readonly x: number; readonly y: number }): void;
  /** Makes the page view an ink surface. */
  inkSurface(on: boolean): void;
}

/** connections.request's argument (connections.rs OutsideArgs, 425-441): path relative to the connection's base, such as "chat/completions". */
export interface OutsideRequest {
  readonly connection: string;
  readonly method: string;
  readonly path: string;
  /** content-type, accept, openai-organization, openai-project, openai-beta, http-referer, x-title only (connections.rs:59-67). */
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array | ArrayBuffer | ArrayBufferView | Blob;
  readonly bodyBase64?: string;
  readonly stream?: boolean;
  readonly binary?: boolean;
}

/** Outside AI connections the owner set up for this applet; in the newest source only (connections.rs). */
export interface AppletConnections {
  /** [{name, host}]: never a key or a path (connections.rs list_json). */
  list(): Promise<readonly { readonly name: string; readonly host: string }[]>;
  /** Whole: the AppletAnswer shape. With stream: {status, headers, streamId}, then applet-stream events. */
  request(request: OutsideRequest): Promise<AppletAnswer | { readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly streamId: number }>;
  /** true: the stream of this document was ended; false: unknown, ended already, or another document's (BRIDGE.md, "Streaming"). */
  cancel(streamId: number): Promise<boolean>;
  /** Today's use of a connection and its daily caps (BRIDGE.md, "Daily caps"); missing in a Zephium built before them. */
  usage?(connection: string): Promise<AppletConnectionUsage>;
}

/** connections.usage's answer: counts of this device's local day; a cap of 0 is no cap. */
export interface AppletConnectionUsage {
  readonly tokensToday: number;
  readonly requestsToday: number;
  readonly tokenCap: number;
  readonly requestCap: number;
  /** Epoch milliseconds of the next local midnight. */
  readonly resetsAt: number;
}

/** The headers connections.request passes (BRIDGE.md; connections.rs PAGE_HEADERS). */
export const CONNECTION_PAGE_HEADERS: readonly string[] = ["content-type", "accept", "openai-organization", "openai-project", "openai-beta", "http-referer", "x-title"];
/** The headers of an outside answer the page sees (BRIDGE.md). */
export const CONNECTION_ANSWER_HEADERS: readonly string[] = ["content-type", "retry-after", "x-request-id", "location"];
/** Outside bounds (BRIDGE.md): 30 requests of an applet at once, 4 whole answers at once, 4 streams in the app, a part at most 64 KiB, 16 MiB of answer. */
export const MAX_OUTSIDE_AT_ONCE = 30;
export const MAX_OUTSIDE_WHOLE = 4;
export const MAX_STREAMS = 4;
export const MAX_STREAM_PART = 64 * 1024;
export const MAX_CONNECTIONS = 8;
/** Daily caps of a connection (BRIDGE.md, "Daily caps"): the defaults Settings gives a new one, and the largest; 0 is no cap. */
export const DEFAULT_TOKEN_CAP = 2_000_000;
export const DEFAULT_REQUEST_CAP = 2_000;
export const MAX_TOKEN_CAP = 1_000_000_000_000;
export const MAX_REQUEST_CAP = 10_000_000;

/** The applet-stream event's detail (connections.rs pump, 603-655). */
export type AppletStreamDetail =
  | { readonly streamId: number; readonly done: false; readonly text: string }
  | { readonly streamId: number; readonly done: false; readonly chunkBase64: string }
  | { readonly streamId: number; readonly done: true; readonly error?: string };

/** The DOM event that carries a streamed answer's parts (calls.rs:52). */
export const APPLET_STREAM_EVENT = "applet-stream";

/** What an applet://<name>/ main frame has besides. */
export interface AppletHost extends ZephiumPageHost {
  readonly log: AppletLog;
  readonly blobs: AppletBlobs;
  readonly kv: AppletKv;
  readonly sync: AppletSync;
  request(request: AppletRequest): Promise<AppletAnswer>;
  /** Missing in a Zephium built before connections. */
  readonly connections?: AppletConnections;
}

export type AppletSyncEvent = CustomEvent<AppletSyncDetail>;
export type AppletPencilEvent = CustomEvent<PencilDetail>;

/** The host when the page runs as an applet (request is there), else null: a plain browser, or an https page in Zephium. */
export function findAppletHost(scope: unknown): AppletHost | null {
  if (typeof scope !== "object" || scope === null) return null;
  const h = (scope as { appletHost?: unknown }).appletHost;
  if (typeof h !== "object" || h === null) return null;
  const r = h as { request?: unknown; log?: { append?: unknown } };
  return typeof r.request === "function" && typeof r.log?.append === "function" ? (h as AppletHost) : null;
}
