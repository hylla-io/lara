/**
 * How a request reaches an OpenAI-compatible endpoint. ChatCall, ChatAnswer and Transport have the
 * same shape as uttag's (packages/uttag/src/transport.ts), so the app can pass uttag's
 * fetchTransport or connectionTransport here without tal importing uttag. Their body is text, so
 * they carry the JSON base64 shape. A multipart upload has a binary body and needs an
 * UploadTransport (upload.ts has two small ones).
 *
 * A transport throws when no answer came (an error whose kind is "aborted" when the call's signal
 * ended it); an error status is an answer, not a throw.
 */
export interface ChatCall {
  /** Relative to the endpoint's base, such as "audio/transcriptions". */
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The JSON body as text. */
  readonly body: string;
  readonly stream: boolean;
  readonly onText?: (piece: string) => void;
  readonly signal?: AbortSignal;
}

export interface ChatAnswer {
  readonly status: number;
  readonly body: string;
  /** The answer's Retry-After header, as it came. */
  readonly retryAfter?: string;
}

export type Transport = (call: ChatCall) => Promise<ChatAnswer>;

/** A request with a binary body, for multipart/form-data. */
export interface UploadCall {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  readonly signal?: AbortSignal;
}

export type UploadTransport = (call: UploadCall) => Promise<ChatAnswer>;
