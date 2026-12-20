import { isModelError, ModelError } from "./errors.ts";
import type { Model } from "./types.ts";

/**
 * A soft daily cap in tokens, kept by the caller (for a page, in its host's kv): before a call,
 * a model that has used the cap today is refused; after an answer, its input and output tokens
 * are added to today's count. "Soft": a call that starts under the cap is not cut, so one long
 * answer may end over it. A failed call adds what its error says the parts before it used.
 */
export interface DayCount {
  /** The day this count is of, as the caller names days (such as "2026-12-18"). */
  readonly day: string;
  readonly tokens: number;
}

export interface DayTokensOptions {
  /** Today's count as kept; null when none is kept. */
  readonly read: () => Promise<DayCount | null>;
  readonly write: (count: DayCount) => Promise<void>;
  /** Tokens a day; 0 or less refuses every call. Read at each call, so a change counts at once. */
  readonly cap: () => number | Promise<number>;
  /** The day now. */
  readonly today: () => string;
}

/** Today's tokens, or 0 when the kept count is of another day or does not read. */
export function tokensToday(count: DayCount | null, today: string): number {
  return count !== null && count.day === today && Number.isFinite(count.tokens) && count.tokens > 0 ? count.tokens : 0;
}

export const DAY_CAP_MESSAGE = "today's token cap is used up";

export function withDayTokens(model: Model, options: DayTokensOptions): Model {
  const add = async (tokens: number): Promise<void> => {
    if (!(tokens > 0)) return;
    const today = options.today();
    const before = tokensToday(await options.read(), today);
    await options.write({ day: today, tokens: before + tokens });
  };
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(model.maxRequests !== undefined ? { maxRequests: (r) => model.maxRequests!(r) } : {}),
    async complete(request) {
      const used = tokensToday(await options.read(), options.today());
      if (used >= (await options.cap())) throw new ModelError({ kind: "refused-by-limits", message: DAY_CAP_MESSAGE });
      let response;
      try {
        response = await model.complete(request);
      } catch (e) {
        if (isModelError(e) && e.spent !== undefined) await add(e.spent.inputTokens);
        // Answered and billed but failed (out of room, cut short): its tokens were used, so they count.
        if (isModelError(e) && e.usage !== undefined) await add(e.usage.inputTokens + e.usage.outputTokens);
        throw e;
      }
      await add(response.usage.inputTokens + response.usage.outputTokens);
      return response;
    },
  };
}
