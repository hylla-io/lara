import {
  claudeCodeStripped, type ClaudeCodeStrippedOptions, fromEnv, type Ledger, type Model, type Request, withLimits,
} from "uttag";
import { TUTOR_SYSTEM_PROMPT } from "./prompt.ts";

/** Which model the tutor talks through, read from LARA_TUTOR. */
export type TutorChoice =
  | { kind: "claude-code"; model: "opus" }
  | { kind: "openrouter"; model: string; providers: string[] };

/**
 * Reads LARA_TUTOR: unset, empty or "claude-code:opus" is the stripped Claude Code harness on
 * opus; "openrouter:<model id>" is that model through OpenRouter, served only by the providers
 * in LARA_TUTOR_PROVIDERS (a comma list, required, in order of preference). Anything else is
 * refused with a reason.
 */
export function tutorChoice(env: Readonly<Record<string, string | undefined>>): TutorChoice | { error: string } {
  const raw = (env["LARA_TUTOR"] ?? "").trim();
  if (raw === "" || raw === "claude-code:opus") return { kind: "claude-code", model: "opus" };
  if (raw.startsWith("openrouter:")) {
    const model = raw.slice("openrouter:".length).trim();
    if (model === "") return { error: "LARA_TUTOR=openrouter: needs a model id after the colon" };
    const providers = (env["LARA_TUTOR_PROVIDERS"] ?? "").split(",").map((p) => p.trim()).filter((p) => p !== "");
    if (providers.length === 0) return { error: "LARA_TUTOR_PROVIDERS must name the providers allowed to serve the tutor" };
    return { kind: "openrouter", model, providers };
  }
  return { error: "LARA_TUTOR must be unset, claude-code:opus, or openrouter:<model id>" };
}

export interface TutorModelOptions {
  ledger: Ledger;
  now: () => number;
  /** Requests across the whole ledger. Required: the tutor never runs without a cap. */
  maxCalls: number;
  maxCostUsd?: number;
  /** Required with maxCostUsd. */
  estimateCostUsd?: (request: Request) => number;
  /** Required for every ledger but a memory one. */
  onLedgerError?: (error: unknown) => void;
  /** Seams for tests; the real makers by default. */
  makeClaude?: (options: ClaudeCodeStrippedOptions) => Model;
  makeEnv?: typeof fromEnv;
}

/**
 * The tutor's model, with limits and a ledger. The stripped Claude Code harness already
 * carries the tutor's system prompt, so the request's own copy is left off there; an
 * OpenRouter model gets it in the request. Throws when LARA_TUTOR is not understood or the
 * key for the chosen route is not set.
 */
export function tutorModel(env: Readonly<Record<string, string | undefined>>, options: TutorModelOptions): Model {
  const choice = tutorChoice(env);
  if ("error" in choice) throw new Error(choice.error);
  let inner: Model;
  let allowedProviders: string[] | undefined;
  if (choice.kind === "claude-code") {
    const made = (options.makeClaude ?? claudeCodeStripped)({ model: choice.model, systemPrompt: TUTOR_SYSTEM_PROMPT });
    inner = withoutSystem(made, TUTOR_SYSTEM_PROMPT);
  } else {
    const route = (options.makeEnv ?? fromEnv)({ env }).openRouter;
    if (route === undefined) throw new Error("OPENROUTER_API_KEY is not set");
    inner = route(choice.model, { allowedProviders: choice.providers });
    allowedProviders = choice.providers;
  }
  return withLimits(inner, {
    ledger: options.ledger,
    now: options.now,
    maxCalls: options.maxCalls,
    ...(inner.id !== undefined ? { allowedModels: [inner.id] } : {}),
    ...(allowedProviders !== undefined ? { allowedProviders } : {}),
    ...(options.maxCostUsd !== undefined ? { maxCostUsd: options.maxCostUsd } : {}),
    ...(options.estimateCostUsd !== undefined ? { estimateCostUsd: options.estimateCostUsd } : {}),
    ...(options.onLedgerError !== undefined ? { onLedgerError: options.onLedgerError } : {}),
  });
}

/** Leaves off a request's system text when it is the one the model already carries. */
function withoutSystem(model: Model, carried: string): Model {
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(model.maxRequests !== undefined ? { maxRequests: (r: Request) => model.maxRequests!(r) } : {}),
    complete(request) {
      if (request.system !== carried) return model.complete(request);
      const { system: _carried, ...rest } = request;
      return model.complete(rest);
    },
  };
}
