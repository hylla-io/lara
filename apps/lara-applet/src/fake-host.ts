/**
 * A fake appletHost for tests that answers as Zephium does, with Zephium's own refusal words
 * (crates/zephium-mobile/src/applet/calls.rs, store.rs, app/applet_host.rs). The server is a
 * function the test gives; nothing reaches a network. Not modelled: the native rate bucket
 * (calls.rs Bucket), blobs fetched from the server on a miss, the signature headers the newest
 * Zephium adds to a request (the server here sees only the page's headers), and connections.*.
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

export interface FakeHost extends AppletHost {
  /** Every request the server saw, in order. */
  readonly passed: readonly PassedRequest[];
  /** Every pencil call, in order. */
  readonly pencilCalls: readonly { readonly op: string; readonly args: readonly unknown[] }[];
  /** false: every request fails as when the Mac is off or Tailscale is down. */
  setReachable(on: boolean): void;
  /** Changes the sync status and fires applet-sync on the events target, as a round's end does. */
  setSync(change: Partial<AppletSyncStatus>, pulled?: number): void;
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
export function createFakeHost(options: { server: FakeServer; events?: EventTarget; device?: string; now?: () => number; name?: string; serverOrigin?: string; textOnly?: boolean }): FakeHost {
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
