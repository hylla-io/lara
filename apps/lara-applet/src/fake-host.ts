/**
 * A fake appletHost for tests, keeping the stated rules: it refuses a request outside /api/ or
 * with a method other than GET, POST, PUT or DELETE,
 * drops headers other than content-type and accept, and hands back a redirect without following
 * it. The server is a function the test gives; nothing reaches a network.
 */
import { sha256Hex } from "lara-delat";
import {
  APPLET_API_PREFIX,
  APPLET_SYNC_EVENT,
  type AppletHost,
  type AppletJson,
  type AppletMethod,
  type AppletLogEntry,
  type AppletRequestInit,
  type AppletSyncStatus,
  PASSED_HEADERS,
} from "./host.ts";

/** What the fake passes to the server: a request already cut down by the rules. */
export interface PassedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array | null;
}

export type FakeServer = (request: PassedRequest) => Promise<Response> | Response;

export class AppletRuleError extends Error {
  override readonly name = "AppletRuleError";
}

export interface FakeHost extends AppletHost {
  /** Every request the server saw, in order. */
  readonly passed: readonly PassedRequest[];
  /** Header names the fake dropped, lower case, in order. */
  readonly dropped: readonly string[];
  /** Sets the sync state and dispatches "applet-sync" on the target. */
  setSync(status: AppletSyncStatus): void;
}

/** The only methods a request may use. */
export const ALLOWED_METHODS: readonly AppletMethod[] = ["GET", "POST", "PUT", "DELETE"];

/** C0 controls, DEL and the C1 controls. */
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

/**
 * Why a path may not be requested, or null when it stays under /api/. The path part is decoded
 * once; neither the path as written nor its decoded form may hold a control character (NUL and
 * line breaks included), a backslash, a fragment, an empty part or a . or .. part, and the decoded
 * form may hold no percent escape, so no second decoding by a server can make one.
 */
export function requestPathProblem(path: string): string | null {
  if (!path.startsWith(APPLET_API_PREFIX)) return "a request must go to a path under /api/ (it was " + JSON.stringify(path) + ")";
  if (CONTROL.test(path)) return "a request path may not hold a control character";
  if (/[\\#]/.test(path)) return "a request path may not hold a backslash or a fragment";
  const pathname = path.replace(/\?.*$/, "");
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return "a request path must be properly percent-encoded";
  }
  if (CONTROL.test(decoded)) return "a request path may not hold a control character, encoded or not";
  if (decoded.includes("\\")) return "a request path may not hold a backslash, encoded or not";
  if (/%[0-9A-Fa-f]{2}/.test(decoded)) return "a request path may not be encoded twice";
  // A dot part, encoded or not, could climb out of /api/ once the server resolves it.
  if (decoded.split("/").some((p) => p === "." || p === "..")) return "a request path may not hold . or .. parts";
  if (pathname.includes("//") || decoded.includes("//")) return "a request path may not hold an empty part";
  if (!decoded.startsWith(APPLET_API_PREFIX)) return "a request must go to a path under /api/, decoded too";
  return null;
}

/** Why a method may not be used, or null for GET, POST, PUT and DELETE. */
export function requestMethodProblem(method: string): string | null {
  return (ALLOWED_METHODS as readonly string[]).includes(method) ? null : "a request may use only GET, POST, PUT or DELETE (it was " + JSON.stringify(method) + ")";
}

export function createFakeHost(options: { server: FakeServer; events?: EventTarget; sync?: AppletSyncStatus }): FakeHost {
  const passed: PassedRequest[] = [];
  const dropped: string[] = [];
  const log: AppletLogEntry[] = [];
  const blobs = new Map<string, { bytes: Uint8Array; type: string }>();
  const kv = new Map<string, string>();
  let sync: AppletSyncStatus = options.sync ?? { state: "idle", pending: 0, lastSync: null };
  const events = options.events ?? new EventTarget();

  return {
    passed,
    dropped,
    async request(path: string, init: AppletRequestInit = {}): Promise<Response> {
      const why = requestPathProblem(path);
      if (why !== null) throw new AppletRuleError(why);
      const method = init.method ?? "GET";
      const badMethod = requestMethodProblem(method);
      if (badMethod !== null) throw new AppletRuleError(badMethod);
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(init.headers ?? {})) {
        const lower = name.toLowerCase();
        if (PASSED_HEADERS.includes(lower)) headers[lower] = value;
        else dropped.push(lower);
      }
      const body = init.body === undefined ? null : typeof init.body === "string" ? new TextEncoder().encode(init.body) : new Uint8Array(init.body);
      const req: PassedRequest = { method, path, headers, body };
      passed.push(req);
      // One call to the server, whatever it answers: a 3xx goes back to the page as it is.
      return options.server(req);
    },
    log: {
      async append(entry: AppletJson) {
        const seq = log.length + 1;
        log.push({ seq, entry: JSON.parse(JSON.stringify(entry)) as AppletJson });
        return { seq };
      },
      async since(seq: number, limit = 500) {
        return log.filter((e) => e.seq > seq).slice(0, Math.max(0, limit));
      },
    },
    blobs: {
      async put(bytes: Uint8Array, type: string) {
        const copy = new Uint8Array(bytes);
        const sha256 = await sha256Hex(copy);
        blobs.set(sha256, { bytes: copy, type });
        return { sha256 };
      },
      async get(sha256: string) {
        const b = blobs.get(sha256);
        return b === undefined ? null : { bytes: new Uint8Array(b.bytes), type: b.type };
      },
    },
    kv: {
      async get(key: string) {
        return kv.get(key) ?? null;
      },
      async set(key: string, value: string) {
        kv.set(key, value);
      },
      async delete(key: string) {
        kv.delete(key);
      },
    },
    sync: {
      async status() {
        return sync;
      },
    },
    setSync(status: AppletSyncStatus) {
      sync = status;
      events.dispatchEvent(new CustomEvent(APPLET_SYNC_EVENT, { detail: status }));
    },
  };
}
