import { type CallUsage, isModelError, withUsage } from "./errors.ts";
import type { Model, Request, Response } from "./types.ts";

/**
 * A model that, when an answer runs out of room (out-of-room: the model spent its whole allowance, often all on
 * thinking, and wrote nothing; cut-short: the answer was cut at the allowance), asks again at most twice: once with
 * thinking off when it was on, then once with twice the allowance (at most maxTokens), thinking off. Every try
 * goes through the model it wraps, so each is checked against the cap and booked on its own; the answer's cost is
 * the whole chain's (the tries that ran out of room cost too), and so is a final failure's.
 *
 * reasoning is what a request that says nothing asks for: "off" unless told otherwise.
 */
export interface RoomOptions {
  /** What a request with no reasoning of its own asks for; "off" when absent. */
  readonly reasoning?: "off" | "on";
  /** The most output tokens the larger try may ask for; ROOM_MAX_TOKENS when absent. */
  readonly maxTokens?: number;
}

/** The largest allowance the larger try asks for. */
export const ROOM_MAX_TOKENS = 16_000;

/** A failure of room: the model wrote nothing in its allowance, or its answer was cut at it. */
export function ranOutOfRoom(error: unknown): boolean {
  return isModelError(error, "out-of-room") || isModelError(error, "cut-short");
}

/** The tries a request gets, in order, after the first: thinking off, then a larger allowance. Pure. */
export function roomPlan(first: { readonly reasoning: "off" | "on"; readonly maxOutputTokens?: number }, cap: number = ROOM_MAX_TOKENS): { reasoning: "off" | "on"; maxOutputTokens?: number }[] {
  const plan: { reasoning: "off" | "on"; maxOutputTokens?: number }[] = [];
  if (first.reasoning === "on") plan.push({ reasoning: "off", ...(first.maxOutputTokens !== undefined ? { maxOutputTokens: first.maxOutputTokens } : {}) });
  const max = first.maxOutputTokens;
  if (max !== undefined && max < cap) plan.push({ reasoning: "off", maxOutputTokens: Math.min(cap, max * 2) });
  return plan;
}

export function withRoom(model: Model, options: RoomOptions = {}): Model {
  const cap = options.maxTokens ?? ROOM_MAX_TOKENS;
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    maxRequests: (request: Request) => model.maxRequests?.(request) ?? 1,
    async complete(request: Request): Promise<Response> {
      const reasoning = request.reasoning ?? options.reasoning ?? "off";
      const first = { reasoning, ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}) };
      // What the tries that ran out of room cost; unknown once any of them did not say.
      let paid: number | undefined = 0;
      const tries = [first, ...roomPlan(first, cap)];
      for (let i = 0; ; i++) {
        const t = tries[i]!;
        try {
          const response = await model.complete({ ...request, reasoning: t.reasoning, ...(t.maxOutputTokens !== undefined ? { maxOutputTokens: t.maxOutputTokens } : {}) });
          return i === 0 ? response : withPaid(response, paid);
        } catch (error) {
          if (!ranOutOfRoom(error) || !isModelError(error)) throw error;
          const cost = error.usage?.costUsd;
          const total: number | undefined = paid !== undefined && cost !== undefined ? paid + cost : undefined;
          if (i === tries.length - 1 || request.signal?.aborted) {
            if (i === 0) throw error;
            // The last failure carries the chain's cost, so a caller (withFallbacks, the page) sums it.
            const usage: CallUsage = { ...(error.usage ?? { inputTokens: 0, outputTokens: 0 }) };
            const { costUsd: _one, ...rest } = usage;
            throw withUsage(error, total !== undefined ? { ...rest, costUsd: total } : rest);
          }
          paid = total;
        }
      }
    },
  };
}

/** The answer with the cost of the tries before it added; no cost when any of them did not say. */
export function withPaid(response: Response, paid: number | undefined): Response {
  const own = response.usage.costUsd;
  const { costUsd: _own, ...rest } = response.usage;
  return { ...response, usage: own !== undefined && paid !== undefined ? { ...rest, costUsd: own + paid } : rest };
}
