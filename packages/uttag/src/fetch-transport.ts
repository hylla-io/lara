import { abortedError, causeText, ModelError } from "./errors.ts";
import type { Transport } from "./transport.ts";

export interface FetchTransportOptions {
  /** For example "https://openrouter.ai/api/v1"; the call's path is added after a "/". */
  readonly baseUrl: string;
  /** Read at each call, so the key is never stored here. */
  readonly apiKey: () => string | Promise<string>;
  readonly fetch?: typeof fetch;
  /**
   * The most milliseconds one request may take, from sending to the last byte of the reply.
   * Past it the call fails as unreachable. Also replaces Bun's own idle limit on the socket
   * (BUN_CONFIG_HTTP_IDLE_TIMEOUT, 5 minutes by default), which otherwise cuts a request
   * that waits more than 5 minutes for its first byte. Absent: no limit of this client's own,
   * and Bun's default idle limit holds.
   */
  readonly callTimeoutMs?: number;
  /**
   * How the key is sent: "bearer" (the default) as "authorization: Bearer <key>", the OpenAI-compatible way;
   * "x-api-key" as Anthropic's Messages API takes it (https://platform.claude.com/docs/en/api/versioning).
   */
  readonly auth?: "bearer" | "x-api-key";
}

/** A transport over fetch, with the key as a bearer token (or Anthropic's x-api-key): the server's way out. */
export function fetchTransport(options: FetchTransportOptions): Transport {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, "");
  const limitMs = options.callTimeoutMs;
  if (limitMs !== undefined && !(Number.isFinite(limitMs) && limitMs > 0)) throw new Error("openAiCompatible: callTimeoutMs must be a number above 0");

  return async (call) => {
    const url = `${base}/${call.path.replace(/^\/+/, "")}`;
    if (call.signal?.aborted) throw abortedError();
    const key = await options.apiKey();
    const { accept: _accept, ...headers } = call.headers;
    const init: BunFetchRequestInit = {
      method: "POST",
      headers: { ...headers, ...(options.auth === "x-api-key" ? { "x-api-key": key } : { authorization: `Bearer ${key}` }) },
      body: call.body,
    };
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopForwarding = (): void => {};
    if (limitMs !== undefined) {
      // One deadline for the whole request, the reply's body included; Bun's idle limit is set to it too.
      const controller = new AbortController();
      const forward = (): void => controller.abort();
      if (call.signal !== undefined) {
        call.signal.addEventListener("abort", forward, { once: true });
        stopForwarding = () => call.signal?.removeEventListener("abort", forward);
      }
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, limitMs);
      init.signal = controller.signal;
      init.timeout = limitMs;
    } else if (call.signal !== undefined) {
      init.signal = call.signal;
    }
    try {
      const res = await doFetch(url, init);
      const after = res.headers.get("retry-after");
      const retry = after !== null && after !== "" ? { retryAfter: after } : {};
      if (call.onText === undefined || res.body === null) return { status: res.status, body: await res.text(), ...retry };
      // Pieces as they come, for progress; the whole body is still returned.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let body = "";
      for (;;) {
        const { done, value } = await reader.read();
        const piece = done ? decoder.decode() : decoder.decode(value, { stream: true });
        if (piece !== "") {
          body += piece;
          call.onText(piece);
        }
        if (done) break;
      }
      return { status: res.status, body, ...retry };
    } catch (cause) {
      if (call.signal?.aborted) throw abortedError();
      if (timedOut) {
        throw new ModelError({ kind: "unreachable", message: `the call to ${url} ran past its limit of ${limitMs! / 1000} seconds`, detail: causeText(cause) });
      }
      throw new ModelError({ kind: "unreachable", message: `could not reach ${url}`, detail: causeText(cause) });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      stopForwarding();
    }
  };
}
