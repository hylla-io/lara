import { type Concept, shortHash } from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "./answer.ts";
import { EXTRACTOR } from "./assemble.ts";
import { addUsage, askTwice, CallLog, type Checked, settleLost, type Usage, userMessage } from "./call-log.ts";
import { jobFiles, type LostCall } from "./calls.ts";
import type { CostEstimate, Prices } from "./cost.ts";
import { type CandidateOptions, decisionId, definitionOf, type JoinCandidate, joinCandidates, refKey } from "./library-candidates.ts";
import { JOIN_VERDICTS, type JoinDecision, type JoinVerdict, type Library, saveLibrary } from "./library.ts";
import { hash53 } from "./seen.ts";
import type { StateStore } from "./state.ts";

/** The ledger tag of the library join's calls; each call adds its id. */
export const LIBRARY_JOIN_TAG = "lara-bok:library-join";
/** Pairs judged in one call. Small, so one bad answer costs little and the model keeps each pair in view. */
export const DEFAULT_BATCH_SIZE = 6;
/**
 * A "same" verdict is applied only with evidence beside the model's word: the names (titles or
 * aliases) match at least this well (karta's nameSimilarity; "Compact" and "Compact set" score 0.8)...
 */
export const DEFAULT_MIN_NAME_FOR_SAME = 0.8;
/**
 * ...and the definitions agree at least this well once common words are left out
 * (definitionAgreement). Words like "normal", "kernel" or "field" name different ideas in
 * different fields; their definitions there score below 0.1 in the tests, while two books'
 * definitions of compactness score above 0.3. Short of either, the pair waits for a person.
 */
export const DEFAULT_MIN_AGREEMENT_FOR_SAME = 0.25;

export const JOIN_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["verdicts"],
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["pair", "verdict", "general", "reason", "notation"],
        properties: {
          pair: { type: "string" },
          verdict: { type: "string", enum: [...JOIN_VERDICTS] },
          general: { type: ["string", "null"], enum: ["A", "B", null] },
          reason: { type: "string" },
          notation: { type: ["string", "null"] },
        },
      },
    },
  },
};

interface VerdictAnswer {
  pair: string;
  verdict: JoinVerdict;
  general: "A" | "B" | null;
  reason: string;
  notation: string | null;
}

export interface JoinBatch {
  /** A hash of the batch's pairs and their definitions: its answer in the call log belongs to this batch only. */
  key: string;
  pairs: JoinCandidate[];
  /** The message that asks about the batch. */
  message: string;
}

export interface JoinPlanOptions extends CandidateOptions {
  batchSize?: number;
}

export const JOIN_SYSTEM = [
  "You compare concepts from different books. Each pair gives concept A from one book and concept B from another, each with its name, kind, place and definition in its own book.",
  "For each pair answer one verdict:",
  "- same: the two definitions describe one concept, though the names or symbols may differ.",
  "- one-generalises-the-other: one concept includes the other as a special case; set general to A or B, the general one.",
  "- different: they are different concepts. A shared name is not a reason for same: the same word can name different ideas in different fields.",
  "Judge only from the definitions given, never from the names alone. Give a short reason in your own words.",
  "notation: for same or one-generalises-the-other, say briefly how the books write it differently (symbols, letters, words); null when they write it alike or for different.",
  "Answer every pair once, by its pair label.",
].join("\n");

/** The pairs still to judge, in batches with their messages. Pure: the same library gives the same batches. */
export function joinPlan(library: Library, o: JoinPlanOptions = {}): JoinBatch[] {
  const size = o.batchSize ?? DEFAULT_BATCH_SIZE;
  if (!Number.isInteger(size) || size < 1) throw new Error("the batch size must be a whole number of at least 1");
  const candidates = joinCandidates(library, o);
  const out: JoinBatch[] = [];
  for (let i = 0; i < candidates.length; i += size) {
    const pairs = candidates.slice(i, i + size);
    out.push({ key: shortHash(pairs.map((p) => `${refKey(p.a)}|${refKey(p.b)}|${p.basis}`).join(";")), pairs, message: batchMessage(library, pairs) });
  }
  return out;
}

function batchMessage(library: Library, pairs: readonly JoinCandidate[]): string {
  return pairs.map((p, i) => [`Pair p${i + 1}`, describe(library, "A", p.a.book, p.a.concept), describe(library, "B", p.b.book, p.b.concept)].join("\n")).join("\n\n");
}

function describe(library: Library, label: string, book: string, id: string): string {
  const b = library.books.find((x) => x.source.id === book)!;
  const c = b.graph.concepts.find((x) => x.id === id)!;
  const aliases = c.aliases && c.aliases.length > 0 ? `; also called ${c.aliases.join(", ")}` : "";
  return `${label}: "${c.title}"${aliases} (${c.kind}), in "${b.source.title}", ${placeOf(c)}. Definition: ${definitionOf(c)}`;
}

/** Where a concept is, in words: its first span's chapter, section and pages. */
export function placeOf(c: Concept): string {
  const s = c.spans[0];
  if (s === undefined) return "place unknown";
  const parts = [s.chapter, s.section, s.pages ? (s.pages.from === s.pages.to ? `page ${s.pages.from}` : `pages ${s.pages.from}-${s.pages.to}`) : undefined];
  const known = parts.filter((x): x is string => x !== undefined);
  return known.length === 0 ? "place unknown" : known.join(", ");
}

export interface JoinLibraryOptions extends JoinPlanOptions {
  library: Library;
  /** The library folder; the call log and the library file live there. */
  dir: string;
  model: Model;
  store: StateStore;
  /** Default DEFAULT_MIN_NAME_FOR_SAME. */
  minNameForSame?: number;
  /** Default DEFAULT_MIN_AGREEMENT_FOR_SAME. */
  minAgreementForSame?: number;
  maxOutputTokens?: number;
  estimateUsd?: (request: Request) => number;
  /** Ask again about a batch whose last call was lost or failed. Off by default: that call may have been paid. */
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  onBatch?: (done: number, total: number) => void;
}

export interface JoinLibraryResult {
  library: Library;
  /** Batches answered (asked, or replayed from the call log at no cost). */
  answered: number;
  /** Batches not asked because their last call was possibly paid and lost; asked again with retryLost. */
  skipped: number;
  usage: Usage;
}

const OTHER_JOIN = "lara-bok: the join call log belongs to another library; give another library folder";

/**
 * Asks the model about each batch of candidate pairs and records each verdict as a decision,
 * saving the library after every batch. Every call goes through a call log in the library
 * folder (an intent line synced before, the answer after), keyed by the batch's content, so a
 * run stopped anywhere goes on without paying again for an answer it already got. A batch
 * whose call was possibly paid and lost is skipped unless retryLost is set.
 */
export async function joinLibrary(o: JoinLibraryOptions): Promise<JoinLibraryResult> {
  const files = jobFiles(o.dir, "library-join");
  const log = await CallLog.open({
    store: o.store, path: files.calls, key: "library-join-v1", model: o.model, tag: LIBRARY_JOIN_TAG, otherJob: OTHER_JOIN,
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  let library = o.library;
  const batches = joinPlan(library, o);
  let answered = 0;
  let skipped = 0;
  for (const [i, batch] of batches.entries()) {
    const window = hash53(batch.key);
    if (log.blocked.has(window) && o.retryLost !== true) {
      skipped++;
      continue;
    }
    const check = (r: Response): Checked<VerdictAnswer[]> => readVerdicts(jsonOf(r), batch.pairs.length);
    const done = await askTwice(log, window, {
      system: JOIN_SYSTEM, json: { schema: JOIN_SCHEMA, name: "library_join" }, temperature: 0,
      ...(o.maxOutputTokens !== undefined ? { maxOutputTokens: o.maxOutputTokens } : {}),
    }, userMessage(batch.message), check, (u) => addUsage(usage, u));
    const need = { name: o.minNameForSame ?? DEFAULT_MIN_NAME_FOR_SAME, agreement: o.minAgreementForSame ?? DEFAULT_MIN_AGREEMENT_FOR_SAME };
    const fresh = batch.pairs.map((p, k) => decisionOf(p, done.ok ? done.value.find((v) => v.pair === `p${k + 1}`)! : null, done.ok ? [] : done.faults, need));
    const ids = new Set(fresh.map((d) => d.id));
    library = { ...library, decisions: [...library.decisions.filter((d) => !ids.has(d.id)), ...fresh] };
    await saveLibrary(o.store, o.dir, library);
    answered++;
    o.onBatch?.(i + 1, batches.length);
  }
  return { library, answered, skipped, usage };
}

/** The verdicts, or what is wrong: the shape, a pair missing or answered twice, a general side missing, a reason empty. */
export function readVerdicts(json: unknown, pairs: number): Checked<VerdictAnswer[]> {
  const faults = checkJson(JOIN_SCHEMA, json);
  if (faults.length > 0) return { ok: false, faults };
  const verdicts = (json as { verdicts: VerdictAnswer[] }).verdicts;
  const out: string[] = [];
  for (let k = 1; k <= pairs; k++) {
    const n = verdicts.filter((v) => v.pair === `p${k}`).length;
    if (n !== 1) out.push(`pair p${k} is answered ${n} times; answer it exactly once`);
  }
  for (const v of verdicts) {
    if (!/^p\d+$/u.test(v.pair) || Number(v.pair.slice(1)) > pairs || Number(v.pair.slice(1)) < 1) out.push(`pair "${v.pair.slice(0, 20)}" is not one of the pairs asked`);
    if (v.verdict === "one-generalises-the-other" && v.general === null) out.push(`pair ${v.pair}: say which side is general, A or B`);
    if (v.reason.trim() === "") out.push(`pair ${v.pair}: give a reason`);
  }
  return out.length > 0 ? { ok: false, faults: out } : { ok: true, value: verdicts };
}

function decisionOf(p: JoinCandidate, v: VerdictAnswer | null, faults: string[], need: { name: number; agreement: number }): JoinDecision {
  const base = {
    id: decisionId(p.a, p.b), a: p.a, b: p.b, basis: p.basis, scores: { name: round(p.name), definition: round(p.definition), agreement: round(p.agreement) }, by: { ...EXTRACTOR },
  };
  if (v === null) return { ...base, verdict: "undecided", reason: "", notation: null, faults };
  const held = v.verdict === "same" ? heldBecause(p, need) : undefined;
  return {
    ...base, verdict: v.verdict, reason: v.reason.trim(), notation: v.notation === null || v.notation.trim() === "" ? null : v.notation.trim(),
    ...(v.verdict === "one-generalises-the-other" && v.general !== null ? { general: v.general === "A" ? ("a" as const) : ("b" as const) } : {}),
    ...(held !== undefined ? { held } : {}),
  };
}

/**
 * Why a "same" verdict must wait for a person, or undefined when the evidence carries it: the
 * model's word alone never merges two concepts, so the names must match and the definitions
 * agree beyond common words.
 */
export function heldBecause(p: Pick<JoinCandidate, "name" | "agreement">, need: { name: number; agreement: number }): string | undefined {
  const nameOk = p.name >= need.name;
  const agreementOk = p.agreement >= need.agreement;
  if (nameOk && agreementOk) return undefined;
  const names = nameOk ? "the names match" : `the names differ (name score ${round(p.name)}, needs ${need.name})`;
  const definitions = agreementOk
    ? "the definitions agree"
    : `the definitions agree too little once common words are left out (score ${round(p.agreement)}, needs ${need.agreement})`;
  return `${names} and ${definitions}; a person must accept this join`;
}

/** One call per batch: its message and the instructions at 4 characters a token, and about 150 tokens a pair out; the worst case asks each batch twice. */
export function estimateLibraryJoin(library: Library, o: JoinPlanOptions & { prices?: Prices; charsPerToken?: number; outputTokensPerPair?: number } = {}): CostEstimate {
  const batches = joinPlan(library, o);
  const cpt = o.charsPerToken ?? 4;
  const perPair = o.outputTokensPerPair ?? 150;
  const inputTokens = batches.reduce((n, b) => n + Math.ceil((JOIN_SYSTEM.length + b.message.length) / cpt), 0);
  const outputTokens = batches.reduce((n, b) => n + b.pairs.length * perPair, 0);
  const worstIn = 2 * inputTokens + outputTokens + batches.length * 200;
  const worstOut = 2 * outputTokens;
  const usd = (p: Prices, i: number, out: number): number => (i * p.usdPerMillionInput + out * p.usdPerMillionOutput) / 1_000_000;
  return {
    windows: 0, calls: batches.length, inputTokens, outputTokens, worstCaseCalls: 2 * batches.length, worstCaseInputTokens: worstIn, worstCaseOutputTokens: worstOut,
    ...(o.prices ? { costUsd: usd(o.prices, inputTokens, outputTokens), worstCaseCostUsd: usd(o.prices, worstIn, worstOut) } : {}),
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

