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
  /** The model that answered, as the provider names it. */
  readonly model: string;
  readonly provider?: string;
  /** The provider's own reply, for debugging. */
  readonly raw?: unknown;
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
