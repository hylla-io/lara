/**
 * Two small UploadTransports for the multipart shape: fetch with a key (on the Mac's server) and an
 * applet host's outside connection (Zephium's appletHost.connections.request, which takes a
 * Uint8Array body up to 13 MiB and adds the key itself).
 */
import type { ChatAnswer, UploadTransport } from "./transport.ts";

export interface FetchUploadOptions {
  readonly baseUrl: string;
  /** Read at each call; the key is never stored here. */
  readonly apiKey: () => string | Promise<string>;
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export function fetchUpload(options: FetchUploadOptions): UploadTransport {
  const base = options.baseUrl.replace(/\/+$/u, "");
  const doFetch = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  return async (call): Promise<ChatAnswer> => {
    const key = await options.apiKey();
    const res = await doFetch(base + "/" + call.path.replace(/^\/+/u, ""), {
      method: "POST",
      headers: { ...call.headers, authorization: "Bearer " + key },
      body: call.body as BodyInit,
      ...(call.signal !== undefined ? { signal: call.signal } : {}),
    });
    const after = res.headers.get("retry-after");
    return { status: res.status, body: await res.text(), ...(after !== null && after !== "" ? { retryAfter: after } : {}) };
  };
}

/** The part of appletHost.connections an upload uses. */
export interface ConnectionUploadHost {
  request(r: {
    readonly connection: string;
    readonly method: "POST";
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
  }): Promise<{ readonly status: number; readonly body?: string; readonly bodyBase64?: string; readonly headers?: Readonly<Record<string, string>> }>;
}

/** The host's body limit (BRIDGE.md, connections.request: 13 MiB). */
export const CONNECTION_BODY_BYTES = 13 * 1024 * 1024;
/** Headers the host passes on that an upload sends; the rest are left out, as the host refuses them. */
const PASSED = ["content-type", "accept"];

export function connectionUpload(host: ConnectionUploadHost, connection: string): UploadTransport {
  return async (call): Promise<ChatAnswer> => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(call.headers)) if (PASSED.includes(k.toLowerCase())) headers[k.toLowerCase()] = v;
    const answer = await host.request({ connection, method: "POST", path: call.path.replace(/^\/+/u, ""), headers, body: call.body });
    let after: string | undefined;
    for (const [k, v] of Object.entries(answer.headers ?? {})) if (k.toLowerCase() === "retry-after" && v !== "") after = v;
    const body =
      typeof answer.bodyBase64 === "string" && answer.bodyBase64 !== ""
        ? new TextDecoder().decode(Uint8Array.from(atob(answer.bodyBase64), (c) => c.charCodeAt(0)))
        : (answer.body ?? "");
    return { status: answer.status, body, ...(after !== undefined ? { retryAfter: after } : {}) };
  };
}
