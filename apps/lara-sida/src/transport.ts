/**
 * The page's one way to its server. In a browser (Safari at the Tailscale address) it is fetch,
 * with exactly the arguments the page gave. Inside Zephium, where window.appletHost has request
 * (the door exists only in an applet://<name>/ main frame), the call goes through
 * appletHost.request and its answer comes back as a standard Response, so the callers stay the same.
 *
 * Through the host:
 * - only content-type and accept go; Zephium refuses a call with any other header, so the rest
 *   are left out here (zephium-mobile applet/calls.rs:174, 207-211);
 * - the body is text; a binary answer comes as bodyBase64 in the newest Zephium (calls.rs
 *   answer_json) and is read as bytes here; an older Zephium refuses it ("the server's answer is
 *   not text"), which reads as 502;
 * - a host failure becomes what the pages already handle: a failure to reach the Mac rejects like
 *   fetch does (status null in dom.ts), a refusal of the call itself answers 400, a busy host 503,
 *   an answer the host could not carry 502;
 * - the call gives up after 70 seconds (the host's own limit is 60, calls.rs:53).
 *
 * macReachable() says what the last request or sync round showed, so a page can say one calm
 * line (NEEDS_MAC) instead of waiting.
 */

import { deviceModelsHeaders, deviceModelsPath, LOCAL_KEY } from "./models-data.ts";
import { deviceKeep } from "./device-keep.ts";
import { pageWork } from "./busy.ts";
import { ACCEPT_FORMAT, HEADER_FORMAT, OLDER_WORDS } from "lara-delat";
import { type NewerNotes, newerNotes } from "./newer-notes.ts";

/** The line a page shows when it needs the Mac and the Mac does not answer. */
export const NEEDS_MAC = "This needs the Mac. It is not reachable right now.";
/** Longer than the host's own 60 s, so the host's words come first. */
export const APPLET_TIMEOUT_MS = 70_000;
/** The headers Zephium takes. */
const PASSED = ["content-type", "accept"];
/** Zephium's words for a server it could not reach (applet/net.rs:62-72). */
const UNREACHABLE = [/cannot be reached/, /secure connection/, /took too long/, /connection to the applet's server broke/];

export type Method = "GET" | "HEAD" | "POST" | "PUT" | "DELETE";

export interface SendInit {
  readonly method?: Method;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Kept for fetch; the host has no cache. */
  readonly cache?: RequestCache;
  /** Kept for fetch; the host's request is native and outlives the page anyway. */
  readonly keepalive?: boolean;
  /** Gives up after this long. Through the host a call always does (APPLET_TIMEOUT_MS); in a browser only when it is given. */
  readonly timeoutMs?: number;
  /** Only through the host: ask for the answer as bytes (bodyBase64) even when it is text. */
  readonly binary?: boolean;
  /** Only in a browser: a multipart body (a recording); the host carries text only, so a page inside Zephium sends JSON instead. */
  readonly form?: FormData;
}

/** The part of appletHost this file uses (the whole contract: apps/lara-applet/src/host.ts). */
export interface HostRequester {
  request(r: { method: string; path: string; headers?: Record<string, string>; body?: string; binary?: boolean }): Promise<{ status: number; headers?: Record<string, string>; body?: string; bodyBase64?: string }>;
  readonly sync?: { status(): Promise<{ lastError?: string | null; lastSync?: number | null }> };
}

/**
 * The page's server on the device (applet-api.ts), asked first inside Zephium: an answer from the
 * board, or null when the path is the Mac's.
 */
export type LocalAnswer = (method: string, path: string, body: string | undefined) => Promise<Response | null>;

export interface TransportDeps {
  /** The host, looked for at each call; null in a browser. */
  readonly host: () => HostRequester | null;
  /** The local answers, looked for at each call inside Zephium; never asked in a browser. */
  readonly local?: () => LocalAnswer | null;
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  /** Headers this device adds to its own requests in a browser: the model choices it keeps for itself (models-data.ts). */
  readonly deviceHeaders?: (path: string) => Readonly<Record<string, string>> | null;
  /**
   * The path a request through the host goes to: the same choices as a query field, since the host sends no other
   * header (models-data.ts deviceModelsPath). Only for the Mac: the page's own local answers see the path as given.
   */
  readonly devicePath?: (path: string) => Promise<string>;
  /**
   * The form of the notes this Lära knows, said in the Accept header of what it sends to the Mac's /api/, and what to do
   * with the form the Mac says (newer-notes.ts). Once notes in a newer form were met, no write is sent.
   */
  readonly form?: { readonly accept: string; readonly notes: NewerNotes };
}

export interface Transport {
  send(path: string, init?: SendInit): Promise<Response>;
  inApplet(): boolean;
  /** true or false from the last request or sync round inside Zephium; null when not known (and always in a browser). */
  macReachable(): boolean | null;
  /** Called when macReachable changes; returns a function that stops it. */
  onMacChange(fn: (reachable: boolean | null) => void): () => void;
  /** Reads a sync status or an applet-sync event's detail. */
  noteSync(status: { lastError?: string | null; lastSync?: number | null } | null | undefined): void;
}

/** The host of a scope when it has the door (request), else null. An https page in Zephium has appletHost without it. */
export function hostOf(scope: unknown): HostRequester | null {
  const h = (scope as { appletHost?: { request?: unknown } } | null | undefined)?.appletHost;
  return typeof h === "object" && h !== null && typeof h.request === "function" ? (h as HostRequester) : null;
}

/** What a host refusal means for the page. */
export function readHostError(message: string): { kind: "unreachable" } | { kind: "answer"; status: number; code: string } | { kind: "other" } {
  if (UNREACHABLE.some((r) => r.test(message))) return { kind: "unreachable" };
  if (/^request: |^bad arguments/.test(message)) return { kind: "answer", status: 400, code: "applet-refused" };
  if (/^too many /.test(message)) return { kind: "answer", status: 503, code: "applet-busy" };
  if (/not text|larger than allowed|cannot read/.test(message)) return { kind: "answer", status: 502, code: "applet-answer" };
  return { kind: "other" };
}

function decodeBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

function jsonAnswer(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: code, message }), { status, headers: { "Content-Type": "application/json" } });
}

export function createTransport(deps: TransportDeps): Transport {
  let reachable: boolean | null = null;
  const listeners = new Set<(r: boolean | null) => void>();
  let asked = false;
  const set = (r: boolean | null): void => {
    if (r === reachable) return;
    reachable = r;
    for (const l of listeners) l(r);
  };
  const noteSync: Transport["noteSync"] = (s) => {
    if (!s) return;
    if (typeof s.lastError === "string" && UNREACHABLE.some((r) => r.test(s.lastError as string))) set(false);
    else if (s.lastError == null && typeof s.lastSync === "number") set(true);
  };
  /** Once, the host's last sync round says how the Mac was. */
  const askSync = (host: HostRequester): void => {
    if (asked || host.sync === undefined) return;
    asked = true;
    host.sync.status().then(
      (s) => {
        if (reachable === null) noteSync(s);
      },
      () => undefined,
    );
  };

  const viaHost = async (host: HostRequester, path: string, init: SendInit): Promise<Response> => {
    if (init.form !== undefined) return jsonAnswer(400, "applet-refused", "a form cannot go through the host");
    askSync(host);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) if (PASSED.includes(k.toLowerCase())) headers[k.toLowerCase()] = v;
    // Every call says it: the Mac notes it for the device, since the host has no word for it in a sync round.
    if (deps.form !== undefined && path.startsWith("/api/")) headers.accept ??= deps.form.accept;
    const target = deps.devicePath === undefined ? path : await deps.devicePath(path).catch(() => path);
    const call = { method: (init.method ?? "GET").toUpperCase(), path: target, headers, ...(init.body !== undefined ? { body: init.body } : {}), ...(init.binary === true ? { binary: true } : {}) };
    let timer: unknown;
    const timeout = new Promise<never>((_, reject) => {
      timer = deps.setTimeout(() => reject(new Error("the applet's server took too long to answer")), init.timeoutMs ?? APPLET_TIMEOUT_MS);
    });
    let answer: Awaited<ReturnType<HostRequester["request"]>>;
    try {
      answer = await Promise.race([host.request(call), timeout]);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const read = readHostError(message);
      if (read.kind === "answer") return jsonAnswer(read.status, read.code, message);
      if (read.kind === "unreachable") set(false);
      // As fetch does when it cannot reach a server: the callers already read this as "no answer".
      throw new TypeError(message);
    } finally {
      deps.clearTimeout(timer);
    }
    set(true);
    const status = answer.status;
    if (!Number.isInteger(status) || status < 200 || status > 599) return jsonAnswer(502, "applet-answer", "the host gave status " + String(status));
    const body = NULL_BODY.has(status) ? null : typeof answer.bodyBase64 === "string" ? decodeBase64(answer.bodyBase64) : (answer.body ?? "");
    return new Response(body as BodyInit | null, { status, headers: answer.headers ?? {} });
  };

  const isRead = (init: SendInit): boolean => ["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());
  /** The form the Mac's answer names, taken in; the answer as it was. */
  const read = async (answer: Promise<Response>): Promise<Response> => {
    const res = await answer;
    const form = Number(res.headers?.get(HEADER_FORMAT) ?? Number.NaN);
    deps.form?.notes.note(Number.isSafeInteger(form) ? form : null);
    return res;
  };

  return {
    send(path, init = {}) {
      const host = deps.host();
      if (deps.form?.notes.met === true && path.startsWith("/api/") && !isRead(init)) return Promise.resolve(jsonAnswer(409, "older", OLDER_WORDS));
      if (host !== null) {
        const local = deps.local?.() ?? null;
        if (local === null) return viaHost(host, path, init);
        return local((init.method ?? "GET").toUpperCase(), path, init.body).then((answer) => answer ?? viaHost(host, path, init));
      }
      // A browser: fetch as the page asked; only this device's own model choices are added, when it keeps any.
      const { timeoutMs, binary: _b, form, ...own } = init;
      const rest: RequestInit = timeoutMs === undefined ? own : { ...own, signal: AbortSignal.timeout(timeoutMs) };
      const mine = deps.deviceHeaders?.(path) ?? null;
      const says = deps.form !== undefined && path.startsWith("/api/") && !isRead(init) ? { Accept: deps.form.accept } : null;
      const sent = mine === null && says === null ? rest : { ...rest, headers: { ...says, ...rest.headers, ...mine } };
      if (form !== undefined) return read(deps.fetch(path, { ...(sent as RequestInit), body: form }));
      return read(deps.fetch(path, Object.keys(sent).length === 0 ? undefined : (sent as RequestInit)));
    },
    inApplet: () => deps.host() !== null,
    macReachable: () => (deps.host() === null ? null : reachable),
    onMacChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    noteSync,
  };
}

let localAnswer: LocalAnswer | null = null;

const page = createTransport({
  host: () => hostOf(globalThis),
  local: () => localAnswer,
  // globalThis.LARA_APPLET_ONLY is set only by the applet pack's build (apps/lara-applet/src/lara-site.ts),
  // written in place so the build folds it: that bundle keeps no fetch here, and its network scan
  // sees every raw fetch left in the pages. Never set at run time. Each request marks the page busy while it is out
  // (busy.ts), so a test leaves the page only once its requests are answered.
  fetch: (path, init) => ((globalThis as { LARA_APPLET_ONLY?: boolean }).LARA_APPLET_ONLY === true ? Promise.reject(new TypeError("this bundle reaches its server only through appletHost")) : pageWork(init === undefined ? fetch(path) : fetch(path, init))),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  form: { accept: ACCEPT_FORMAT, notes: newerNotes },
  deviceHeaders: (path) => deviceModelsHeaders(path, () => deviceKeep.get(LOCAL_KEY)),
  // Inside ro the choices are in the host's kv, read once before the first request that could carry them.
  devicePath: async (path) => (path.startsWith("/api/") ? deviceModelsPath(path, (await deviceKeep.load(LOCAL_KEY), () => deviceKeep.get(LOCAL_KEY))) : path),
});

// A sync round's end tells how the Mac was (Zephium fires applet-sync on window).
if (typeof globalThis.addEventListener === "function") {
  globalThis.addEventListener("applet-sync", (e) => page.noteSync((e as CustomEvent<{ lastError?: string | null; lastSync?: number | null }>).detail));
}

/** The page's call to its server: fetch in a browser, appletHost.request inside Zephium. */
export const send = (path: string, init?: SendInit): Promise<Response> => page.send(path, init);
export const inApplet = (): boolean => page.inApplet();
/** Puts the page's server on the device in front of the host's request (applet-boot.ts, inside Zephium only). */
export function installLocal(answer: LocalAnswer | null): void {
  localAnswer = answer;
}
/** A sync status or round's end, read for macReachable. */
export const noteSync = (status: { lastError?: string | null; lastSync?: number | null } | null | undefined): void => page.noteSync(status);
export const macReachable = (): boolean | null => page.macReachable();
export const onMacChange = (fn: (reachable: boolean | null) => void): (() => void) => page.onMacChange(fn);

/** NEEDS_MAC inside Zephium when the Mac did not answer; otherwise the page's own words. */
export function needsMacWords(fallback: string): string {
  return page.inApplet() && page.macReachable() === false ? NEEDS_MAC : fallback;
}

/**
 * An address an <audio> or <img> can load for a server path. In a browser it is the path as it
 * is. Inside Zephium the bytes come through the host and are handed over as a blob: address, or
 * null while the host cannot carry a binary answer (or the Mac does not answer).
 */
export async function mediaSrc(path: string): Promise<string | null> {
  if (!page.inApplet() || !path.startsWith("/api/")) return path;
  try {
    const res = await page.send(path, { binary: true });
    if (!res.ok) return null;
    return URL.createObjectURL(await res.blob());
  } catch {
    return null;
  }
}
