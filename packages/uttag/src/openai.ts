import { toBase64 } from "./base64.ts";
import { abortedError, causeText, isModelError, ModelError, withRequests } from "./errors.ts";
import { jsonInstruction, parseAndCheck } from "./json.ts";
import { asRecord, numberOr } from "./record.ts";
import type { Message, Model, Request, Response } from "./types.ts";

export interface OpenAiCompatibleOptions {
  /** For example "https://openrouter.ai/api/v1"; "/chat/completions" is added. */
  readonly baseUrl: string;
  readonly model: string;
  /** Read at each call, so the key is never stored here. */
  readonly apiKey: () => string | Promise<string>;
  /**
   * OpenRouter only: restricts routing to exactly these provider slugs.
   * Sent as provider: { only, allow_fallbacks: false }.
   */
  readonly allowedProviders?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetch?: typeof fetch;
  /**
   * How to ask for structured output. "auto" (the default) sends response_format
   * and falls back to a prompt instruction when the endpoint refuses it.
   */
  readonly structuredOutput?: "auto" | "native" | "prompt";
  /**
   * Whether the endpoint takes a temperature; true when absent. false leaves the request's
   * temperature out, for an endpoint that refuses any but its own (SubQ Savant answers 400
   * "Unsupported value: 'temperature' must be 1." to temperature 0).
   */
  readonly sendTemperature?: boolean;
  /**
   * Ask for the answer as a stream of server-sent events ("stream": true) and put its text
   * together. A connection that carries bytes is not cut for being idle, which matters for a
   * reasoning model that thinks for minutes before its first word. Keep-alive comment lines
   * are skipped. An endpoint that answers with one JSON body anyway is read as before.
   */
  readonly stream?: boolean;
  /** With stream: also send stream_options.include_usage, so the last event carries the usage. True when absent. */
  readonly streamUsage?: boolean;
  /**
   * The most milliseconds one request may take, from sending to the last byte of the reply.
   * Past it the call fails as unreachable. Also replaces Bun's own idle limit on the socket
   * (BUN_CONFIG_HTTP_IDLE_TIMEOUT, 5 minutes by default), which otherwise cuts a request
   * that waits more than 5 minutes for its first byte. Absent: no limit of this client's own,
   * and Bun's default idle limit holds.
   */
  readonly callTimeoutMs?: number;
}

/** A Model over any OpenAI-compatible Chat Completions endpoint. */
export function openAiCompatible(options: OpenAiCompatibleOptions): Model {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const mode = options.structuredOutput ?? "auto";
  const limitMs = options.callTimeoutMs;
  if (limitMs !== undefined && !(Number.isFinite(limitMs) && limitMs > 0)) throw new Error("openAiCompatible: callTimeoutMs must be a number above 0");

  async function send(request: Request, native: boolean): Promise<{ status: number; body: string }> {
    if (request.signal?.aborted) throw abortedError();
    const key = await options.apiKey();
    const init: BunFetchRequestInit = {
      method: "POST",
      headers: { ...options.headers, "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(buildBody(options, request, native)),
    };
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopForwarding = (): void => {};
    if (limitMs !== undefined) {
      // One deadline for the whole request, the reply's body included; Bun's idle limit is set to it too.
      const controller = new AbortController();
      const forward = (): void => controller.abort();
      if (request.signal !== undefined) {
        request.signal.addEventListener("abort", forward, { once: true });
        stopForwarding = () => request.signal?.removeEventListener("abort", forward);
      }
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, limitMs);
      init.signal = controller.signal;
      init.timeout = limitMs;
    } else if (request.signal !== undefined) {
      init.signal = request.signal;
    }
    try {
      const res = await doFetch(url, init);
      return { status: res.status, body: await res.text() };
    } catch (cause) {
      if (request.signal?.aborted) throw abortedError();
      if (timedOut) {
        throw new ModelError({ kind: "unreachable", message: `the call to ${url} ran past its limit of ${limitMs! / 1000} seconds`, detail: causeText(cause) });
      }
      throw new ModelError({ kind: "unreachable", message: `could not reach ${url}`, detail: causeText(cause) });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      stopForwarding();
    }
  }

  return {
    id: options.model,
    maxRequests(request) {
      return request.json !== undefined && mode === "auto" ? 2 : 1;
    },
    async complete(request) {
      const native = request.json !== undefined && mode !== "prompt";
      let sent = 0;
      try {
        sent += 1;
        let reply = await send(request, native);
        if (native && mode === "auto" && refusedStructuredOutput(reply)) {
          sent += 1;
          reply = await send(request, false);
        }
        if (reply.status < 200 || reply.status > 299) {
          throw new ModelError({
            kind: "provider-error",
            status: reply.status,
            message: `the endpoint answered ${reply.status}`,
            detail: reply.body,
          });
        }
        const response = readReply(options.stream === true ? streamedBody(reply.body) : reply.body, request, options.model);
        return sent === 1 ? response : { ...response, usage: { ...response.usage, requests: sent } };
      } catch (error) {
        throw isModelError(error) ? withRequests(error, sent) : error;
      }
    },
  };
}

export function buildBody(
  options: Pick<OpenAiCompatibleOptions, "model" | "allowedProviders" | "sendTemperature" | "stream" | "streamUsage">,
  request: Request,
  native: boolean,
): Record<string, unknown> {
  const system = [request.system, request.json !== undefined && !native ? jsonInstruction(request.json.schema) : undefined]
    .filter((s): s is string => s !== undefined && s !== "")
    .join("\n\n");
  const messages: unknown[] = system === "" ? [] : [{ role: "system", content: system }];
  messages.push(...request.messages.map(toWire));
  const body: Record<string, unknown> = { model: options.model, messages };
  if (request.maxOutputTokens !== undefined) body.max_tokens = request.maxOutputTokens;
  if (request.temperature !== undefined && options.sendTemperature !== false) body.temperature = request.temperature;
  if (native && request.json !== undefined) {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: request.json.name ?? "response", strict: true, schema: request.json.schema },
    };
  }
  if (options.allowedProviders !== undefined) {
    body.provider = { only: [...options.allowedProviders], allow_fallbacks: false };
  }
  if (options.stream === true) {
    body.stream = true;
    if (options.streamUsage !== false) body.stream_options = { include_usage: true };
  }
  return body;
}

/**
 * A streamed reply (server-sent events, one "data:" line per chunk, "data: [DONE]" at the end)
 * put together as the JSON body of a reply that was not streamed, so one reader reads both.
 * Comment lines (": keep-alive"), blank lines and other fields are skipped. A body that is
 * not an event stream (an endpoint that ignored "stream") is returned as it came.
 */
export function streamedBody(body: string): string {
  const lines = body.split(/\r?\n/u);
  if (!lines.some((l) => l.startsWith("data:"))) return body;
  let text = "";
  let refusal = "";
  let model: unknown;
  let provider: unknown;
  let usage: unknown;
  let chunks = 0;
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "") continue;
    if (data === "[DONE]") break;
    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new ModelError({ kind: "bad-response", message: "a chunk of the streamed reply is not JSON", detail: body });
    }
    const root = asRecord(chunk);
    if (root?.error !== undefined) {
      throw new ModelError({ kind: "provider-error", message: "the endpoint sent an error inside the stream", detail: data });
    }
    chunks += 1;
    if (typeof root?.model === "string") model = root.model;
    if (typeof root?.provider === "string") provider = root.provider;
    if (asRecord(root?.usage) !== undefined) usage = root?.usage;
    const choice = asRecord(Array.isArray(root?.choices) ? root.choices[0] : undefined);
    const delta = asRecord(choice?.delta);
    if (typeof delta?.content === "string") text += delta.content;
    if (typeof delta?.refusal === "string") refusal += delta.refusal;
  }
  if (chunks === 0) throw new ModelError({ kind: "bad-response", message: "the streamed reply carried no chunk", detail: body });
  return JSON.stringify({
    ...(model !== undefined ? { model } : {}),
    ...(provider !== undefined ? { provider } : {}),
    choices: [{ message: { role: "assistant", content: text, ...(refusal !== "" ? { refusal } : {}) } }],
    ...(usage !== undefined ? { usage } : {}),
  });
}

function toWire(message: Message): unknown {
  return {
    role: message.role,
    content: message.parts.map((part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image_url", image_url: { url: `data:${part.mediaType};base64,${toBase64(part.data)}` } },
    ),
  };
}

function refusedStructuredOutput(reply: { status: number; body: string }): boolean {
  return (reply.status === 400 || reply.status === 422) && /response_format|json_schema|structured/i.test(reply.body);
}

function readReply(body: string, request: Request, configuredModel: string): Response {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    // The parser's message can quote the body, so it is kept only as detail.
    throw new ModelError({ kind: "bad-response", message: "the endpoint's reply is not JSON", detail: body });
  }
  const root = asRecord(data);
  const choice = asRecord(Array.isArray(root?.choices) ? root.choices[0] : undefined);
  const message = asRecord(choice?.message);
  if (message === undefined) {
    throw new ModelError({ kind: "bad-response", message: "the reply has no choices[0].message", detail: body });
  }
  if (typeof message.refusal === "string" && message.refusal !== "") {
    throw new ModelError({ kind: "bad-response", message: "the model refused", detail: message.refusal });
  }
  const text = contentText(message.content);
  const usage = asRecord(root?.usage);
  const cost = usage?.cost;
  const response: Response = {
    text,
    usage: {
      inputTokens: numberOr(usage?.prompt_tokens, 0),
      outputTokens: numberOr(usage?.completion_tokens, 0),
      ...(typeof cost === "number" ? { costUsd: cost } : {}),
    },
    model: typeof root?.model === "string" ? root.model : configuredModel,
    ...(typeof root?.provider === "string" ? { provider: root.provider } : {}),
    raw: data,
  };
  if (request.json === undefined) return response;
  return { ...response, json: parseAndCheck(text, request.json.schema) };
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => asRecord(p))
      .map((p) => (p?.type === "text" && typeof p.text === "string" ? p.text : ""))
      .join("");
  }
  if (content === null || content === undefined) return "";
  throw new ModelError({ kind: "bad-response", message: "the reply's content is neither text nor parts" });
}

