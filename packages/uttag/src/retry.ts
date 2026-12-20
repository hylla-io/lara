import { abortedError, isModelError, isTransient, withUsage } from "./errors.ts";
import { withPaid } from "./room.ts";
import type { Model, Request, Response } from "./types.ts";

/**
 * A model that sends a call again when it failed for a passing reason (isTransient: a busy or
 * down provider, or no answer), honouring the endpoint's Retry-After. Wrap it around the limits
 * (withLimits), so every try is checked against the cap and booked on its own; a try the
 * endpoint turned away before anything ran costs nothing there.
 *
 * Tries at most maxTries times in all, and never waits past maxTotalMs from the first send:
 * a wait that would pass it ends the retries and the last failure is thrown. Each wait is the
 * larger of its backoff step and the endpoint's Retry-After. The signal ends a wait at once.
 */
export interface RetryOptions {
  /** Waits; tests pass a fake that returns at once. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** The clock for maxTotalMs. */
  readonly now: () => number;
  /** Tries in all, the first included. Default 4. */
  readonly maxTries?: number;
  /** The backoff before the second, third, ... try. Default 1 s, 2 s, 4 s. */
  readonly delaysMs?: readonly number[];
  /** No wait may end later than this after the first send. Default 12 s. */
  readonly maxTotalMs?: number;
  /** Told before each wait, with the try that comes next (2 for the first retry) and the failure. */
  readonly onRetry?: (next: number, error: unknown, waitMs: number) => void;
}

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];
export const DEFAULT_MAX_TRIES = 4;
export const DEFAULT_MAX_RETRY_MS = 12_000;

/** The wait before the next try, or null when no more try fits. Pure. */
export function retryWait(o: { readonly tried: number; readonly error: unknown; readonly elapsedMs: number; readonly maxTries: number; readonly delaysMs: readonly number[]; readonly maxTotalMs: number }): number | null {
  if (!isTransient(o.error) || o.tried >= o.maxTries) return null;
  const step = o.delaysMs[Math.min(o.tried - 1, o.delaysMs.length - 1)] ?? 0;
  const asked = isModelError(o.error) ? (o.error.retryAfterMs ?? 0) : 0;
  const wait = Math.max(step, asked);
  return o.elapsedMs + wait > o.maxTotalMs ? null : wait;
}

export function withRetries(model: Model, options: RetryOptions): Model {
  const maxTries = Math.max(1, options.maxTries ?? DEFAULT_MAX_TRIES);
  const delaysMs = options.delaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const maxTotalMs = options.maxTotalMs ?? DEFAULT_MAX_RETRY_MS;
  const maxRequests = model.maxRequests?.bind(model);
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(maxRequests !== undefined ? { maxRequests } : {}),
    async complete(request: Request): Promise<Response> {
      const start = options.now();
      for (let tried = 1; ; tried++) {
        try {
          return await model.complete(request);
        } catch (error) {
          if (request.signal?.aborted) throw error;
          const wait = retryWait({ tried, error, elapsedMs: options.now() - start, maxTries, delaysMs, maxTotalMs });
          if (wait === null) throw error;
          options.onRetry?.(tried + 1, error, wait);
          request.onRetry?.(tried + 1);
          await options.sleep(wait, request.signal);
          if (request.signal?.aborted) throw abortedError();
        }
      }
    },
  };
}

/**
 * Whether a model's final failure lets the next model try: the provider was busy, down or not
 * reached, or turned the request away (no endpoint for this model, say). Not for a cap, a
 * refused key (401, 403: the next model has the same key), an answer that came but did not
 * read, or an abort.
 */
export function fallsBack(error: unknown): boolean {
  if (!isModelError(error)) return false;
  // Out of room after its own tries (withRoom): another model may answer in its allowance.
  if (error.kind === "unreachable" || error.kind === "out-of-room" || error.kind === "cut-short") return true;
  return error.kind === "provider-error" && error.status !== 401 && error.status !== 403;
}

/**
 * The first model, and when it finally fails in a way fallsBack allows, the same request to the
 * next, in order. The response names the model that answered (its model field), so a caller can
 * record which model read it. With one model it is that model.
 */
export function withFallbacks(models: readonly Model[]): Model {
  if (models.length === 0) throw new Error("withFallbacks: give at least one model");
  if (models.length === 1) return models[0]!;
  return {
    ...(models[0]!.id !== undefined ? { id: models[0]!.id } : {}),
    maxRequests(request) {
      return Math.max(...models.map((m) => m.maxRequests?.(request) ?? 1));
    },
    async complete(request) {
      // What the models that failed before were billed (a model out of room still costs); unknown once one did not say.
      let paid: number | undefined = 0;
      for (let i = 0; ; i++) {
        try {
          const response = await models[i]!.complete(request);
          return i === 0 ? response : withPaid(response, paid);
        } catch (error) {
          const billed = isModelError(error) ? error.usage : undefined;
          if (billed !== undefined) paid = paid !== undefined && billed.costUsd !== undefined ? paid + billed.costUsd : undefined;
          if (i === models.length - 1 || request.signal?.aborted || !fallsBack(error)) {
            // The last failure carries the whole chain's cost when the ones before it were billed.
            if (i === 0 || !isModelError(error) || billed === undefined) throw error;
            const { costUsd: _one, ...rest } = billed;
            throw withUsage(error, paid !== undefined ? { ...rest, costUsd: paid } : rest);
          }
          request.onRetry?.(1);
        }
      }
    },
  };
}

/** A sleep on the global timers that an abort signal ends early. */
export function timerSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (signal?.aborted) return done();
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      done();
    }, ms);
    function stop(): void {
      clearTimeout(t);
      done();
    }
    signal?.addEventListener("abort", stop, { once: true });
  });
}
