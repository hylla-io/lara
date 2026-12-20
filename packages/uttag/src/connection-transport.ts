import { abortedError, ModelError } from "./errors.ts";
import type { ChatCall, ChatAnswer, Transport } from "./transport.ts";

/**
 * A transport through an applet host's outside connection (Zephium's appletHost.connections,
 * crates/zephium-applet/src/BRIDGE.md, "connections"): the host holds the key and adds it, so
 * the page never sees it. Only the headers the host takes are passed; the rest are left out, as
 * the host would refuse the call. A streamed answer comes as "applet-stream" events whose parts
 * do not follow server-sent event boundaries; they are joined here in order and the client reads
 * the events (sse.ts). A cancelled call (the signal) cancels the stream.
 *
 * The host's refusals are fixed words of the host's own, never request text, and become the
 * message of a ModelError: a daily cap of the connection is "refused-by-limits", a stream the page
 * or the host ended is "aborted", anything else "unreachable".
 */

/** The headers the host passes (BRIDGE.md: content-type, accept, openai-organization, openai-project, openai-beta, http-referer, x-title). */
export const CONNECTION_HEADERS: readonly string[] = ["content-type", "accept", "openai-organization", "openai-project", "openai-beta", "http-referer", "x-title"];
/** The event that carries a streamed answer's parts. */
export const STREAM_EVENT = "applet-stream";
/** The words a cancelled stream ends with. */
export const STREAM_CANCELLED = "the stream was cancelled";

/** The part of appletHost.connections this transport uses. */
export interface ConnectionHost {
  request(r: {
    readonly connection: string;
    readonly method: string;
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly stream?: boolean;
  }): Promise<{ readonly status: number; readonly body?: string; readonly bodyBase64?: string; readonly streamId?: number; readonly headers?: Readonly<Record<string, string>> }>;
  cancel(streamId: number): Promise<unknown>;
}

/** Where applet-stream events arrive (the page's window). */
export interface StreamEvents {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface ConnectionTransportOptions {
  readonly host: ConnectionHost;
  readonly events: StreamEvents;
  /** The connection's name, from connections.list(). */
  readonly connection: string;
}

type StreamDetail = { streamId?: unknown; text?: unknown; chunkBase64?: unknown; done?: unknown; error?: unknown };

const CAP_WORDS = /has used its tokens for today|has made its requests for today/u;
const GONE_WORDS = /^the stream was cancelled$|^the page has moved on$/u;

/** A host refusal as a ModelError; its words are the host's fixed text. */
export function hostError(error: unknown, signal: AbortSignal | undefined): ModelError {
  if (signal?.aborted) return abortedError();
  const words = error instanceof Error ? error.message : String(error);
  if (GONE_WORDS.test(words)) return abortedError();
  return new ModelError({ kind: CAP_WORDS.test(words) ? "refused-by-limits" : "unreachable", message: words.slice(0, 300) });
}

/** The Retry-After a host passed on (it passes retry-after among an answer's headers), as the answer carries it. */
function retryOf(answer: { readonly headers?: Readonly<Record<string, string>> }): { retryAfter?: string } {
  const h = answer.headers;
  if (h === undefined || h === null || typeof h !== "object") return {};
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === "retry-after" && typeof v === "string" && v !== "") return { retryAfter: v };
  return {};
}

function textOfBase64(b64: string): string {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function connectionTransport(options: ConnectionTransportOptions): Transport {
  const { host, events, connection } = options;
  return async (call: ChatCall): Promise<ChatAnswer> => {
    if (call.signal?.aborted) throw abortedError();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(call.headers)) if (CONNECTION_HEADERS.includes(k.toLowerCase())) headers[k.toLowerCase()] = v;
    const path = call.path.replace(/^\/+/, "");
    if (!call.stream) {
      let answer: Awaited<ReturnType<ConnectionHost["request"]>>;
      try {
        answer = await host.request({ connection, method: "POST", path, headers, body: call.body });
      } catch (e) {
        throw hostError(e, call.signal);
      }
      if (call.signal?.aborted) throw abortedError();
      return { status: answer.status, body: typeof answer.bodyBase64 === "string" && answer.bodyBase64 !== "" ? textOfBase64(answer.bodyBase64) : (answer.body ?? ""), ...retryOf(answer) };
    }

    // Events come only after the call settles; the listener is added first and keeps what comes
    // before the stream's id is known, so none is missed whatever the order of tasks.
    let id: number | null = null;
    const early: StreamDetail[] = [];
    let handle: ((d: StreamDetail) => void) | null = null;
    const listener = (event: Event): void => {
      const d = (event as Event & { detail?: unknown }).detail as StreamDetail | undefined;
      if (d === null || typeof d !== "object" || typeof d.streamId !== "number") return;
      if (id === null || handle === null) early.push(d);
      else if (d.streamId === id) handle(d);
    };
    events.addEventListener(STREAM_EVENT, listener);
    let head: Awaited<ReturnType<ConnectionHost["request"]>>;
    try {
      head = await host.request({ connection, method: "POST", path, headers, body: call.body, stream: true });
    } catch (e) {
      events.removeEventListener(STREAM_EVENT, listener);
      throw hostError(e, call.signal);
    }
    if (typeof head.streamId !== "number") {
      // A host that answered whole after all.
      events.removeEventListener(STREAM_EVENT, listener);
      return { status: head.status, body: head.body ?? "", ...retryOf(head) };
    }
    const streamId = head.streamId;
    id = streamId;
    return new Promise<ChatAnswer>((resolve, reject) => {
      let body = "";
      let settled = false;
      let cancelled = false;
      const stopAbort = (): void => call.signal?.removeEventListener("abort", onAbort);
      const finish = (outcome: () => void): void => {
        if (settled) return;
        settled = true;
        events.removeEventListener(STREAM_EVENT, listener);
        stopAbort();
        outcome();
      };
      function onAbort(): void {
        cancelled = true;
        void host.cancel(streamId).catch(() => undefined);
        // The host's own done event follows; the caller need not wait for it.
        finish(() => reject(abortedError()));
      }
      handle = (d) => {
        if (d.done === true) {
          if (typeof d.error === "string") {
            const words = d.error;
            finish(() => reject(cancelled || words === STREAM_CANCELLED ? abortedError() : new ModelError({ kind: "unreachable", message: words.slice(0, 300) })));
          } else finish(() => resolve({ status: head.status, body, ...retryOf(head) }));
          return;
        }
        if (typeof d.text === "string" && d.text !== "") {
          body += d.text;
          call.onText?.(d.text);
        }
      };
      for (const d of early.splice(0)) if (d.streamId === streamId) handle(d);
      if (settled) return;
      if (call.signal?.aborted) onAbort();
      else call.signal?.addEventListener("abort", onAbort, { once: true });
    });
  };
}
