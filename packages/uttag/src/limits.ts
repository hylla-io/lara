import { isModelError, ModelError, refusedBeforeUse } from "./errors.ts";
import { type Ledger, type LedgerEntry, type LedgerMessage, type LedgerWhy, ledgerMessages } from "./ledger.ts";
import type { EmbedRequest, EmbedResponse, Embedder } from "./embed.ts";
import type { Model, Request, Response, Usage } from "./types.ts";

/** The caps and checks that hold for every kind of call: chat and embedding alike. */
interface SharedLimits {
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
  /**
   * The one provider every call goes to (a model straight to one company's API): booked on a failed call too, where no
   * reply names it. Left out, a failed call is booked with no provider.
   */
  readonly provider?: string;
  readonly ledger: Ledger;
  /**
   * Called when the ledger cannot record a call. The call's outcome stands: a good
   * response is still returned. Required for every ledger but memoryLedger.
   */
  readonly onLedgerError?: (error: unknown) => void;
  /** The clock for ledger entries. */
  readonly now: () => number;
  /** Also record the content sent (prompts, images, texts to embed). Off by default. */
  readonly recordContent?: boolean;
}

export interface LimitsOptions extends SharedLimits {
  /** A cost guess made before sending, checked against maxCostUsd. Required with maxCostUsd. */
  readonly estimateCostUsd?: (request: Request) => number;
}

export interface EmbedLimitsOptions extends SharedLimits {
  /** A cost guess made before sending, checked against maxCostUsd. Required with maxCostUsd. */
  readonly estimateCostUsd?: (request: EmbedRequest) => number;
}

/** What the guard needs to know of a reply, whatever kind of call made it. */
interface Answered {
  readonly model: string;
  readonly models?: readonly string[];
  readonly provider?: string;
  readonly providers?: readonly string[];
  readonly usage: Usage;
}

interface GuardedCall<R extends Answered> {
  readonly id: string | undefined;
  readonly tag: string | undefined;
  readonly reserved: number;
  readonly estimate: number | undefined;
  readonly content: () => { system?: string; messages: LedgerMessage[] };
  readonly operation?: LedgerEntry["operation"];
  readonly send: () => Promise<R>;
}

/** Reservations not yet in the ledger, and the turn in which the next one is checked. */
interface Gate {
  turn: Promise<unknown>;
  pendingCalls: number;
  pendingCost: number;
}

/**
 * One gate per ledger, whichever wrappers use it: a chat model and an embedder over one ledger
 * reserve in the same turn and see each other's reservations, so calls made at the same moment
 * cannot both take the last slot. A ledger with a key (jsonlLedger: its resolved file path) shares
 * the gate of every ledger with that key, so two ledger objects over one file count as one; a
 * ledger with no key (memoryLedger) is its own, keyed weakly so a dropped ledger takes its gate
 * with it.
 */
const gates = new WeakMap<Ledger, Gate>();
const keyedGates = new Map<string, Gate>();

function gateOf(ledger: Ledger): Gate {
  const key = ledger.key;
  let gate = key !== undefined ? keyedGates.get(key) : gates.get(ledger);
  if (gate === undefined) {
    gate = { turn: Promise.resolve(), pendingCalls: 0, pendingCost: 0 };
    if (key !== undefined) keyedGates.set(key, gate);
    else gates.set(ledger, gate);
  }
  return gate;
}

/**
 * The guard both wrappers build: reservations are made in turn on the ledger's one gate,
 * and every call is recorded once.
 */
function guard(options: SharedLimits & { readonly estimateCostUsd?: unknown }): <R extends Answered>(call: GuardedCall<R>) => Promise<R> {
  if (options.maxCostUsd !== undefined && options.estimateCostUsd === undefined) {
    throw new Error(
      "withLimits: maxCostUsd needs estimateCostUsd, because a provider may not report a call's cost",
    );
  }
  if (options.ledger.kind !== "memory" && options.onLedgerError === undefined) {
    throw new Error("withLimits: this ledger can fail to write, so pass onLedgerError to hear about it");
  }
  const gate = gateOf(options.ledger);

  async function reserve(id: string | undefined, requests: number, estimate: number): Promise<string | undefined> {
    const turn = gate.turn.then(async () => {
      const reason = await refusal(id, requests, estimate);
      if (reason === undefined) {
        gate.pendingCalls += requests;
        gate.pendingCost += estimate;
      }
      return reason;
    });
    gate.turn = turn.catch(() => undefined);
    return turn;
  }

  async function refusal(id: string | undefined, requests: number, estimate: number): Promise<string | undefined> {
    if (options.allowedModels !== undefined && (id === undefined || !options.allowedModels.includes(id))) {
      return `model ${id ?? "(no id)"} is not in allowedModels`;
    }
    if (options.maxCalls === undefined && options.maxCostUsd === undefined) return undefined;
    let calls = gate.pendingCalls;
    let spent = gate.pendingCost;
    for (const e of await options.ledger.entries()) {
      if (e.outcome === "refused-by-limits") continue;
      calls += e.requests ?? 1;
      if (options.maxCostUsd !== undefined) {
        const cost = counted(e);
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

  function entry(
    call: GuardedCall<Answered>,
    fields: Omit<LedgerEntry, "at" | "tag" | "system" | "messages" | "operation">,
  ): LedgerEntry {
    return {
      at: options.now(),
      ...(call.tag !== undefined ? { tag: call.tag } : {}),
      ...(call.operation !== undefined ? { operation: call.operation } : {}),
      ...fields,
      ...(options.recordContent === true ? call.content() : {}),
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
  function notAllowed(response: Answered): boolean {
    const allowedModels = options.allowedResponseModels;
    if (allowedModels !== undefined && ![response.model, ...(response.models ?? [])].every((m) => allowedModels.includes(m))) {
      return true;
    }
    const allowedProviders = options.allowedProviders;
    if (allowedProviders === undefined) return false;
    if (response.provider === undefined) return true;
    return ![response.provider, ...(response.providers ?? [])].every((p) => allowedProviders.includes(p));
  }

  return async function run<R extends Answered>(call: GuardedCall<R>): Promise<R> {
    const name = call.id ?? "(no id)";
    const estimateFields = call.estimate !== undefined ? { costEstimateUsd: call.estimate } : {};
    const reason = await reserve(call.id, call.reserved, call.estimate ?? 0);
    if (reason !== undefined) {
      await record(entry(call, { model: name, inputTokens: 0, outputTokens: 0, outcome: "refused-by-limits" }));
      throw new ModelError({ kind: "refused-by-limits", message: reason });
    }
    try {
      let response: R;
      try {
        response = await call.send();
      } catch (error) {
        // Turned away with an error status before anything ran: nothing was used, so it costs nothing (no estimate).
        const unused = refusedBeforeUse(error);
        // Answered and billed, but the answer failed (out of room, cut short, not readable): booked at what the provider
        // reported, never at the estimate, and with why in numbers.
        const billed = isModelError(error) ? billedFields(error) : undefined;
        await record(
          entry(call, {
            model: name,
            ...(options.provider !== undefined ? { provider: options.provider } : {}),
            inputTokens: 0,
            outputTokens: 0,
            ...(unused ? { costUsd: 0 } : billed?.costUsd !== undefined ? {} : estimateFields),
            ...(isModelError(error) && error.spent !== undefined
              ? { inputTokens: error.spent.inputTokens, ...(error.spent.costUsd !== undefined ? { costUsd: error.spent.costUsd } : {}) }
              : {}),
            ...(billed !== undefined ? billed : {}),
            ...(isModelError(error) && error.requests !== undefined ? { requests: error.requests } : {}),
            outcome: isModelError(error) ? error.kind : "error",
            ...(isModelError(error) ? { why: whyOf(error) } : {}),
          }),
        );
        throw error;
      }
      const refused = notAllowed(response);
      await record(
        entry(call, {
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
      gate.pendingCalls -= call.reserved;
      gate.pendingCost -= call.estimate ?? 0;
    }
  };
}

/**
 * What a failed call that the provider answered and billed used: its reported tokens and cost, with the parts that
 * succeeded before it (spent) added. Undefined when the error carries no usage.
 */
function billedFields(error: ModelError): { inputTokens: number; outputTokens: number; costUsd?: number } | undefined {
  const u = error.usage;
  if (u === undefined) return undefined;
  const before = error.spent;
  const cost = u.costUsd !== undefined && (before === undefined || before.costUsd !== undefined) ? u.costUsd + (before?.costUsd ?? 0) : undefined;
  return { inputTokens: u.inputTokens + (before?.inputTokens ?? 0), outputTokens: u.outputTokens, ...(cost !== undefined ? { costUsd: cost } : {}) };
}

/** Why a call failed, for the ledger: its kind, status, why the model stopped, and its token counts. Never content. */
function whyOf(error: ModelError): LedgerWhy {
  return {
    kind: error.kind,
    ...(error.status !== undefined ? { status: error.status } : {}),
    ...(error.finish !== undefined ? { finish: error.finish } : {}),
    ...(error.usage !== undefined ? { completionTokens: error.usage.outputTokens } : {}),
    ...(error.usage?.reasoningTokens !== undefined ? { reasoningTokens: error.usage.reasoningTokens } : {}),
  };
}

/**
 * The spend an entry counts for against maxCostUsd. A finished call counts at its reported
 * cost, else its estimate. A failed call's reported cost covers only the parts that answered,
 * and the part that failed may be billed too, so it counts at no less than its estimate.
 */
function counted(e: LedgerEntry): number | undefined {
  if (e.outcome === "ok" || e.outcome === "provider-not-allowed") return e.costUsd ?? e.costEstimateUsd;
  if (e.costUsd === undefined) return e.costEstimateUsd;
  return Math.max(e.costUsd, e.costEstimateUsd ?? 0);
}

/**
 * Wraps a model so a call that would pass a cap is refused before it is sent, a reply
 * from a model or provider not allowed is refused after it comes, and every call is
 * recorded in the ledger. Throws at once on a setup it cannot keep safe.
 */
export function withLimits(model: Model, options: LimitsOptions): Model {
  const run = guard(options);
  const maxRequests = model.maxRequests?.bind(model);
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(maxRequests !== undefined ? { maxRequests } : {}),
    complete(request): Promise<Response> {
      return run({
        id: model.id,
        tag: request.tag,
        reserved: Math.max(1, model.maxRequests?.(request) ?? 1),
        estimate: options.estimateCostUsd?.(request),
        content: () => ({
          ...(request.system !== undefined ? { system: request.system } : {}),
          messages: ledgerMessages(request.messages),
        }),
        send: () => model.complete(request),
      });
    },
  };
}

/**
 * The same caps, allow-lists and ledger for an embedder. Pass the same ledger as the chat
 * model's, and both kinds of call count against one budget. A call that will send several
 * batches reserves every one of them before the first is sent.
 */
export function withEmbedLimits(embedder: Embedder, options: EmbedLimitsOptions): Embedder {
  const run = guard(options);
  const maxRequests = embedder.maxRequests?.bind(embedder);
  return {
    ...(embedder.id !== undefined ? { id: embedder.id } : {}),
    ...(maxRequests !== undefined ? { maxRequests } : {}),
    embed(request): Promise<EmbedResponse> {
      return run({
        id: embedder.id,
        tag: request.tag,
        reserved: Math.max(1, embedder.maxRequests?.(request) ?? 1),
        estimate: options.estimateCostUsd?.(request),
        operation: "embed",
        content: () => ({ messages: [{ role: "user", parts: request.texts.map((text) => ({ type: "text" as const, text })) }] }),
        send: () => embedder.embed(request),
      });
    },
  };
}
