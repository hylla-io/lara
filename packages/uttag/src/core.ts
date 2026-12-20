/**
 * The part of uttag a browser page can load: the types, the errors, the schema check, the
 * OpenAI-compatible client over a transport, the applet connection transport, the server-sent
 * event reader, the soft daily token cap, and the retries of a busy service. No Node or Bun API is reached from here, and no
 * address: the page's transport carries none.
 */
export type { Message, Model, Part, Request, Response, Usage } from "./types.ts";
export {
  type CallUsage, isModelError, isTransient, ModelError, withUsage, type ModelErrorKind, type ModelErrorOptions, parseRetryAfter, providerMessage, providerName, refusedBeforeUse,
} from "./errors.ts";
export { fallsBack, type RetryOptions, retryWait, timerSleep, withFallbacks, withRetries } from "./retry.ts";
export { checkJson, type JsonSchema, type JsonType } from "./schema.ts";
export { buildBody, EMPTY_ANSWER, openAiChat, type OpenAiChatOptions, outOfRoomMessage, routingLists, streamedBody } from "./openai-core.ts";
export { ranOutOfRoom, ROOM_MAX_TOKENS, type RoomOptions, roomPlan, withPaid, withRoom } from "./room.ts";
export { type CallStep, observed, withReasoning } from "./observe.ts";
export type { ChatAnswer, ChatCall, Transport } from "./transport.ts";
export { createSseReader, type SseReader } from "./sse.ts";
export {
  CONNECTION_HEADERS, type ConnectionHost, connectionTransport, type ConnectionTransportOptions, hostError, STREAM_CANCELLED, STREAM_EVENT, type StreamEvents,
} from "./connection-transport.ts";
export { DAY_CAP_MESSAGE, type DayCount, type DayTokensOptions, tokensToday, withDayTokens } from "./day-tokens.ts";
export {
  ALLOWED_PROVIDERS, checkedProviders, isAllowedProvider, isOpenRouterUrl, OPENROUTER_HOST, PROVIDER_COMPANIES, type ProviderPurpose, providerNotAllowed, providerRefusal, providerSlug,
} from "./allowed-providers.ts";
