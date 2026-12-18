import { isModelError, type Model, ModelError } from "uttag";

/** How many times a call that could not reach its endpoint is sent again. */
export const DEFAULT_RETRIES = 2;
/** The pause before each new attempt. */
export const DEFAULT_RETRY_PAUSE_MS = 30_000;

export interface RetryOptions {
  /** New attempts after the first; 2 sends a call at most three times. */
  retries: number;
  pauseMs: number;
  /** The clock seam: resolves after ms. */
  sleep: (ms: number) => Promise<void>;
  /** Told before each pause: the attempt that failed (1-based) and how many there may be. */
  onRetry?: (failed: number, of: number) => void;
}

/**
 * Wraps a model so a call that could not reach its endpoint (a dropped connection, a time-out)
 * is sent again, after a pause, up to retries times. Every other failure is thrown at once.
 * Put it outside withLimits, so each attempt is capped and written to the ledger on its own.
 * A reply, or the last failure, counts every request the attempts sent.
 */
export function retryUnreachable(model: Model, o: RetryOptions): Model {
  if (!Number.isInteger(o.retries) || o.retries < 0) throw new Error("retryUnreachable: retries must be a whole number");
  const attempts = o.retries + 1;
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    maxRequests: (request) => Math.max(1, model.maxRequests?.(request) ?? 1) * attempts,
    async complete(request) {
      let sent = 0;
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await model.complete(request);
          if (sent === 0) return response;
          return { ...response, usage: { ...response.usage, requests: sent + (response.usage.requests ?? 1) } };
        } catch (e) {
          if (!isModelError(e, "unreachable")) throw e;
          sent += e.requests ?? 1;
          if (attempt >= attempts || request.signal?.aborted === true) {
            if (sent === (e.requests ?? 1)) throw e;
            throw new ModelError({
              kind: e.kind, message: e.message, requests: sent,
              ...(e.status !== undefined ? { status: e.status } : {}), ...(e.detail !== undefined ? { detail: e.detail } : {}),
            });
          }
          o.onRetry?.(attempt, attempts);
          await o.sleep(o.pauseMs);
        }
      }
    },
  };
}
