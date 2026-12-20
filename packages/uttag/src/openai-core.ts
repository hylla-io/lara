import { toBase64 } from "./base64.ts";
import { type CallUsage, isModelError, ModelError, parseRetryAfter, withRequests } from "./errors.ts";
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
   * OpenRouter only: restricts routing to exactly these provider slugs. With openRouter, sent with the order
   * too (routingLists): provider: { order, only, allow_fallbacks: false }.
   */
  readonly allowedProviders?: readonly string[];
  /**
   * OpenRouter only: tries these provider slugs in this order and no other. With openRouter, sent as
   * provider: { order, only, allow_fallbacks: false }, one list standing for both when only one is given.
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
  /**
   * How a request's reasoning setting ("off", "on") is sent. "openrouter": OpenRouter's unified field,
   * reasoning: { enabled: false } or { enabled: true }. "none": never sent. Absent: "openrouter" for an
   * OpenRouter endpoint (openRouter true), else "none", since a plain OpenAI-compatible endpoint may refuse it.
   * "openai-effort": OpenAI's own Chat Completions field, reasoning_effort "none" for off and "medium" (the documented
   * default) for on; only for a model whose page lists "none" (https://developers.openai.com/api/docs/guides/reasoning).
   */
  readonly reasoningControl?: "openrouter" | "openai-effort" | "none";
  /**
   * The field the request's maxOutputTokens goes in: "max_tokens" (the default) or "max_completion_tokens", which
   * OpenAI's own endpoint takes (max_tokens is deprecated there and not taken by its reasoning models:
   * https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).
   */
  readonly maxTokensField?: "max_tokens" | "max_completion_tokens";
}

/**
 * OpenRouter's provider routing for a call with a provider list: the order it asks them in and the only ones it
 * may use, both sent, so it tries them in order and never leaves the list. One list given stands for both (every
 * list in Lära is kept in the order asked).
 */
export function routingLists(lists: { readonly allowedProviders?: readonly string[]; readonly providerOrder?: readonly string[] }): { allowedProviders?: readonly string[]; providerOrder?: readonly string[] } {
  const only = lists.allowedProviders ?? lists.providerOrder;
  const order = lists.providerOrder ?? lists.allowedProviders;
  return { ...(only !== undefined ? { allowedProviders: only } : {}), ...(order !== undefined ? { providerOrder: order } : {}) };
}

/** A Model over an OpenAI-compatible Chat Completions endpoint, through the given transport. */
export function openAiChat(options: OpenAiChatOptions): Model {
  const mode = options.structuredOutput ?? "auto";
  const stream = options.stream === true;
  const control = options.reasoningControl ?? (options.openRouter === true ? "openrouter" : "none");
  // Set once this endpoint refuses the reasoning field: it is never sent again by this client.
  let reasoningRefused = false;
  const sendsReasoning = (request: Request): boolean => (control === "openrouter" || control === "openai-effort") && request.reasoning !== undefined && !reasoningRefused;

  async function send(request: Request, native: boolean, routed: OpenAiChatOptions, reasoning: boolean): Promise<{ status: number; body: string; retryAfter?: string }> {
    // Each piece of the answer's text as it arrives, for a page that shows progress; the reply is still read whole.
    const delta = stream && request.onDelta !== undefined ? deltaReader(request.onDelta) : undefined;
    return options.transport({
      path: "chat/completions",
      headers: { ...options.headers, "content-type": "application/json", ...(stream ? { accept: "text/event-stream" } : {}) },
      body: JSON.stringify(buildBody(routed, request, native, reasoning)),
      stream,
      ...(delta !== undefined ? { onText: delta } : {}),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
    });
  }

  return {
    id: options.model,
    maxRequests(request) {
      return (request.json !== undefined && mode === "auto" ? 2 : 1) + (sendsReasoning(request) ? 1 : 0);
    },
    async complete(request) {
      const native = request.json !== undefined && mode !== "prompt";
      // Checked before anything is sent; a refusal reaches no provider.
      const routed: OpenAiChatOptions = options.openRouter === true ? { ...options, ...routingLists(checkedProviders(options, "chat")) } : options;
      let sent = 0;
      try {
        let asNative = native;
        let reasoning = sendsReasoning(request);
        sent += 1;
        let reply = await send(request, asNative, routed, reasoning);
        // At most one step back each: without the reasoning field (remembered), then without structured output.
        for (let step = 0; step < 2; step++) {
          if (reasoning && refusedReasoning(reply)) {
            reasoningRefused = true;
            reasoning = false;
          } else if (asNative && mode === "auto" && refusedStructuredOutput(reply)) asNative = false;
          else break;
          sent += 1;
          reply = await send(request, asNative, routed, reasoning);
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
  options: Pick<OpenAiChatOptions, "model" | "allowedProviders" | "providerOrder" | "sendTemperature" | "stream" | "streamUsage" | "reasoningControl" | "maxTokensField">,
  request: Request,
  native: boolean,
  /** Send the request's reasoning setting as OpenRouter's reasoning field. */
  reasoning = false,
): Record<string, unknown> {
  const system = [request.system, request.json !== undefined && !native ? jsonInstruction(request.json.schema) : undefined]
    .filter((s): s is string => s !== undefined && s !== "")
    .join("\n\n");
  const messages: unknown[] = system === "" ? [] : [{ role: "system", content: system }];
  messages.push(...request.messages.map(toWire));
  const body: Record<string, unknown> = { model: options.model, messages };
  if (request.maxOutputTokens !== undefined) body[options.maxTokensField ?? "max_tokens"] = request.maxOutputTokens;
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
  if (reasoning && request.reasoning !== undefined) {
    if (options.reasoningControl === "openai-effort") body.reasoning_effort = request.reasoning === "on" ? "medium" : "none";
    else body.reasoning = { enabled: request.reasoning === "on" };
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
  let finish: unknown;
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
    if (typeof choice?.finish_reason === "string") finish = choice.finish_reason;
    if (typeof delta?.content === "string") text += delta.content;
    if (typeof delta?.refusal === "string") refusal += delta.refusal;
  }
  if (chunks === 0) throw new ModelError({ kind: "bad-response", message: "the streamed reply carried no chunk", detail: body });
  return JSON.stringify({
    ...(model !== undefined ? { model } : {}),
    ...(provider !== undefined ? { provider } : {}),
    choices: [{ message: { role: "assistant", content: text, ...(refusal !== "" ? { refusal } : {}) }, ...(finish !== undefined ? { finish_reason: finish } : {}) }],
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

/** The endpoint turned the request away for its reasoning field (a 400 or 422 that names it). */
function refusedReasoning(reply: { status: number; body: string }): boolean {
  return (reply.status === 400 || reply.status === 422) && /reasoning/i.test(reply.body);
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
  const usage = callUsage(root?.usage);
  const finish = typeof choice?.finish_reason === "string" ? choice.finish_reason : undefined;
  // What a failed answer used and why it stopped, so the ledger books it at its real cost.
  const billed = { ...(usage !== undefined ? { usage } : {}), ...(finish !== undefined ? { finish } : {}) };
  if (message === undefined) {
    throw new ModelError({ kind: "bad-response", message: "the reply has no choices[0].message", detail: body, ...billed });
  }
  if (typeof message.refusal === "string" && message.refusal !== "") {
    throw new ModelError({ kind: "bad-response", message: "the model refused", detail: message.refusal, ...billed });
  }
  const text = contentText(message.content);
  if (text.trim() === "" && finish === "length") {
    const out = usage?.outputTokens ?? 0;
    throw new ModelError({ kind: "out-of-room", message: outOfRoomMessage(out, usage?.reasoningTokens ?? 0), ...billed });
  }
  const response: Response = {
    text,
    usage: {
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      ...(usage?.costUsd !== undefined ? { costUsd: usage.costUsd } : {}),
    },
    model: typeof root?.model === "string" ? root.model : configuredModel,
    ...(typeof root?.provider === "string" ? { provider: root.provider } : {}),
    raw: data,
    ...(finish !== undefined ? { finishReason: finish } : {}),
    ...(usage?.reasoningTokens !== undefined ? { reasoningTokens: usage.reasoningTokens } : {}),
  };
  if (request.json === undefined) return response;
  if (text.trim() === "") throw new ModelError({ kind: "bad-response", message: EMPTY_ANSWER, ...billed });
  try {
    return { ...response, json: parseAndCheck(text, request.json.schema) };
  } catch (error) {
    if (!isModelError(error)) throw error;
    // An answer cut at the allowance does not read: that is not the model's fault of form, it ran out of room.
    throw new ModelError({
      kind: finish === "length" ? "cut-short" : error.kind,
      message: finish === "length" ? "the model's answer was cut short at its allowance of " + (usage?.outputTokens ?? 0) + " tokens" : error.message,
      ...(error.detail !== undefined ? { detail: error.detail } : {}),
      ...billed,
    });
  }
}

/** The message of an empty answer that was not cut: the model stopped and wrote nothing. */
export const EMPTY_ANSWER = "the model wrote no answer";

/** The out-of-room message: numbers only. */
export function outOfRoomMessage(outputTokens: number, reasoningTokens: number): string {
  return "the model used its whole allowance (" + outputTokens + " tokens, " + reasoningTokens + " of them thinking) and wrote no answer";
}

/** The reply's usage as numbers: tokens in and out, the thinking tokens among them, and the reported cost. */
function callUsage(v: unknown): CallUsage | undefined {
  const usage = asRecord(v);
  if (usage === undefined) return undefined;
  const details = asRecord(usage.completion_tokens_details);
  const reasoning = details?.reasoning_tokens;
  const cost = usage.cost;
  return {
    inputTokens: numberOr(usage.prompt_tokens, 0),
    outputTokens: numberOr(usage.completion_tokens, 0),
    ...(typeof reasoning === "number" && Number.isFinite(reasoning) && reasoning >= 0 ? { reasoningTokens: reasoning } : {}),
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? { costUsd: cost } : {}),
  };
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
