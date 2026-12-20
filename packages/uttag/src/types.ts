import type { JsonSchema } from "./schema.ts";

/** A piece of a message: text, or an image as bytes or base64. */
export type Part =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "image";
      /** For example "image/png". */
      readonly mediaType: string;
      /** Raw bytes, or the bytes as a base64 string. */
      readonly data: Uint8Array | string;
    };

export interface Message {
  readonly role: "user" | "assistant";
  readonly parts: readonly Part[];
}

/** One call to a model. */
export interface Request {
  readonly system?: string;
  readonly messages: readonly Message[];
  /** Ask for structured output; the response's json is checked against this schema. */
  readonly json?: { readonly schema: JsonSchema; readonly name?: string };
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
  /** What the call is for; the ledger groups spend by it. */
  readonly tag?: string;
  /**
   * With a client that streams: each piece of the answer's text as it arrives, for a page that
   * shows progress. The response is still the whole answer, read and checked as before.
   */
  readonly onDelta?: (text: string) => void;
  /** Told when withRetries sends the call again (next is the try that comes: 2 for the first retry), or withFallbacks moves to the next model. */
  readonly onRetry?: (next: number) => void;
  /**
   * Whether the model may think before it answers: "off" asks it not to, "on" asks it to, absent says nothing
   * (the model's own default). Sent only to an endpoint that takes it (OpenRouter's "reasoning"); an endpoint
   * that refuses it is asked again without it, and never sent it again by that client.
   */
  readonly reasoning?: "off" | "on";
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Present only when the provider reports it; absent means the cost is unknown. */
  readonly costUsd?: number;
  /**
   * How many requests this call sent to the provider; 1 when absent. A structured-output
   * fallback, for example, sends two.
   */
  readonly requests?: number;
}

export interface Response {
  readonly text: string;
  /** Parsed and checked against the schema, when the request asked for json. */
  readonly json?: unknown;
  readonly usage: Usage;
  /** The model that wrote the final answer, as the provider names it. */
  readonly model: string;
  /**
   * Every model that took part in the call, when the adapter can tell (Claude Code may
   * use a second model inside one call). allowedResponseModels requires all of them.
   */
  readonly models?: readonly string[];
  /** Who served the final answer, as the provider names it. */
  readonly provider?: string;
  /** Every provider that took part in the call; allowedProviders requires all of them. */
  readonly providers?: readonly string[];
  /** The provider's own reply, for debugging. */
  readonly raw?: unknown;
  /** Why the model stopped, as the endpoint says it ("stop", "length", ...), when it says. */
  readonly finishReason?: string;
  /** Of the output tokens, how many the model spent thinking, when the endpoint says. */
  readonly reasoningTokens?: number;
}

/**
 * The one interface every model connection implements.
 * Implementations throw ModelError for every failure.
 */
export interface Model {
  /** A stable name for this connection, used by allowedModels in withLimits. */
  readonly id?: string;
  /**
   * The most requests one call with this request may send; 1 when absent.
   * withLimits reserves this many against maxCalls before it sends.
   */
  maxRequests?(request: Request): number;
  complete(request: Request): Promise<Response>;
}
