export type ModelErrorKind =
  | "refused-by-limits"
  | "provider-not-allowed"
  | "unreachable"
  | "bad-response"
  | "aborted"
  | "provider-error"
  | "unsupported"
  /** The model used its whole allowance of output tokens (often all on thinking) and wrote no answer. */
  | "out-of-room"
  /** The model's answer was cut at its allowance of output tokens, so it does not read. */
  | "cut-short";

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
  /** How long the endpoint asked the caller to wait before trying again (its Retry-After), in milliseconds. */
  readonly retryAfterMs?: number;
  /** What the whole call used and cost, as the provider reported it, when it answered and billed but the answer failed. */
  readonly usage?: CallUsage;
  /** Why the model stopped ("length", "stop"), when the endpoint said. */
  readonly finish?: string;
}

/**
 * What a call that failed after the provider answered used, as it reported it: numbers only, never content.
 * costUsd is the provider's own charge (OpenRouter's usage.cost); absent when it did not say.
 */
export interface CallUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Of the output tokens, those spent thinking. */
  readonly reasoningTokens?: number;
  readonly costUsd?: number;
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
  /** The endpoint's Retry-After, in milliseconds, when it sent one. */
  declare readonly retryAfterMs?: number;
  /** What the call used and cost when the provider answered and billed it; numbers only. */
  declare readonly usage?: CallUsage;
  /** Why the model stopped, when the endpoint said. */
  declare readonly finish?: string;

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
    if (options.retryAfterMs !== undefined) Object.defineProperty(this, "retryAfterMs", { value: options.retryAfterMs, enumerable: true });
    if (options.usage !== undefined) Object.defineProperty(this, "usage", { value: options.usage, enumerable: true });
    if (options.finish !== undefined) Object.defineProperty(this, "finish", { value: options.finish, enumerable: true });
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
    ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
    ...(error.usage !== undefined ? { usage: error.usage } : {}),
    ...(error.finish !== undefined ? { finish: error.finish } : {}),
  });
  return copy;
}

/** The same error with another usage (a chain's summed cost, say); every other field kept. */
export function withUsage(error: ModelError, usage: CallUsage): ModelError {
  return new ModelError({
    kind: error.kind,
    message: error.message,
    usage,
    ...(error.requests !== undefined ? { requests: error.requests } : {}),
    ...(error.spent !== undefined ? { spent: error.spent } : {}),
    ...(error.status !== undefined ? { status: error.status } : {}),
    ...(error.detail !== undefined ? { detail: error.detail } : {}),
    ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
    ...(error.finish !== undefined ? { finish: error.finish } : {}),
  });
}

/** HTTP statuses that pass with time: a timeout, too many requests, the provider down or overloaded. */
export const TRANSIENT_STATUS: ReadonlySet<number> = new Set([408, 425, 429, 500, 502, 503, 504, 529]);

/** A failure that may pass if the same call is sent again a little later: a busy or down provider, or no answer at all. */
export function isTransient(error: unknown): boolean {
  if (!isModelError(error)) return false;
  if (error.kind === "unreachable") return true;
  return error.kind === "provider-error" && error.status !== undefined && TRANSIENT_STATUS.has(error.status);
}

/**
 * The endpoint turned the request away with an error status before any part of it ran: nothing
 * was used, so nothing is billed. A failure after an answer began (an error inside a stream, a
 * reply that does not read, a cut connection) may have used tokens, and is not this.
 */
export function refusedBeforeUse(error: unknown): boolean {
  return isModelError(error, "provider-error") && error.status !== undefined && error.status >= 400 && error.spent === undefined;
}

/** The longest wait a Retry-After is believed for: a larger one is read as this. */
export const MAX_RETRY_AFTER_MS = 60_000;

/** A Retry-After header (seconds, or an HTTP date) in milliseconds from now; undefined when it does not read. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined;
  const v = value.trim();
  if (v === "") return undefined;
  if (/^\d+(\.\d+)?$/u.test(v)) return Math.min(MAX_RETRY_AFTER_MS, Math.round(Number(v) * 1000));
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, at - now));
}

/**
 * The provider an OpenRouter error names (error.metadata.provider_name), read on purpose from the
 * detail: a short display name such as "Wafer", at most 60 characters of letters, digits, spaces,
 * dots and hyphens; undefined otherwise. It names a company, never content.
 */
export function providerName(error: unknown): string | undefined {
  if (!isModelError(error) || error.detail === undefined) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(error.detail);
  } catch {
    return undefined;
  }
  const root = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : undefined;
  const inner = typeof root?.error === "object" && root.error !== null ? (root.error as Record<string, unknown>) : undefined;
  const meta = typeof inner?.metadata === "object" && inner.metadata !== null ? (inner.metadata as Record<string, unknown>) : undefined;
  const name = meta?.provider_name;
  return typeof name === "string" && /^[\p{L}\p{N} .\-]{1,60}$/u.test(name.trim()) ? name.trim() : undefined;
}
