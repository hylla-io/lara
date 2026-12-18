import { claudeCode, jsonlLedger, withLimits, type Ledger, type LedgerFile, type Model as UttagModel, type PrivateFiles, type Request, type Spawn } from 'uttag';
import { fromUttag } from './adapter.ts';
import { fail, ok, type Result } from './result.ts';
import type { Model } from './runner.ts';

/** One model to run: a Claude Code model alias and the prices its cost guess uses. */
export interface ModelSpec {
  /** The name in the results. */
  name: string;
  /** The Claude Code model: an alias such as "haiku" or a full model name. */
  model: string;
  /** USD per million tokens, used only to guess a call's cost before it is sent. */
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

/**
 * The built-in models. Prices are the highest list price of the models the alias may
 * name (Haiku 4.5 at 1/5, Sonnet 4.6 at 3/15 USD per million), so the guess errs high;
 * the ledger keeps the cost Claude Code reports.
 */
export const BUILT_IN_MODELS: Readonly<Record<string, ModelSpec>> = {
  haiku: { name: 'haiku', model: 'haiku', inputUsdPerMTok: 1, outputUsdPerMTok: 5 },
  sonnet: { name: 'sonnet', model: 'sonnet', inputUsdPerMTok: 3, outputUsdPerMTok: 15 },
};

/** The output a cost guess assumes for one call; larger than any reference answer. */
export const GUESSED_OUTPUT_TOKENS = 2000;

/** A cost guess made before sending: characters / 4 for input, a fixed output. */
export function estimateCostUsd(spec: ModelSpec, request: Request): number {
  const chars = (request.system ?? '').length + request.messages.reduce((a, m) => a + m.parts.reduce((b, p) => b + (p.type === 'text' ? p.text.length : 0), 0), 0);
  return (Math.ceil(chars / 4) * spec.inputUsdPerMTok + GUESSED_OUTPUT_TOKENS * spec.outputUsdPerMTok) / 1e6;
}

const NAME = /^[a-z][a-z0-9._-]*$/;

function specFrom(x: unknown, i: number): Result<ModelSpec> {
  if (typeof x === 'string') {
    const b = BUILT_IN_MODELS[x];
    return b ? ok(b) : fail(`model ${i + 1}: no built-in model "${x}"; built in: ${Object.keys(BUILT_IN_MODELS).join(', ')}`);
  }
  if (typeof x !== 'object' || x === null) return fail(`model ${i + 1}: write a built-in name or {"name", "model", "inputUsdPerMTok", "outputUsdPerMTok"}`);
  const o = x as Record<string, unknown>;
  if (typeof o.name !== 'string' || !NAME.test(o.name)) return fail(`model ${i + 1}: "name" must be lower-case letters, digits, ., _ or -`);
  if (typeof o.model !== 'string' || !NAME.test(o.model)) return fail(`model ${i + 1}: "model" must be a model alias or name`);
  for (const k of ['inputUsdPerMTok', 'outputUsdPerMTok'] as const) {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return fail(`model ${i + 1}: "${k}" must be a number above 0`);
  }
  return ok({ name: o.name, model: o.model, inputUsdPerMTok: o.inputUsdPerMTok as number, outputUsdPerMTok: o.outputUsdPerMTok as number });
}

/** Model specs from a JSON array (built-in names or objects), or from a comma list of built-in names. */
export function parseModelSpecs(text: string, isJson: boolean): Result<ModelSpec[]> {
  let items: unknown;
  if (isJson) {
    try {
      items = JSON.parse(text);
    } catch {
      return fail('the models file is not JSON');
    }
    if (!Array.isArray(items)) return fail('the models file must hold a JSON array');
  } else items = text.split(',').map((s) => s.trim()).filter(Boolean);
  const list = items as unknown[];
  if (list.length === 0) return fail('name at least one model');
  const out: ModelSpec[] = [];
  for (const [i, x] of list.entries()) {
    const s = specFrom(x, i);
    if (!s.ok) return s;
    if (out.some((o) => o.name === s.value.name)) return fail(`model "${s.value.name}" is named twice`);
    out.push(s.value);
  }
  return ok(out);
}

/**
 * A real model: Claude Code in safe mode, with no tools, no MCP servers and no saved
 * session. Its own system prompt is empty, so each call's system text is only what the
 * adapter sends: the role line and the form's primer.
 */
export function claudeModel(model: string, edges: { spawn?: Spawn; files?: PrivateFiles } = {}): UttagModel {
  return claudeCode({ model, systemPrompt: '', isolation: 'safe-mode', ...edges });
}

export const ledgerPathFor = (outPath: string): string => `${outPath}.ledger.jsonl`;

export interface BuildOptions {
  ledger: Ledger;
  capUsd: number;
  now: () => number;
  onLedgerError: (error: unknown) => void;
  /** The provider each reply must come from: "firstParty" (what Claude Code reports for its own service), or "scripted" in a dry run. */
  provider: string;
}

/** Wraps each model in withLimits: one ledger and one cap across all of them, then adapts it for the runner. */
export function limitedModels(models: readonly { spec: ModelSpec; base: UttagModel }[], o: BuildOptions): Model[] {
  return models.map(({ spec, base }) => {
    if (base.id === undefined) throw new Error(`model "${spec.name}" has no id`);
    const limited = withLimits(base, {
      ledger: o.ledger,
      maxCostUsd: o.capUsd,
      estimateCostUsd: (r) => estimateCostUsd(spec, r),
      allowedModels: [base.id],
      allowedProviders: [o.provider],
      onLedgerError: o.onLedgerError,
      now: o.now,
    });
    return fromUttag(spec.name, limited);
  });
}

/** The ledger beside the results file. */
export const fileLedger = (outPath: string, file?: LedgerFile): Ledger =>
  jsonlLedger({ path: ledgerPathFor(outPath), ...(file ? { file } : {}) });
