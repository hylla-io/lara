import { fetchTransport } from "./fetch-transport.ts";
import { openAiChat } from "./openai-core.ts";
import { isOpenRouterUrl } from "./allowed-providers.ts";
import type { Model } from "./types.ts";

export { buildBody, openAiChat, type OpenAiChatOptions, streamedBody } from "./openai-core.ts";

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
  /** OpenRouter only: these provider slugs in this order and no other; provider: { order, allow_fallbacks: false }. */
  readonly providerOrder?: readonly string[];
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
  /** How a request's reasoning setting is sent (see OpenAiChatOptions.reasoningControl); by the endpoint when absent. */
  readonly reasoningControl?: "openrouter" | "openai-effort" | "none";
  /** Where maxOutputTokens goes (see OpenAiChatOptions.maxTokensField); "max_tokens" when absent. */
  readonly maxTokensField?: "max_tokens" | "max_completion_tokens";
}

/**
 * A Model over any OpenAI-compatible Chat Completions endpoint, reached by fetch with a key: the
 * one client (openai-core.ts) over the fetch transport (fetch-transport.ts).
 */
export function openAiCompatible(options: OpenAiCompatibleOptions): Model {
  const transport = fetchTransport({
    baseUrl: options.baseUrl,
    apiKey: options.apiKey,
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    ...(options.callTimeoutMs !== undefined ? { callTimeoutMs: options.callTimeoutMs } : {}),
  });
  return openAiChat({
    transport,
    model: options.model,
    ...(options.allowedProviders !== undefined ? { allowedProviders: options.allowedProviders } : {}),
    ...(options.providerOrder !== undefined ? { providerOrder: options.providerOrder } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
    ...(options.structuredOutput !== undefined ? { structuredOutput: options.structuredOutput } : {}),
    ...(options.sendTemperature !== undefined ? { sendTemperature: options.sendTemperature } : {}),
    ...(options.stream !== undefined ? { stream: options.stream } : {}),
    ...(options.streamUsage !== undefined ? { streamUsage: options.streamUsage } : {}),
    ...(options.reasoningControl !== undefined ? { reasoningControl: options.reasoningControl } : {}),
    ...(options.maxTokensField !== undefined ? { maxTokensField: options.maxTokensField } : {}),
    // OpenRouter's providers are checked against Lära's allowed list at each call (allowed-providers.ts).
    ...(isOpenRouterUrl(options.baseUrl) ? { openRouter: true } : {}),
  });
}
