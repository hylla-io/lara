/**
 * How a chat client's request reaches an OpenAI-compatible endpoint. The client builds the body
 * and reads the answer; a transport only carries them. Two exist: fetch with a key (on a server,
 * fetch-transport.ts) and an applet host's outside connection, where the key stays in the host
 * (connection-transport.ts). The client is the same over both.
 *
 * A transport throws ModelError: "unreachable" when no answer came, "aborted" when the call's
 * signal ended it. An error status is an answer, not a throw.
 */
export interface ChatCall {
  /** Relative to the endpoint's base, such as "chat/completions". */
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The JSON body as text. */
  readonly body: string;
  /** The answer comes as server-sent events; onText, when given, sees each piece as it arrives. */
  readonly stream: boolean;
  readonly onText?: (piece: string) => void;
  readonly signal?: AbortSignal;
}

export interface ChatAnswer {
  readonly status: number;
  /** The whole body as text (for a stream: every piece joined). */
  readonly body: string;
  /** The answer's Retry-After header, as it came, when it had one. */
  readonly retryAfter?: string;
}

export type Transport = (call: ChatCall) => Promise<ChatAnswer>;
