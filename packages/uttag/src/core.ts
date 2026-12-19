/**
 * The part of uttag a browser page can load: the types, the errors, the schema check, the
 * OpenAI-compatible client over a transport, the applet connection transport, the server-sent
 * event reader and the soft daily token cap. No Node or Bun API is reached from here, and no
 * address: the page's transport carries none.
 */
export type { Message, Model, Part, Request, Response, Usage } from "./types.ts";
export { isModelError, ModelError, type ModelErrorKind, type ModelErrorOptions, providerMessage } from "./errors.ts";
export { checkJson, type JsonSchema, type JsonType } from "./schema.ts";
export { buildBody, openAiChat, type OpenAiChatOptions, streamedBody } from "./openai-core.ts";
export type { ChatAnswer, ChatCall, Transport } from "./transport.ts";
export { createSseReader, type SseReader } from "./sse.ts";
export {
  CONNECTION_HEADERS, type ConnectionHost, connectionTransport, type ConnectionTransportOptions, hostError, STREAM_CANCELLED, STREAM_EVENT, type StreamEvents,
} from "./connection-transport.ts";
export { DAY_CAP_MESSAGE, type DayCount, type DayTokensOptions, tokensToday, withDayTokens } from "./day-tokens.ts";
