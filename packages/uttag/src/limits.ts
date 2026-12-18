import { isModelError, ModelError } from "./errors.ts";
import { type Ledger, type LedgerEntry, ledgerMessages } from "./ledger.ts";
import type { Model, Request, Response } from "./types.ts";

export interface LimitsOptions {
  /**
   * Total spend, across the whole ledger, that no call may pass. Needs estimateCostUsd:
   * a call whose cost the provider does not report counts at its estimate.
   */
  readonly maxCostUsd?: number;
  /** Requests sent, across the whole ledger. A call that may send two reserves two. */
  readonly maxCalls?: number;
  /** Model ids allowed, checked before sending; a model with no id is then refused. */
  readonly allowedModels?: readonly string[];
  /** response.model values allowed, checked after the reply. */
  readonly allowedResponseModels?: readonly string[];
  /** response.provider values allowed, checked after the reply; a reply with no provider is then refused. */
  readonly allowedProviders?: readonly string[];
  readonly ledger: Ledger;
  /**
   * Called when the ledger cannot record a call. The call's outcome stands: a good
   * response is still returned. Required for every ledger but memoryLedger.
   */
  readonly onLedgerError?: (error: unknown) => void;
  /** The clock for ledger entries. */
  readonly now: () => number;
  /** A cost guess made before sending, checked against maxCostUsd. Required with maxCostUsd. */
  readonly estimateCostUsd?: (request: Request) => number;
  /** Also record the system prompt, message text and image bytes. Off by default. */
  readonly recordContent?: boolean;
}

/**
 * Wraps a model so a call that would pass a cap is refused before it is sent, a reply
 * from a model or provider not allowed is refused after it comes, and every call is
 * recorded in the ledger. Throws at once on a setup it cannot keep safe.
 */
export function withLimits(model: Model, options: LimitsOptions): Model {
  if (options.maxCostUsd !== undefined && options.estimateCostUsd === undefined) {
    throw new Error(
      "withLimits: maxCostUsd needs estimateCostUsd, because a provider may not report a call's cost",
    );
  }
  if (options.ledger.kind !== "memory" && options.onLedgerError === undefined) {
    throw new Error("withLimits: this ledger can fail to write, so pass onLedgerError to hear about it");
  }
  let gate: Promise<unknown> = Promise.resolve();
  let pendingCalls = 0;
  let pendingCost = 0;

  async function reserve(requests: number, estimate: number): Promise<string | undefined> {
    const turn = gate.then(async () => {
      const reason = await refusal(requests, estimate);
      if (reason === undefined) {
        pendingCalls += requests;
        pendingCost += estimate;
      }
      return reason;
    });
    gate = turn.catch(() => undefined);
    return turn;
  }

  async function refusal(requests: number, estimate: number): Promise<string | undefined> {
    if (options.allowedModels !== undefined && (model.id === undefined || !options.allowedModels.includes(model.id))) {
      return `model ${model.id ?? "(no id)"} is not in allowedModels`;
    }
    if (options.maxCalls === undefined && options.maxCostUsd === undefined) return undefined;
    let calls = pendingCalls;
    let spent = pendingCost;
    for (const e of await options.ledger.entries()) {
      if (e.outcome === "refused-by-limits") continue;
      calls += e.requests ?? 1;
      if (options.maxCostUsd !== undefined) {
        const cost = e.costUsd ?? e.costEstimateUsd;
        if (cost === undefined) return "the ledger holds a call of unknown cost with no estimate, so maxCostUsd cannot be kept";
        spent += cost;
      }
    }
    if (options.maxCalls !== undefined && calls + requests > options.maxCalls) {
      return `maxCalls ${options.maxCalls} reached`;
    }
    if (options.maxCostUsd !== undefined && (spent >= options.maxCostUsd || spent + estimate > options.maxCostUsd)) {
      return `maxCostUsd ${options.maxCostUsd} would be passed`;
    }
    return undefined;
  }

  function entry(request: Request, fields: Omit<LedgerEntry, "at" | "tag" | "system" | "messages">): LedgerEntry {
    return {
      at: options.now(),
      ...(request.tag !== undefined ? { tag: request.tag } : {}),
      ...fields,
      ...(options.recordContent === true
        ? {
            ...(request.system !== undefined ? { system: request.system } : {}),
            messages: ledgerMessages(request.messages),
          }
        : {}),
    };
  }

  /** Records once; a failure goes to onLedgerError and never changes the call's outcome. */
  async function record(e: LedgerEntry): Promise<void> {
    try {
      await options.ledger.record(e);
    } catch (error) {
      try {
        options.onLedgerError?.(error);
      } catch {
        // A failing callback must not change the call's outcome either.
      }
    }
  }

  /** Every model and provider that took part must be allowed, not just the final one. */
  function notAllowed(response: Response): boolean {
    const allowedModels = options.allowedResponseModels;
    if (allowedModels !== undefined && ![response.model, ...(response.models ?? [])].every((m) => allowedModels.includes(m))) {
      return true;
    }
    const allowedProviders = options.allowedProviders;
    if (allowedProviders === undefined) return false;
    if (response.provider === undefined) return true;
    return ![response.provider, ...(response.providers ?? [])].every((p) => allowedProviders.includes(p));
  }

  const wrapped: Model = {
    async complete(request): Promise<Response> {
      const name = model.id ?? "(no id)";
      const estimate = options.estimateCostUsd?.(request);
      const estimateFields = estimate !== undefined ? { costEstimateUsd: estimate } : {};
      const reserved = Math.max(1, model.maxRequests?.(request) ?? 1);
      const reason = await reserve(reserved, estimate ?? 0);
      if (reason !== undefined) {
        await record(entry(request, { model: name, inputTokens: 0, outputTokens: 0, outcome: "refused-by-limits" }));
        throw new ModelError({ kind: "refused-by-limits", message: reason });
      }
      try {
        let response: Response;
        try {
          response = await model.complete(request);
        } catch (error) {
          await record(
            entry(request, {
              model: name,
              inputTokens: 0,
              outputTokens: 0,
              ...estimateFields,
              ...(isModelError(error) && error.requests !== undefined ? { requests: error.requests } : {}),
              outcome: isModelError(error) ? error.kind : "error",
            }),
          );
          throw error;
        }
        const refused = notAllowed(response);
        await record(
          entry(request, {
            model: response.model,
            ...(response.provider !== undefined ? { provider: response.provider } : {}),
            inputTokens: response.usage.inputTokens,
            outputTokens: response.usage.outputTokens,
            ...(response.usage.costUsd !== undefined ? { costUsd: response.usage.costUsd } : estimateFields),
            ...(response.usage.requests !== undefined ? { requests: response.usage.requests } : {}),
            outcome: refused ? "provider-not-allowed" : "ok",
          }),
        );
        if (refused) {
          throw new ModelError({
            kind: "provider-not-allowed",
            message: "the reply came from a model or provider that is not allowed",
          });
        }
        return response;
      } finally {
        pendingCalls -= reserved;
        pendingCost -= estimate ?? 0;
      }
    },
  };
  const maxRequests = model.maxRequests?.bind(model);
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(maxRequests !== undefined ? { maxRequests } : {}),
    complete: wrapped.complete,
  };
}
