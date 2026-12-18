export type ModelErrorKind =
  | "refused-by-limits"
  | "provider-not-allowed"
  | "unreachable"
  | "bad-response"
  | "aborted"
  | "provider-error"
  | "unsupported";

export interface ModelErrorOptions {
  readonly kind: ModelErrorKind;
  /** A short fixed text. Never put prompt text, model output, a reply body or stderr here. */
  readonly message: string;
  readonly status?: number;
  /** Raw provider text (a reply body, stderr, model output). Kept out of every printed form. */
  readonly detail?: string;
  /** How many requests reached the provider before this failure; 1 when absent. */
  readonly requests?: number;
  /** What the parts that succeeded before the failure used, so a ledger can record real spend. */
  readonly spent?: Spent;
}

/** Tokens and reported cost of the parts of a call that succeeded; costUsd is absent when any part did not report one. */
export interface Spent {
  readonly inputTokens: number;
  readonly costUsd?: number;
}

/**
 * Every failure of a Model is one of these. The message is short and fixed: it never
 * carries secrets, prompt text, model output, a reply body or stderr text. Raw provider
 * text, when there is any, is on `detail`, which is not enumerable: toString, message,
 * JSON.stringify and Bun.inspect do not show it. Read it only when you mean to.
 */
export class ModelError extends Error {
  readonly kind: ModelErrorKind;
  /** The HTTP status, for a provider-error from an HTTP endpoint. */
  declare readonly status?: number;
  /** Requests that reached the provider before the failure; 1 when absent. */
  declare readonly requests?: number;
  /** What the parts that succeeded before the failure used. */
  declare readonly spent?: Spent;
  /** Raw provider text. Not enumerable, so it is never printed by default. */
  declare readonly detail?: string;

  constructor(options: ModelErrorOptions) {
    // No cause is ever set: Bun.inspect prints a cause, and a caught error can quote content.
    super(options.message);
    this.name = "ModelError";
    this.kind = options.kind;
    if (options.status !== undefined) Object.defineProperty(this, "status", { value: options.status, enumerable: true });
    if (options.requests !== undefined) {
      Object.defineProperty(this, "requests", { value: options.requests, enumerable: true });
    }
    if (options.spent !== undefined) Object.defineProperty(this, "spent", { value: options.spent, enumerable: true });
    if (options.detail !== undefined) {
      Object.defineProperty(this, "detail", { value: options.detail, enumerable: false, writable: false });
    }
  }
}

export function isModelError(value: unknown, kind?: ModelErrorKind): value is ModelError {
  return value instanceof ModelError && (kind === undefined || value.kind === kind);
}

/** A caught error as raw text, for the non-enumerable detail only: its message may quote content. */
export function causeText(cause: unknown): string {
  return cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
}

/** The longest provider message providerMessage returns. */
const PROVIDER_MESSAGE_CHARS = 300;

/**
 * The provider's own error text of a provider-error, read on purpose from its detail: the
 * reply body's error.message, error (a string) or message, on one line and at most 300
 * characters. Undefined when the body is not JSON or names no message; the raw body is never
 * returned. A provider may quote the request in it, so print it only where the request itself
 * may be shown, such as the terminal of the person who sent it.
 */
export function providerMessage(error: unknown): string | undefined {
  if (!isModelError(error, "provider-error") || error.detail === undefined) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(error.detail);
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null) return undefined;
  const root = body as Record<string, unknown>;
  const inner = typeof root.error === "object" && root.error !== null ? (root.error as Record<string, unknown>).message : root.error;
  const found = typeof inner === "string" ? inner : typeof root.message === "string" ? root.message : undefined;
  const text = found?.replace(/\s+/gu, " ").trim();
  return text === undefined || text === "" ? undefined : text.slice(0, PROVIDER_MESSAGE_CHARS);
}

export function abortedError(): ModelError {
  return new ModelError({ kind: "aborted", message: "the call was aborted" });
}

/** The same error, noting how many requests reached the provider and what the parts that succeeded used. */
export function withRequests(error: ModelError, requests: number, spent?: Spent): ModelError {
  const addRequests = error.requests === undefined && requests > 1;
  const addSpent = error.spent === undefined && spent !== undefined;
  if (!addRequests && !addSpent) return error;
  const copy = new ModelError({
    kind: error.kind,
    message: error.message,
    ...(addRequests ? { requests } : error.requests !== undefined ? { requests: error.requests } : {}),
    ...(addSpent ? { spent } : error.spent !== undefined ? { spent: error.spent } : {}),
    ...(error.status !== undefined ? { status: error.status } : {}),
    ...(error.detail !== undefined ? { detail: error.detail } : {}),
  });
  return copy;
}
