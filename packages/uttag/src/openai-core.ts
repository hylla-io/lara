import { toBase64 } from "./base64.ts";
import { isModelError, ModelError, parseRetryAfter, withRequests } from "./errors.ts";
import { jsonInstruction, parseAndCheck } from "./json.ts";
import { asRecord, numberOr } from "./record.ts";
import { createSseReader } from "./sse.ts";
import { checkedProviders } from "./allowed-providers.ts";
import type { Transport } from "./transport.ts";
import type { Message, Model, Request, Response } from "./types.ts";

/**
 * The OpenAI-compatible Chat Completions client over any transport (transport.ts): it builds the
 * body, sends it through the transport, and reads the reply. It holds no key and no address, so
 * it runs on a server (fetch with a key) and in an applet page (the host's outside connection)
 * the same way. Browser-safe: no Node or Bun API.
 */
export interface OpenAiChatOptions {
  readonly transport: Transport;
  readonly model: string;
  /**
   * OpenRouter only: restricts routing to exactly these provider slugs.
   * Sent as provider: { only, allow_fallbacks: false }.
   */
  readonly allowedProviders?: readonly string[];
  /**
   * OpenRouter only: tries these provider slugs in this order and no other.
   * Sent as provider: { order, allow_fallbacks: false }. With allowedProviders too, both are sent.
   */
  readonly providerOrder?: readonly string[];
  /** Extra headers for every request, such as x-title. */
  readonly headers?: Readonly<Record<string, string>>;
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
   * The endpoint is OpenRouter: the provider lists are checked against Lära's allowed list
   * (allowed-providers.ts) at each call, a list naming another provider is refused before
   * anything is sent, and a call with no list is kept to the allowed ones.
   */
  readonly openRouter?: boolean;
}

/** A Model over an OpenAI-compatible Chat Completions endpoint, through the given transport. */
export function openAiChat(options: OpenAiChatOptions): Model {
  const mode = options.structuredOutput ?? "auto";
  const stream = options.stream === true;

  async function send(request: Request, native: boolean, routed: OpenAiChatOptions): Promise<{ status: number; body: string; retryAfter?: string }> {
    // Each piece of the answer's text as it arrives, for a page that shows progress; the reply is still read whole.
    const delta = stream && request.onDelta !== undefined ? deltaReader(request.onDelta) : undefined;
    return options.transport({
      path: "chat/completions",
      headers: { ...options.headers, "content-type": "application/json", ...(stream ? { accept: "text/event-stream" } : {}) },
      body: JSON.stringify(buildBody(routed, request, native)),
      stream,
      ...(delta !== undefined ? { onText: delta } : {}),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
    });
  }

  return {
    id: options.model,
    maxRequests(request) {
      return request.json !== undefined && mode === "auto" ? 2 : 1;
    },
    async complete(request) {
      const native = request.json !== undefined && mode !== "prompt";
      // Checked before anything is sent; a refusal reaches no provider.
      const routed: OpenAiChatOptions = options.openRouter === true ? { ...options, ...checkedProviders(options, "chat") } : options;
      let sent = 0;
      try {
        sent += 1;
        let reply = await send(request, native, routed);
        if (native && mode === "auto" && refusedStructuredOutput(reply)) {
          sent += 1;
          reply = await send(request, false, routed);
        }
        if (reply.status < 200 || reply.status > 299) {
          const retryAfterMs = parseRetryAfter(reply.retryAfter);
          throw new ModelError({
            kind: "provider-error",
            status: reply.status,
            message: `the endpoint answered ${reply.status}`,
            detail: reply.body,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          });
        }
        const response = readReply(stream ? streamedBody(reply.body) : reply.body, request, options.model);
        return sent === 1 ? response : { ...response, usage: { ...response.usage, requests: sent } };
      } catch (error) {
        throw isModelError(error) ? withRequests(error, sent) : error;
      }
    },
  };
}

/** Reads the pieces of a stream as they come and hands on each delta's text; a piece that does not read is skipped. */
function deltaReader(onDelta: (text: string) => void): (piece: string) => void {
  const sse = createSseReader();
  return (piece) => {
    for (const data of sse.push(piece)) {
      if (data.trim() === "[DONE]") continue;
      try {
        const root = asRecord(JSON.parse(data));
        const choice = asRecord(Array.isArray(root?.choices) ? root.choices[0] : undefined);
        const text = asRecord(choice?.delta)?.content;
        if (typeof text === "string" && text !== "") onDelta(text);
      } catch {
        // The whole body is read again at the end; a bad chunk fails there.
      }
    }
  };
}

export function buildBody(
  options: Pick<OpenAiChatOptions, "model" | "allowedProviders" | "providerOrder" | "sendTemperature" | "stream" | "streamUsage">,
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
  if (options.allowedProviders !== undefined || options.providerOrder !== undefined) {
    body.provider = {
      ...(options.providerOrder !== undefined ? { order: [...options.providerOrder] } : {}),
      ...(options.allowedProviders !== undefined ? { only: [...options.allowedProviders] } : {}),
      allow_fallbacks: false,
    };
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
  if (!body.split(/\r\n|\r|\n/u).some((l) => l.startsWith("data:"))) return body;
  const sse = createSseReader();
  const events = [...sse.push(body), ...sse.end()];
  let text = "";
  let refusal = "";
  let model: unknown;
  let provider: unknown;
  let usage: unknown;
  let chunks = 0;
  for (const event of events) {
    const data = event.trim();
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
