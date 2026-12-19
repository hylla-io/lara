/**
 * A fake appletHost for tests that answers as Zephium does, with Zephium's own refusal words
 * (crates/zephium-mobile/src/applet/calls.rs, store.rs, app/applet_host.rs). The server is a
 * function the test gives; nothing reaches a network. Not modelled: the native rate bucket
 * (calls.rs Bucket), blobs fetched from the server on a miss, the signature headers the newest
 * Zephium adds to a request (the server here sees only the page's headers), the one-a-second
 * refill of outside requests after the first 30, and the 30-events-a-second joining of parts.
 *
 * connections.* (crates/zephium-applet/src/BRIDGE.md, "connections"): list, request (whole and
 * streamed), cancel and usage, with BRIDGE.md's checks and words, the daily caps (Settings' defaults
 * when a test gives none) and the fixed over-cap sentences. Not modelled there: a damaged kept list
 * ("the list of connections cannot be read") and the local day following a change of time zone. The outside endpoint is a
 * function the test gives, as the server is; a streamed answer reaches the page as applet-stream
 * events on the events target, after the call settles, cut at awkward places (inside a line,
 * between "\r" and "\n", inside a character's bytes but never inside a character's text), one
 * part an event loop turn, and exactly one done event.
 */
import { sha256Hex } from "lara-delat";
import {
  ANSWER_HEADERS,
  APPLET_API_PREFIX,
  APPLET_METHODS,
  APPLET_SYNC_EVENT,
  type AppletAnswer,
  type AppletAppended,
  type AppletEntry,
  type AppletHost,
  type AppletJson,
  type AppletLogPage,
  type AppletSyncDetail,
  type AppletSyncStatus,
  DEFAULT_SINCE_LIMIT,
  isEntryKind,
  isLowerUuid,
  MAX_API_ANSWER,
  MAX_API_PATH,
  MAX_BLOB_BYTES,
  MAX_KEY_BYTES,
  MAX_KEYS,
  MAX_PAYLOAD_BYTES,
  MAX_REQUEST_BODY,
  MAX_SIDE_CALLS,
  MAX_SINCE_LIMIT,
  MAX_VALUE_BYTES,
  MAX_WAITING_CALLS,
  PASSED_HEADERS,
  type PencilCapabilities,
  SINCE_BYTES,
  APPLET_STREAM_EVENT,
  type AppletConnectionUsage,
  type AppletStreamDetail,
  CONNECTION_ANSWER_HEADERS,
  CONNECTION_PAGE_HEADERS,
  DEFAULT_REQUEST_CAP,
  DEFAULT_TOKEN_CAP,
  MAX_CONNECTIONS,
  MAX_OUTSIDE_AT_ONCE,
  MAX_OUTSIDE_WHOLE,
  MAX_STREAM_PART,
  MAX_STREAMS,
} from "./host.ts";

/** What reaches the server: the request as the host checked it (method upper case, headers lower case, the body as bytes). */
export interface PassedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export type FakeServer = (request: PassedRequest) => Promise<Response> | Response;

/** A refusal; its message is the host's own words. The real host rejects with a plain Error. */
export class AppletRuleError extends Error {
  override readonly name = "AppletRuleError";
}

/** Zephium's words when the server cannot be reached (applet/net.rs:62). */
export const UNREACHABLE_WORDS = "the applet's server cannot be reached; check that Tailscale is on";
export const NOT_TEXT_WORDS = "the server's answer is not text";
export const TOO_LARGE_WORDS = "the applet's server sent an answer larger than allowed";
export const BUSY_WORDS = "too many requests are running; try again shortly";

/** What reaches an outside connection: the request as the host checked it, with the key the host added. */
export interface OutsideSeen {
  readonly connection: string;
  /** The base's origin and prefix, then the path: what Zephium would ask for. */
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  readonly stream: boolean;
}

/** One outside connection as the owner set it up in Settings › Applets. key absent: its key is missing. */
export interface FakeConnection {
  readonly name: string;
  readonly base: string;
  readonly key?: string;
  /** Daily caps (BRIDGE.md, "Daily caps"); absent: Settings' defaults (2,000,000 tokens, 2,000 requests); 0: no cap. */
  readonly tokenCap?: number;
  readonly requestCap?: number;
}

export type FakeOutside = (request: OutsideSeen) => Promise<Response> | Response;

export interface FakeConnectionsOptions {
  readonly list: readonly FakeConnection[];
  readonly outside: FakeOutside;
  /** How a streamed text is cut into parts; awkwardParts by default. */
  readonly split?: (text: string) => string[];
  /** false: connections.usage is missing, as in a Zephium built before the daily caps. */
  readonly usage?: boolean;
  /** true: today's count cannot be written, so every request is refused unsent (USAGE_UNSAVED_WORDS). */
  readonly usageUnsaved?: boolean;
}

export const OUTSIDE_UNREACHABLE = "the connection's server cannot be reached";
export const STREAM_CANCELLED_WORDS = "the stream was cancelled";
export const TOKEN_CAP_WORDS = "connections.request: this connection has used its tokens for today; the cap resets at midnight, this device's time";
export const REQUEST_CAP_WORDS = "connections.request: this connection has made its requests for today; the cap resets at midnight, this device's time";
export const USAGE_UNSAVED_WORDS = "connections.request: today's use could not be saved";

/**
 * Cuts a text at awkward places: lengths 1, 2, 3, 5, 8, 13, 1, 2... so a cut falls inside "data:",
 * inside JSON, between "\r" and "\n" and between lines; never inside a UTF-16 surrogate pair, as
 * the host's text never holds half a character.
 */
export function awkwardParts(text: string): string[] {
  const steps = [1, 2, 3, 5, 8, 13];
  const out: string[] = [];
  let at = 0;
  let i = 0;
  while (at < text.length) {
    let end = Math.min(text.length, at + steps[i++ % steps.length]!);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end += 1;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

export interface FakeHost extends AppletHost {
  /** Every request the server saw, in order. */
  readonly passed: readonly PassedRequest[];
  /** Every pencil call, in order. */
  readonly pencilCalls: readonly { readonly op: string; readonly args: readonly unknown[] }[];
  /** false: every request fails as when the Mac is off or Tailscale is down. */
  setReachable(on: boolean): void;
  /** Changes the sync status and fires applet-sync on the events target, as a round's end does. */
  setSync(change: Partial<AppletSyncStatus>, pulled?: number): void;
  /** Every request that reached an outside connection, in order. */
  readonly outsidePassed: readonly OutsideSeen[];
  /** false: every outside request fails as when the network is gone. */
  setOutsideReachable(on: boolean): void;
  /** Streams open now in the whole app. */
  openStreams(): number;
  /** Entries a round pulled from the server (made on other devices). */
  pull(entries: readonly { readonly id: string; readonly device: string; readonly seq: number; readonly time: number; readonly kind: string; readonly payload: AppletJson }[]): void;
}

const encoder = new TextEncoder();
const byteLength = (s: string): number => encoder.encode(s).length;

/** Zephium's own path check, exactly (calls.rs:176-205); the words, or null when it passes. */
export function requestPathProblem(path: string): string | null {
  const plain = [...path].every((c) => /^[A-Za-z0-9]$/.test(c) || "-._~!$&'()*+,;=:@/?%".includes(c));
  const route = (path.split("?")[0] ?? "").toLowerCase();
  const encodedStep = ["%2e", "%2f", "%5c"].some((e) => route.includes(e));
  if (!path.startsWith(APPLET_API_PREFIX) || byteLength(path) > MAX_API_PATH || !plain || encodedStep || path.includes("..") || path.includes("//")) {
    return "request: path must be a plain path under /api/ on the applet's own server";
  }
  return null;
}

/** Zephium's method check (calls.rs:179-182): the words, or null. */
export function requestMethodProblem(method: string): string | null {
  return (APPLET_METHODS as readonly string[]).includes(method.toUpperCase()) ? null : "request: method must be GET, HEAD, POST, PUT or DELETE";
}

/** The door sends each call as JSON (calls.rs:450): what does not survive JSON is not sent. */
function overJson<T>(value: T): unknown {
  return value === undefined ? {} : JSON.parse(JSON.stringify(value));
}

function argsOf(value: unknown, required: readonly string[], optional: readonly string[]): Record<string, unknown> {
  const v = value === null ? {} : value;
  if (typeof v !== "object" || Array.isArray(v)) throw new AppletRuleError("bad arguments: not an object");
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!required.includes(k) && !optional.includes(k)) throw new AppletRuleError("bad arguments: unknown field `" + k + "`");
  for (const k of required) if (!(k in r)) throw new AppletRuleError("bad arguments: missing field `" + k + "`");
  return r;
}

function checkKey(key: unknown): string {
  if (typeof key !== "string") throw new AppletRuleError("bad arguments: key must be text");
  if (key === "" || byteLength(key) > MAX_KEY_BYTES) throw new AppletRuleError("a key is 1 to 256 bytes");
  return key;
}

const isBytes = (d: unknown): boolean => d instanceof ArrayBuffer || ArrayBuffer.isView(d) || (typeof Blob !== "undefined" && d instanceof Blob);

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function bytesOf(d: unknown): Promise<Uint8Array> {
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  if (typeof Blob !== "undefined" && d instanceof Blob) return new Uint8Array(await d.arrayBuffer());
  throw new TypeError("blobs.put takes bytes");
}

/**
 * textOnly: answer as a Zephium built before bodyBase64 (calls.rs of Dec 18 03:38): body text
 * only, bodyBase64 and binary refused as unknown keys, a non-UTF-8 answer refused.
 */
export function createFakeHost(options: { server: FakeServer; events?: EventTarget; device?: string; now?: () => number; name?: string; serverOrigin?: string; textOnly?: boolean; connections?: FakeConnectionsOptions }): FakeHost {
  const device = options.device ?? "dGhpcy1pcy1hLWRldmljZQ";
  const now = options.now ?? (() => Date.now());
  const events = options.events ?? new EventTarget();
  const passed: PassedRequest[] = [];
  const pencilCalls: { op: string; args: unknown[] }[] = [];
  const entries: AppletEntry[] = [];
  const blobs = new Map<string, Uint8Array>();
  const kv = new Map<string, string>();
  let reachable = true;
  let sideCalls = 0;
  let waiting = 0;
  let status: AppletSyncStatus = {
    name: options.name ?? "lara",
    server: options.serverOrigin ?? "https://mac.tail1.ts.net",
    pendingEntries: 0,
    refusedEntries: 0,
    pendingBlobs: 0,
    lastSync: null,
    lastError: null,
    cursor: "",
    syncing: false,
  };

  /** One call through the door: at most 256 waiting (calls.rs:448). */
  const call = async <T>(work: () => Promise<T>): Promise<T> => {
    if (waiting >= MAX_WAITING_CALLS) throw new Error("too many host calls are waiting");
    waiting++;
    try {
      return await work();
    } finally {
      waiting--;
    }
  };
  const pending = (): number => entries.filter((e) => e.mine && !e.sent).length;

  const caps: PencilCapabilities = { model: "unknown", hover: false, squeeze: false, roll: false, haptics: false };
  const outside = makeConnections(options.connections, events, call, now);

  return {
    name: "zephium",
    version: 1,
    pencil: Object.freeze({ ...caps }),
    pencilStream: (o) => void pencilCalls.push({ op: "stream", args: [{ hover: !!o?.hover, samples: !!o?.samples }] }),
    pencilFeedback: (kind, at) => {
      if (kind !== "snap" || !Number.isFinite(at?.x) || !Number.isFinite(at?.y)) return;
      pencilCalls.push({ op: "feedback", args: [kind, { x: at.x, y: at.y }] });
    },
    inkSurface: (on) => void pencilCalls.push({ op: "ink", args: [!!on] }),
    passed,
    pencilCalls,

    request: (r) =>
      call(async (): Promise<AppletAnswer> => {
        // The door sends bytes as bodyBase64 (calls.rs:663-664); an older one sent them as they JSON.
        const wire = !options.textOnly && r !== null && typeof r === "object" && isBytes(r.body) ? { ...r, body: undefined, bodyBase64: b64(await bytesOf(r.body)) } : r;
        const a = argsOf(overJson(wire), ["method", "path"], options.textOnly ? ["headers", "body"] : ["headers", "body", "bodyBase64", "binary"]);
        if (typeof a.method !== "string" || typeof a.path !== "string") throw new AppletRuleError("bad arguments: method and path must be text");
        const headersIn = a.headers ?? {};
        if (typeof headersIn !== "object" || headersIn === null || Array.isArray(headersIn) || Object.values(headersIn).some((v) => typeof v !== "string")) throw new AppletRuleError("bad arguments: headers must map text to text");
        if (a.body !== undefined && a.body !== null && typeof a.body !== "string") throw new AppletRuleError("bad arguments: body must be text");
        if (a.bodyBase64 !== undefined && a.bodyBase64 !== null && typeof a.bodyBase64 !== "string") throw new AppletRuleError("bad arguments: bodyBase64 must be text");
        if (a.binary !== undefined && typeof a.binary !== "boolean") throw new AppletRuleError("bad arguments: binary must be true or false");
        const badMethod = requestMethodProblem(a.method);
        if (badMethod !== null) throw new AppletRuleError(badMethod);
        const badPath = requestPathProblem(a.path);
        if (badPath !== null) throw new AppletRuleError(badPath);
        const headers: Record<string, string> = {};
        for (const [n, v] of Object.entries(headersIn as Record<string, string>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
          const name = n.toLowerCase();
          if (!PASSED_HEADERS.includes(name)) throw new AppletRuleError("request: the header " + name + " is not allowed");
          if (byteLength(v) > 256 || !/^[\x20-\x7e]*$/.test(v)) throw new AppletRuleError("request: the header " + name + " is not plain");
          headers[name] = v;
        }
        // calls.rs request_body, 301-323.
        let body: Uint8Array;
        if (typeof a.body === "string" && typeof a.bodyBase64 === "string") throw new AppletRuleError("request: give body or bodyBase64, not both");
        if (typeof a.bodyBase64 === "string") {
          if (a.bodyBase64.length > Math.ceil(MAX_REQUEST_BODY / 3) * 4) throw new AppletRuleError("request: the body is larger than 13 MB");
          try {
            body = unb64(a.bodyBase64);
          } catch {
            throw new AppletRuleError("request: bodyBase64 does not read");
          }
        } else body = encoder.encode(typeof a.body === "string" ? a.body : "");
        if (body.length > MAX_REQUEST_BODY) throw new AppletRuleError("request: the body is larger than 13 MB");
        // A side call: four at a time (app/applet_host.rs:408-420).
        if (sideCalls >= MAX_SIDE_CALLS) throw new AppletRuleError(BUSY_WORDS);
        sideCalls++;
        try {
          if (!reachable) throw new AppletRuleError(UNREACHABLE_WORDS);
          const req: PassedRequest = { method: a.method.toUpperCase(), path: a.path, headers, body };
          passed.push(req);
          let res: Response;
          try {
            res = await options.server(req);
          } catch {
            throw new AppletRuleError(UNREACHABLE_WORDS);
          }
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.length > MAX_API_ANSWER) throw new AppletRuleError(TOO_LARGE_WORDS);
          const out: Record<string, string> = {};
          for (const name of ANSWER_HEADERS) {
            const v = res.headers.get(name);
            if (v !== null) out[name] = v;
          }
          // One call to the server, whatever it answers: a 3xx goes back as it is (calls.rs answer_json).
          let text: string | null = null;
          if (a.binary !== true) {
            try {
              text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } catch {
              if (options.textOnly) throw new AppletRuleError(NOT_TEXT_WORDS);
            }
          }
          return text !== null ? { status: res.status, headers: out, body: text } : { status: res.status, headers: out, body: "", bodyBase64: b64(bytes) };
        } finally {
          sideCalls--;
        }
      }),

    log: {
      append: (entry) =>
        call(async (): Promise<AppletAppended> => {
          const a = argsOf(overJson(entry), ["kind", "payload"], ["id"]);
          if (typeof a.kind !== "string") throw new AppletRuleError("bad arguments: kind must be text");
          if (a.id !== undefined && a.id !== null && typeof a.id !== "string") throw new AppletRuleError("bad arguments: id must be text");
          if (!isEntryKind(a.kind)) throw new AppletRuleError("kind must be 1 to 64 of a-z, 0-9, ., _ and -, starting with a letter");
          if (byteLength(JSON.stringify(a.payload)) > MAX_PAYLOAD_BYTES) throw new AppletRuleError("payload is larger than 256 KB");
          const id = typeof a.id === "string" ? a.id : null;
          if (id !== null && !isLowerUuid(id)) throw new AppletRuleError("id must be a lower-case uuid");
          const had = id === null ? undefined : entries.find((e) => e.id === id);
          if (had !== undefined) return { order: had.order, id: had.id, device: had.device, seq: had.seq, time: had.time };
          const seq = entries.filter((e) => e.device === device).reduce((m, e) => Math.max(m, e.seq), 0) + 1;
          const e: AppletEntry = { order: entries.length + 1, id: id ?? crypto.randomUUID(), device, seq, time: now(), kind: a.kind, payload: a.payload as AppletJson, mine: true, sent: false };
          entries.push(e);
          status = { ...status, pendingEntries: pending() };
          return { order: e.order, id: e.id, device: e.device, seq: e.seq, time: e.time };
        }),
      since: (order, limit) =>
        call(async (): Promise<AppletLogPage> => {
          // The door sends after: order || 0, limit: limit || 200 (calls.rs:461); parse clamps (calls.rs:275-277).
          const after = Math.max(0, order || 0);
          const max = Math.min(MAX_SINCE_LIMIT, Math.max(1, limit || DEFAULT_SINCE_LIMIT));
          const out: AppletEntry[] = [];
          let bytes = 0;
          let more = false;
          for (const e of entries) {
            if (e.order <= after) continue;
            const size = JSON.stringify(e.payload).length;
            if (out.length === max || (out.length > 0 && bytes + size > SINCE_BYTES)) {
              more = true;
              break;
            }
            bytes += size;
            out.push(overJson(e) as AppletEntry);
          }
          return { entries: out, last: out.length > 0 ? out[out.length - 1]!.order : after, more };
        }),
    },

    blobs: {
      put: (data) =>
        call(async () => {
          const bytes = await bytesOf(data);
          if (bytes.length > MAX_BLOB_BYTES) throw new AppletRuleError("blobs.put: a blob may be at most 32 MB");
          const copy = new Uint8Array(bytes);
          const hash = await sha256Hex(copy);
          if (!blobs.has(hash)) status = { ...status, pendingBlobs: status.pendingBlobs + 1 };
          blobs.set(hash, copy);
          return { hash, size: copy.length };
        }),
      get: (hash) =>
        call(async () => {
          if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new AppletRuleError("a blob is named by 64 lower-case hex digits");
          const b = blobs.get(hash);
          return b === undefined ? null : new Uint8Array(b);
        }),
    },

    kv: {
      get: (key) =>
        call(async () => {
          const t = kv.get(checkKey(key));
          return t === undefined ? null : (JSON.parse(t) as AppletJson);
        }),
      set: (key, value) =>
        call(async () => {
          const a = argsOf(overJson({ key, value }), ["key", "value"], []);
          const k = checkKey(a.key);
          const text = JSON.stringify(a.value);
          if (byteLength(text) > MAX_VALUE_BYTES) throw new AppletRuleError("a value may be at most 64 KB");
          if ([...kv.keys()].filter((x) => x !== k).length >= MAX_KEYS) throw new AppletRuleError("at most 1024 values may be kept");
          kv.set(k, text);
        }),
      delete: (key) => call(async () => kv.delete(checkKey(key))),
    },

    sync: {
      status: () => call(async () => ({ ...status })),
      now: () =>
        call(async () => {
          // A round: refused entries go again; reachable, every entry of this device is sent.
          if (reachable) {
            for (let i = 0; i < entries.length; i++) if (entries[i]!.mine) entries[i] = { ...entries[i]!, sent: true };
            status = { ...status, pendingEntries: 0, refusedEntries: 0, pendingBlobs: 0, lastSync: now(), lastError: null };
          } else status = { ...status, lastError: UNREACHABLE_WORDS };
          events.dispatchEvent(new CustomEvent<AppletSyncDetail>(APPLET_SYNC_EVENT, { detail: { ...status, pulled: 0 } }));
          return { ...status };
        }),
    },

    ...(outside !== null ? { connections: outside.connections } : {}),
    outsidePassed: outside?.passed ?? [],
    setOutsideReachable: (on: boolean) => outside?.setReachable(on),
    openStreams: () => outside?.open() ?? 0,
    setReachable(on: boolean) {
      reachable = on;
    },
    setSync(change: Partial<AppletSyncStatus>, pulled = 0) {
      status = { ...status, ...change };
      events.dispatchEvent(new CustomEvent<AppletSyncDetail>(APPLET_SYNC_EVENT, { detail: { ...status, pulled } }));
    },
    pull(list) {
      for (const e of list) {
        if (entries.some((x) => x.id === e.id)) continue;
        entries.push({ ...e, payload: overJson(e.payload) as AppletJson, order: entries.length + 1, mine: false, sent: true });
      }
    },
  };
}

// ---- connections ------------------------------------------------------------------------------------

const CONNECTION_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** Zephium's plain path check (calls.rs is_plain_path), for a path relative to a connection's base. */
function plainRelativePath(path: string): boolean {
  const plain = [...path].every((c) => /^[A-Za-z0-9]$/.test(c) || "-._~!$&'()*+,;=:@/?%".includes(c));
  const route = (path.split("?")[0] ?? "").toLowerCase();
  return plain && byteLength(path) <= MAX_API_PATH && !path.includes("..") && !path.includes("//") && !["%2e", "%2f", "%5c"].some((e) => route.includes(e));
}

/** connections.request's checks, in connections.rs parse_request's order; the words of the first that fails. */
export function outsideRequestProblem(a: Record<string, unknown>): string | null {
  const OP = "connections.request";
  if (typeof a.connection !== "string" || !CONNECTION_NAME.test(a.connection)) return OP + ": connection must be the name of a connection";
  if (typeof a.method !== "string" || !(APPLET_METHODS as readonly string[]).includes(a.method.toUpperCase())) return OP + ": method must be GET, HEAD, POST, PUT or DELETE";
  const raw = typeof a.path === "string" ? a.path : "";
  const path = raw.startsWith("/") ? raw.slice(1) : raw;
  const first = path.split(/[/?]/)[0] ?? "";
  if (path === "" || path.startsWith("/") || first.includes(":") || !plainRelativePath(path)) return OP + ": path must be a plain relative API path, such as chat/completions";
  for (const [n, v] of Object.entries((a.headers ?? {}) as Record<string, string>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    const name = n.toLowerCase();
    if (name === "authorization" || name === "proxy-authorization" || name === "cookie" || name.startsWith("x-zs-")) return OP + ": the header " + name + " is set by Zephium";
    if (!CONNECTION_PAGE_HEADERS.includes(name)) return OP + ": the header " + name + " is not allowed";
    if (byteLength(v) > 256 || !/^[\x20-\x7e]*$/.test(v)) return OP + ": the header " + name + " is not plain";
  }
  return null;
}

/** One usage object's counts (BRIDGE.md, "Daily caps"): its total_tokens, or its input, cache input and output tokens; at the top, in response or in message. */
function usageCounts(v: unknown): { total: number | null; input: number; output: number } | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as { usage?: unknown; response?: { usage?: unknown }; message?: { usage?: unknown } };
  const u = [r.usage, r.response?.usage, r.message?.usage].find((x) => typeof x === "object" && x !== null) as Record<string, unknown> | undefined;
  if (u === undefined) return null;
  const n = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : 0);
  const total = typeof u.total_tokens === "number" && Number.isFinite(u.total_tokens) ? u.total_tokens : null;
  return { total, input: n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens), output: n(u.output_tokens) };
}

/**
 * The tokens an answer adds: a whole JSON answer's usage; for a stream, of the data lines that carry
 * one, the last total, or else the largest input and output counts seen added. 0 with no usage.
 */
export function answerTokens(text: string, stream: boolean): number {
  const read = (s: string): ReturnType<typeof usageCounts> => {
    try {
      return usageCounts(JSON.parse(s));
    } catch {
      return null;
    }
  };
  if (!stream) {
    const c = read(text);
    return c === null ? 0 : (c.total ?? c.input + c.output);
  }
  let total: number | null = null;
  let input = 0;
  let output = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (!line.startsWith("data:")) continue;
    const c = read(line.slice(5).trim());
    if (c === null) continue;
    if (c.total !== null) total = c.total;
    input = Math.max(input, c.input);
    output = Math.max(output, c.output);
  }
  return total ?? input + output;
}

function makeConnections(
  options: FakeConnectionsOptions | undefined,
  events: EventTarget,
  call: <T>(work: () => Promise<T>) => Promise<T>,
  now: () => number,
): { connections: NonNullable<AppletHost["connections"]>; passed: OutsideSeen[]; setReachable(on: boolean): void; open(): number } | null {
  if (options === undefined) return null;
  if (options.list.length > MAX_CONNECTIONS) throw new Error("an applet can have at most " + MAX_CONNECTIONS + " connections");
  const passed: OutsideSeen[] = [];
  const split = options.split ?? awkwardParts;
  let reachable = true;
  let atOnce = 0;
  let whole = 0;
  let nextId = 1;
  const streams = new Map<number, { cancelled: boolean; ended: boolean }>();
  const used = new Map<string, { day: string; tokens: number; requests: number }>();
  const dayOf = (ms: number): string => new Date(ms).toDateString();
  const usageOf = (name: string) => {
    const u = used.get(name);
    const today = dayOf(now());
    if (u === undefined || u.day !== today) {
      const fresh = { day: today, tokens: 0, requests: 0 };
      used.set(name, fresh);
      return fresh;
    }
    return u;
  };
  const tokenCapOf = (c: FakeConnection): number => c.tokenCap ?? DEFAULT_TOKEN_CAP;
  const requestCapOf = (c: FakeConnection): number => c.requestCap ?? DEFAULT_REQUEST_CAP;
  const emit = (detail: AppletStreamDetail): void => void events.dispatchEvent(new CustomEvent(APPLET_STREAM_EVENT, { detail }));
  const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  const connections: NonNullable<AppletHost["connections"]> = {
    list: () => call(async () => [...options.list].sort((a, b) => (a.name < b.name ? -1 : 1)).map((c) => {
      const u = new URL(c.base);
      return { name: c.name, host: u.port !== "" && u.port !== "443" ? u.hostname + ":" + u.port : u.hostname };
    })),

    cancel: (streamId) =>
      call(async () => {
        const s = typeof streamId === "number" ? streams.get(streamId) : undefined;
        if (s === undefined || s.ended || s.cancelled) return false;
        s.cancelled = true;
        return true;
      }),

    ...(options.usage === false
      ? {}
      : {
          usage: (name: string) =>
            call(async (): Promise<AppletConnectionUsage> => {
              if (typeof name !== "string" || !CONNECTION_NAME.test(name)) throw new AppletRuleError("connections.usage: connection must be the name of a connection");
              const c = options.list.find((x) => x.name === name);
              if (c === undefined) throw new AppletRuleError("connections.usage: no connection is named " + name);
              const u = usageOf(name);
              const midnight = new Date(now());
              midnight.setHours(24, 0, 0, 0);
              return { tokensToday: u.tokens, requestsToday: u.requests, tokenCap: tokenCapOf(c), requestCap: requestCapOf(c), resetsAt: midnight.getTime() };
            }),
        }),

    request: (r) =>
      call(async () => {
        const wire = r !== null && typeof r === "object" && isBytes(r.body) ? { ...r, body: undefined, bodyBase64: b64(await bytesOf(r.body)) } : r;
        const a = argsOf(overJson(wire), ["connection", "method", "path"], ["headers", "body", "bodyBase64", "stream", "binary"]);
        if (typeof a.connection !== "string" || typeof a.method !== "string" || typeof a.path !== "string") throw new AppletRuleError("bad arguments: connection, method and path must be text");
        const headersIn = a.headers ?? {};
        if (typeof headersIn !== "object" || headersIn === null || Array.isArray(headersIn) || Object.values(headersIn).some((v) => typeof v !== "string")) throw new AppletRuleError("bad arguments: headers must map text to text");
        if (a.body !== undefined && a.body !== null && typeof a.body !== "string") throw new AppletRuleError("bad arguments: body must be text");
        if (a.stream !== undefined && typeof a.stream !== "boolean") throw new AppletRuleError("bad arguments: stream must be true or false");
        if (a.binary !== undefined && typeof a.binary !== "boolean") throw new AppletRuleError("bad arguments: binary must be true or false");
        const problem = outsideRequestProblem(a);
        if (problem !== null) throw new AppletRuleError(problem);
        let body: Uint8Array;
        if (typeof a.body === "string" && typeof a.bodyBase64 === "string") throw new AppletRuleError("connections.request: give body or bodyBase64, not both");
        if (typeof a.bodyBase64 === "string") {
          if (a.bodyBase64.length > Math.ceil(MAX_REQUEST_BODY / 3) * 4) throw new AppletRuleError("connections.request: the body is larger than 13 MB");
          try {
            body = unb64(a.bodyBase64);
          } catch {
            throw new AppletRuleError("connections.request: bodyBase64 does not read");
          }
        } else body = encoder.encode(typeof a.body === "string" ? a.body : "");
        if (body.length > MAX_REQUEST_BODY) throw new AppletRuleError("connections.request: the body is larger than 13 MB");
        const c = options.list.find((x) => x.name === a.connection);
        if (c === undefined) throw new AppletRuleError("connections.request: no connection is named " + a.connection);
        if (c.key === undefined || c.key === "") throw new AppletRuleError("connections.request: the key of " + c.name + " is missing; set it again in Settings");
        const stream = a.stream === true;
        const binary = a.binary === true;
        if (atOnce >= MAX_OUTSIDE_AT_ONCE) throw new AppletRuleError("too many outside requests; try again shortly");
        if (stream && [...streams.values()].filter((s) => !s.ended).length >= MAX_STREAMS) throw new AppletRuleError("too many streams are open; try again shortly");
        if (!stream && whole >= MAX_OUTSIDE_WHOLE) throw new AppletRuleError(BUSY_WORDS);
        const u = usageOf(c.name);
        if (tokenCapOf(c) > 0 && u.tokens >= tokenCapOf(c)) throw new AppletRuleError(TOKEN_CAP_WORDS);
        if (requestCapOf(c) > 0 && u.requests >= requestCapOf(c)) throw new AppletRuleError(REQUEST_CAP_WORDS);
        // Counted when admitted, before it is sent; a count that cannot be written sends nothing.
        if (options.usageUnsaved === true) throw new AppletRuleError(USAGE_UNSAVED_WORDS);
        u.requests += 1;
        const headers: Record<string, string> = {};
        for (const [n, v] of Object.entries(headersIn as Record<string, string>)) headers[n.toLowerCase()] = v;
        headers.authorization = "Bearer " + c.key;
        const path = a.path.startsWith("/") ? a.path.slice(1) : a.path;
        const seen: OutsideSeen = { connection: c.name, url: c.base.replace(/\/$/, "") + "/" + path, method: a.method.toUpperCase(), headers, body, stream };
        atOnce++;
        if (!stream) whole++;
        let res: Response;
        try {
          if (!reachable) throw new AppletRuleError(OUTSIDE_UNREACHABLE);
          passed.push(seen);
          try {
            res = await options.outside(seen);
          } catch {
            throw new AppletRuleError(OUTSIDE_UNREACHABLE);
          }
        } finally {
          atOnce--;
          if (!stream) whole--;
        }
        const out: Record<string, string> = {};
        for (const name of CONNECTION_ANSWER_HEADERS) {
          const v = res.headers.get(name);
          if (v !== null) out[name] = v;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!stream) {
          if (bytes.length > MAX_API_ANSWER) throw new AppletRuleError("the connection's server sent an answer larger than allowed");
          let text: string | null = null;
          if (!binary) {
            try {
              text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } catch {
              text = null;
            }
          }
          u.tokens += answerTokens(text ?? "", false);
          return text !== null ? { status: res.status, headers: out, body: text } : { status: res.status, headers: out, body: "", bodyBase64: b64(bytes) };
        }
        const id = nextId++;
        const state = { cancelled: false, ended: false };
        streams.set(id, state);
        void (async () => {
          // Events come after the call settles, one part a turn.
          await turn();
          const end = (error?: string): void => {
            state.ended = true;
            emit(error === undefined ? { streamId: id, done: true } : { streamId: id, done: true, error });
          };
          if (binary) {
            for (let at = 0; at < bytes.length; at += MAX_STREAM_PART) {
              if (state.cancelled) return end(STREAM_CANCELLED_WORDS);
              emit({ streamId: id, done: false, chunkBase64: b64(bytes.subarray(at, at + MAX_STREAM_PART)) });
              await turn();
            }
            return state.cancelled ? end(STREAM_CANCELLED_WORDS) : end();
          }
          let text: string;
          try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          } catch {
            return end("the stream is not text; ask with binary: true");
          }
          // Tokens are read from the parts that passed: a stream cancelled before its usage counts as a request only.
          let passedText = "";
          const count = (): void => void (u.tokens += answerTokens(passedText, true));
          for (const part of split(text)) {
            if (state.cancelled) return (count(), end(STREAM_CANCELLED_WORDS));
            for (let at = 0; at < part.length; at += MAX_STREAM_PART) emit({ streamId: id, done: false, text: part.slice(at, at + MAX_STREAM_PART) });
            passedText += part;
            await turn();
          }
          count();
          return state.cancelled ? end(STREAM_CANCELLED_WORDS) : end();
        })();
        return { status: res.status, headers: out, streamId: id };
      }),
  };
  return { connections, passed, setReachable: (on) => void (reachable = on), open: () => [...streams.values()].filter((s) => !s.ended).length };
}
