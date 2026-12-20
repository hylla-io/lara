import { isModelError, type ModelErrorKind } from "./errors.ts";
import type { Model, Request, Response } from "./types.ts";

/**
 * One call as a self-check shows it: which model and provider, how long, the tokens (thinking among them), the
 * cost, and how it ended. Numbers and names only: never the prompt, the answer or the thinking.
 */
export interface CallStep {
  readonly model: string;
  readonly provider?: string;
  readonly ms: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens?: number;
  readonly costUsd?: number;
  readonly finish?: string;
  /** What the call asked for: thinking on or off, absent when it said nothing. */
  readonly reasoning?: "off" | "on";
  readonly maxOutputTokens?: number;
  readonly outcome: "ok" | ModelErrorKind | "error";
  readonly status?: number;
}

/** A model that tells onCall about each call it passes on, as a CallStep, whether it answered or failed. */
export function observed(model: Model, onCall: (step: CallStep) => void, now: () => number = () => Date.now()): Model {
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(model.maxRequests !== undefined ? { maxRequests: (r: Request) => model.maxRequests!(r) } : {}),
    async complete(request: Request): Promise<Response> {
      const start = now();
      const asked = { ...(request.reasoning !== undefined ? { reasoning: request.reasoning } : {}), ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}) };
      const tell = (step: CallStep): void => {
        try {
          onCall(step);
        } catch {
          // A watcher that fails changes nothing.
        }
      };
      try {
        const r = await model.complete(request);
        tell({
          model: r.model, ...(r.provider !== undefined ? { provider: r.provider } : {}), ms: now() - start, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
          ...(r.reasoningTokens !== undefined ? { reasoningTokens: r.reasoningTokens } : {}), ...(r.usage.costUsd !== undefined ? { costUsd: r.usage.costUsd } : {}),
          ...(r.finishReason !== undefined ? { finish: r.finishReason } : {}), ...asked, outcome: "ok",
        });
        return r;
      } catch (error) {
        const e = isModelError(error) ? error : undefined;
        tell({
          model: model.id ?? "", ms: now() - start, inputTokens: e?.usage?.inputTokens ?? 0, outputTokens: e?.usage?.outputTokens ?? 0,
          ...(e?.usage?.reasoningTokens !== undefined ? { reasoningTokens: e.usage.reasoningTokens } : {}), ...(e?.usage?.costUsd !== undefined ? { costUsd: e.usage.costUsd } : {}),
          ...(e?.finish !== undefined ? { finish: e.finish } : {}), ...asked, outcome: e?.kind ?? "error", ...(e?.status !== undefined ? { status: e.status } : {}),
        });
        throw error;
      }
    },
  };
}

/** A model whose requests that say nothing about thinking ask for this; a request's own setting wins. */
export function withReasoning(model: Model, reasoning: "off" | "on"): Model {
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(model.maxRequests !== undefined ? { maxRequests: (r: Request) => model.maxRequests!({ reasoning, ...r }) } : {}),
    complete: (request: Request) => model.complete({ reasoning, ...request }),
  };
}
