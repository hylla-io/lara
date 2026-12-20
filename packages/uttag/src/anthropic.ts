import { toBase64 } from "./base64.ts";
import { type CallUsage, isModelError, ModelError, parseRetryAfter } from "./errors.ts";
import { fetchTransport } from "./fetch-transport.ts";
import { jsonInstruction, parseAndCheck } from "./json.ts";
import { asRecord, numberOr } from "./record.ts";
import type { Transport } from "./transport.ts";
import type { Message, Model, Request, Response } from "./types.ts";
import { EMPTY_ANSWER, outOfRoomMessage } from "./openai-core.ts";

/**
 * Anthropic's own Messages API (POST /v1/messages), over any transport: the body in Anthropic's documented shape,
 * the reply read back into uttag's Response. Browser-safe: no Node or Bun API. Facts used, read on 2026-12-20:
 *
 * - The key goes as x-api-key and every request names anthropic-version; the latest is 2026-10-21
 *   (https://platform.claude.com/docs/en/api/versioning). Under it temperature, top_p and top_k are removed and
 *   any of them is a 400 on every model, so a request's temperature is never sent.
 * - max_tokens is required (https://platform.claude.com/docs/en/api/messages); thinking tokens count toward it
 *   (https://platform.claude.com/docs/en/build-with-claude/thinking).
 * - An image is a content block { type: "image", source: { type: "base64", media_type, data } }, of JPEG, PNG, GIF
 *   or WebP (https://platform.claude.com/docs/en/build-with-claude/vision).
 * - The reply's text is its "text" content blocks; "thinking" blocks are skipped. Usage is input_tokens,
 *   output_tokens and output_tokens_details.thinking_tokens (https://platform.claude.com/docs/en/build-with-claude/extended-thinking).
 *   A reply names no cost; costUsd stays absent unless the caller prices it.
 * - Thinking: each model takes its own values (https://platform.claude.com/docs/en/build-with-claude/thinking), so
 *   the caller says what "off" and "on" send; with none given, a request's reasoning is never sent.
 *
 * Structured output is asked for by an instruction in the system text and checked here, as uttag's "prompt" mode does.
 */
export const ANTHROPIC_VERSION = "2026-10-21";
/** The Claude API's base; "messages" is added. */
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
/** max_tokens when a request names none: it is required, and thinking counts toward it. */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 16_000;
/** The image types the Messages API takes. */
export const ANTHROPIC_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export interface AnthropicMessagesOptions {
  readonly transport: Transport;
  readonly model: string;
  /** What a request's reasoning "off" and "on" send as the thinking field; absent: reasoning is never sent. */
  readonly thinking?: { readonly off: Readonly<Record<string, unknown>>; readonly on: Readonly<Record<string, unknown>> };
  /** max_tokens when a request names none; ANTHROPIC_DEFAULT_MAX_TOKENS when absent. */
  readonly defaultMaxTokens?: number;
}

/** The Messages API body for a request. Pure. */
export function anthropicBody(options: Pick<AnthropicMessagesOptions, "model" | "thinking" | "defaultMaxTokens">, request: Request): Record<string, unknown> {
  const system = [request.system, request.json !== undefined ? jsonInstruction(request.json.schema) : undefined].filter((s): s is string => s !== undefined && s !== "").join("\n\n");
  const body: Record<string, unknown> = {
    model: options.model,
    max_tokens: request.maxOutputTokens ?? options.defaultMaxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
    messages: request.messages.map(toWire),
  };
  if (system !== "") body.system = system;
  if (options.thinking !== undefined && request.reasoning !== undefined) body.thinking = { ...options.thinking[request.reasoning] };
  return body;
}

function toWire(message: Message): unknown {
  return {
    role: message.role,
    content: message.parts.map((part) =>
      part.type === "text" ? { type: "text", text: part.text } : { type: "image", source: { type: "base64", media_type: part.mediaType, data: toBase64(part.data) } },
    ),
  };
}

/** A Model over Anthropic's Messages API, through the given transport. */
export function anthropicMessages(options: AnthropicMessagesOptions): Model {
  return {
    id: options.model,
    maxRequests: () => 1,
    async complete(request) {
      for (const m of request.messages) {
        for (const p of m.parts) {
          if (p.type === "image" && !ANTHROPIC_IMAGE_TYPES.includes(p.mediaType)) {
            throw new ModelError({ kind: "unsupported", message: "Anthropic takes JPEG, PNG, GIF or WebP pictures", requests: 0 });
          }
        }
      }
      const reply = await options.transport({
        path: "messages",
        headers: { "content-type": "application/json", "anthropic-version": ANTHROPIC_VERSION },
        body: JSON.stringify(anthropicBody(options, request)),
        stream: false,
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
      });
      if (reply.status < 200 || reply.status > 299) {
        const retryAfterMs = parseRetryAfter(reply.retryAfter);
        throw new ModelError({ kind: "provider-error", status: reply.status, message: `the endpoint answered ${reply.status}`, detail: reply.body, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
      }
      return readAnthropicReply(reply.body, request, options.model);
    },
  };
}

/** The reply's usage as numbers: tokens in and out and the thinking tokens among them. Anthropic reports no cost. */
function usageOf(v: unknown): CallUsage | undefined {
  const u = asRecord(v);
  if (u === undefined) return undefined;
  const thinking = asRecord(u.output_tokens_details)?.thinking_tokens;
  return {
    inputTokens: numberOr(u.input_tokens, 0),
    outputTokens: numberOr(u.output_tokens, 0),
    ...(typeof thinking === "number" && Number.isFinite(thinking) && thinking >= 0 ? { reasoningTokens: thinking } : {}),
  };
}

/** Reads a Messages API reply. Exported for tests. */
export function readAnthropicReply(body: string, request: Request, configuredModel: string): Response {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new ModelError({ kind: "bad-response", message: "the endpoint's reply is not JSON", detail: body });
  }
  const root = asRecord(data);
  const usage = usageOf(root?.usage);
  const finish = typeof root?.stop_reason === "string" ? root.stop_reason : undefined;
  const billed = { ...(usage !== undefined ? { usage } : {}), ...(finish !== undefined ? { finish } : {}) };
  if (!Array.isArray(root?.content)) throw new ModelError({ kind: "bad-response", message: "the reply has no content", detail: body, ...billed });
  if (finish === "refusal") throw new ModelError({ kind: "bad-response", message: "the model refused", ...billed });
  const text = root.content
    .map((b) => asRecord(b))
    .map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : ""))
    .join("");
  if (text.trim() === "" && finish === "max_tokens") {
    throw new ModelError({ kind: "out-of-room", message: outOfRoomMessage(usage?.outputTokens ?? 0, usage?.reasoningTokens ?? 0), ...billed });
  }
  const response: Response = {
    text,
    usage: { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 },
    model: typeof root.model === "string" ? root.model : configuredModel,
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
    throw new ModelError({
      kind: finish === "max_tokens" ? "cut-short" : error.kind,
      message: finish === "max_tokens" ? "the model's answer was cut short at its allowance of " + (usage?.outputTokens ?? 0) + " tokens" : error.message,
      ...(error.detail !== undefined ? { detail: error.detail } : {}),
      ...billed,
    });
  }
}

export interface AnthropicApiOptions extends Omit<AnthropicMessagesOptions, "transport"> {
  /** ANTHROPIC_BASE_URL when absent. */
  readonly baseUrl?: string;
  /** Read at each call, so the key is never stored here. */
  readonly apiKey: () => string | Promise<string>;
  readonly fetch?: typeof fetch;
  readonly callTimeoutMs?: number;
}

/** A Model over Anthropic's Messages API reached by fetch, the key sent as x-api-key and read at each call. */
export function anthropicApi(options: AnthropicApiOptions): Model {
  const transport = fetchTransport({
    baseUrl: options.baseUrl ?? ANTHROPIC_BASE_URL,
    apiKey: options.apiKey,
    auth: "x-api-key",
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    ...(options.callTimeoutMs !== undefined ? { callTimeoutMs: options.callTimeoutMs } : {}),
  });
  return anthropicMessages({
    transport,
    model: options.model,
    ...(options.thinking !== undefined ? { thinking: options.thinking } : {}),
    ...(options.defaultMaxTokens !== undefined ? { defaultMaxTokens: options.defaultMaxTokens } : {}),
  });
}
