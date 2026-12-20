/**
 * Converting a region: the page sends a PNG of the region it marked, and the reader model reads
 * it as the kind the person asked for (text, LaTeX, Lean, a graph) or, for "auto", the kind it
 * finds fits among text, LaTeX and a graph. "image" keeps the picture as the result with no model
 * call. For "lean" the model gives LaTeX and a Lean statement; the math service then checks that
 * the statement elaborates. Every Lean failure is checked "not-run", never an error.
 *
 * A job runs in the background, one per region at a time, at most MAX_CONVERSIONS_AT_ONCE model
 * calls across regions (the rest wait, still converting), each under a time limit that aborts the
 * call and fails the region with a plain message. Its outcome is written as a
 * canvas.region.state entry: converted with the result, or failed with a plain message that
 * never quotes model output. Nothing survives a restart: recover() marks a region left
 * converting as failed.
 */
import type { Model } from "blicka";
import { BUSY_PROGRESS, isRecord, LEAN_NOTE_START, LEAN_TRUTH, type LeanResult, type LeanTruth, type RegionResult, readRegion, readTypedClaim, type Want } from "lara-delat";
import { CanvasInputError, type CanvasStore, type Region } from "./canvas.ts";
import type { MathDoor } from "./math.ts";

// The prompts, the schema, the check of a reply and the reading itself are shared with the page (lara-delat reading.ts).
export {
  AUTO_KINDS, checkReply, CONVERT_MAX_OUTPUT_TOKENS, CONVERT_SYSTEM, CONVERT_TAG, convertSchema, convertTask, LEAN_NOTE_START, LINES_FORM, type ModelReading, type Want,
} from "lara-delat";
export const RESTART_MESSAGE = "the server restarted before this conversion finished; convert again";
export const LEAN_BY = "Lean, through the math service (/lean/check-statement)";
/** How long one conversion may take before it is stopped and marked failed (--convert-timeout). */
export const DEFAULT_CONVERT_TIMEOUT_MS = 120_000;
/** Model calls for conversions at once, across every region; the rest wait, still "converting". */
export const MAX_CONVERSIONS_AT_ONCE = 2;

/** The plain message of a conversion stopped by the time limit. */
export function timeoutMessage(ms: number): string {
  return "the conversion took longer than " + Math.round(ms / 1000) + " seconds and was stopped; convert again";
}
/**
 * Words that make Lean run code or read files (include_str reads any file Lean may read), or
 * that are no part of a statement. A statement holding one is not sent: the math service's own
 * filter is a seat belt, and this is a second one.
 */
const NOT_A_STATEMENT = /#|:=|\b(include_str|run_cmd|run_tac|run_elab|set_option|initialize|builtin_initialize|import|macro|macro_rules|elab|elab_rules|syntax|notation|unsafe|implemented_by|extern|axiom|attribute|instance|namespace|universe|deriving|IO)\b/;

/** The note when Lean did not check a statement, and the result's lean field. */
export interface LeanStep {
  readonly lean: LeanResult;
  readonly note?: string;
}

const notRun = (statement: string, note: string): LeanStep => ({ lean: { statement, checked: "not-run" }, note });

/**
 * Lean ran past the math service's time limit (FUNDERA_LEAN_TIMEOUT, 60 s by default). The first
 * check after the service starts loads Mathlib, about 35 s on an idle Mac and more on a busy one,
 * so a cold start is the usual cause; the next check is quick.
 */
export const LEAN_TIMED_OUT_NOTE = 'Lean did not check this: Lean is likely still warming up. Try "Check again" in a minute.';
/**
 * Lean ran but said nothing about the statement (an abort, a library it could not load). The
 * reading was fine, so the learner is never told to convert again: only the check is tried again.
 * The page shows the part after "Lean did not check this: " (canvas-regions.ts, leanReason).
 */
export const LEAN_NO_VERDICT_NOTE = 'Lean did not check this: Lean could not check this right now. Try "Check again".';
/** The math service is busy with Lean (its warm-up holds Lean) and turned the check away (503). */
export const LEAN_BUSY_NOTE = 'Lean did not check this: Lean is busy warming up. Try "Check again" in a minute.';

/** The no-verdict note, with the service's plain reason when it gave one (it names no file and quotes nothing). */
export function leanNoVerdictNote(problem: unknown): string {
  if (typeof problem !== "string" || problem.trim() === "") return LEAN_NO_VERDICT_NOTE;
  const why = problem.replace(/\s+/gu, " ").trim().replace(/\.$/u, "").slice(0, 120);
  return 'Lean did not check this: Lean could not check this right now (' + why + '). Try "Check again".';
}

function parse(body: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(body) as unknown;
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/** One Lean message as text: its line when Lean gave one, then the message, at most 2000 characters. */
function leanMessage(e: unknown): string | null {
  if (typeof e === "string") return e.slice(0, 2000);
  if (!isRecord(e) || typeof e.message !== "string") return null;
  const at = typeof e.line === "number" ? "line " + e.line + ": " : "";
  return (at + e.message).slice(0, 2000);
}

/**
 * Asks the math service whether the statement elaborates; with no statement, first asks it to
 * build one from the LaTeX by rule. The statement kept is the one sent, never the service's
 * printed form. Any failure is checked "not-run" with a note saying why.
 */
export async function leanStep(math: MathDoor, statement: string, latex: string): Promise<LeanStep> {
  const status = await math.status();
  if (!status.ready) return notRun(statement, "Lean did not check this: the math service is not ready.");
  let lean = statement;
  if (lean === "" && latex !== "") {
    const built = await math.lean({ route: "skeleton", body: JSON.stringify({ latex, kind: "claim" }) });
    const doc = built.kind === "passed" && built.status === 200 ? parse(built.body) : null;
    if (doc !== null && typeof doc.lean === "string" && doc.lean.trim() !== "") lean = doc.lean.trim();
    else return notRun("", "Lean did not check this: no Lean statement could be built from the LaTeX.");
  }
  if (lean === "") return notRun("", "Lean did not check this: nothing was read as a statement.");
  if (lean.length > 20_000 || NOT_A_STATEMENT.test(lean)) return notRun(lean, "Lean did not check this: the statement holds words that are no part of a statement.");
  const answer = await math.lean({ route: "check-statement", body: JSON.stringify({ lean, truth: true }) });
  if (answer.kind !== "passed") return notRun(lean, "Lean did not check this: " + answer.message + ".");
  if (answer.status === 503) return notRun(lean, LEAN_BUSY_NOTE);
  const doc = answer.status === 200 ? parse(answer.body) : null;
  if (doc === null || typeof doc.elaborates !== "boolean") return notRun(lean, "Lean did not check this: the math service answered " + answer.status + ".");
  if (doc.elaborates) {
    const truth = leanTruth(doc.truth);
    return { lean: { statement: lean, checked: "yes", by: LEAN_BY, ...(truth !== null ? { truth } : {}) } };
  }
  // "no" is kept for a statement Lean refused with its reasons; anything else says it was not checked.
  if (doc.timed_out === true) return notRun(lean, LEAN_TIMED_OUT_NOTE);
  const errors = (Array.isArray(doc.errors) ? doc.errors : []).map(leanMessage).filter((m): m is string => m !== null).slice(0, 20);
  // No verdict: Lean ran but said nothing of the statement (verdict "none"; an older service sends no verdict).
  if (errors.length === 0) return notRun(lean, leanNoVerdictNote(doc.problem));
  return { lean: { statement: lean, checked: "no", by: LEAN_BY, ...(errors.length > 0 ? { errors } : {}) } };
}

/**
 * The service's truth attempt (fundera /lean/check-statement with truth: true) as the result keeps it:
 * the verdict, and the tactic for proved or refuted. Null when the service sent none (an older service,
 * or one that did not try) or sent one that does not read, so the page claims nothing about truth.
 */
export function leanTruth(v: unknown): LeanTruth | null {
  if (!isRecord(v) || typeof v.verdict !== "string" || !(LEAN_TRUTH as readonly string[]).includes(v.verdict)) return null;
  const verdict = v.verdict as LeanTruth["verdict"];
  if (verdict === "unknown") return { verdict };
  const tactic = typeof v.by === "string" && /^[a-z_]{1,40}$/u.test(v.by) ? v.by : undefined;
  return tactic === undefined ? { verdict } : { verdict, tactic };
}

/** model: the model that read it, as the provider named it (a fallback model when the first was refused). */
export type Outcome = { readonly ok: true; readonly result: RegionResult; readonly model?: string; readonly via?: string; readonly cost?: number } | { readonly ok: false; readonly error: string };

/** Reads one picture as the wanted kind. Never throws; a failure is a plain message for the person. */
export async function convertPicture(input: { model: Model | null; math: MathDoor; want: Want; base64: string; signal?: AbortSignal; onRetry?: (next: number) => void }): Promise<Outcome> {
  const { want } = input;
  if (want === "image") return { ok: true, result: { kind: "image" } };
  if (input.model === null) return { ok: false, error: "no reader is set up on the server" };
  const read = await readRegion({ model: input.model, want, base64: input.base64, ...(input.signal ? { signal: input.signal } : {}), ...(input.onRetry ? { onRetry: input.onRetry } : {}) });
  if (!read.ok) return { ok: false, error: read.error };
  const reading = read.reading;
  // Who read it, who served it and what it cost, for the card's "Read by … via … · $…" line.
  const by = { ...(read.model !== "" ? { model: read.model } : {}), ...(read.provider !== undefined ? { via: read.provider.slice(0, 64) } : {}), ...(read.costUsd !== undefined && read.costUsd <= 10 ? { cost: read.costUsd } : {}) };
  if (reading.result.kind !== "lean") return { ok: true, result: reading.result, ...by };
  const step = await leanStep(input.math, reading.statement, reading.result.latex ?? "");
  const note = [reading.result.note, step.note].filter((n): n is string => n !== undefined).join(" ").slice(0, 2000);
  return { ok: true, result: { ...reading.result, lean: step.lean, ...(note !== "" ? { note } : {}) }, ...by };
}

/** What a typed claim came to: the LaTeX read, Lean's verdict (the same LeanResult a section keeps), and a note. */
export type ClaimOutcome = { readonly ok: true; readonly latex: string; readonly lean: LeanResult; readonly note?: string } | { readonly ok: false; readonly error: string };

/**
 * A claim the person typed in proof practice, through the same path a section converted to Lean takes: the reader
 * turns it into a Lean statement (with no reader, the math service builds one from it as LaTeX, by rule), then the
 * math service checks it and tries to prove it or its negation. Never throws.
 */
export async function checkTypedClaim(input: { model: Model | null; math: MathDoor; text: string; signal?: AbortSignal }): Promise<ClaimOutcome> {
  const text = input.text.trim();
  if (text === "") return { ok: false, error: "write the claim first" };
  if (input.model === null) {
    const step = await leanStep(input.math, "", text);
    return { ok: true, latex: text, lean: step.lean, ...(step.note !== undefined ? { note: step.note } : {}) };
  }
  const read = await readTypedClaim({ model: input.model, text, ...(input.signal ? { signal: input.signal } : {}) });
  if (!read.ok) return { ok: false, error: read.error };
  const latex = read.reading.result.latex ?? "";
  const step = await leanStep(input.math, read.reading.statement, latex);
  const note = [read.reading.result.note, step.note].filter((n): n is string => n !== undefined && n !== "").join(" ").slice(0, 2000);
  return { ok: true, latex, lean: step.lean, ...(note !== "" ? { note } : {}) };
}

/** The reader's own note with any earlier Lean note taken off, then the new Lean note. */
export function withLeanNote(note: string | undefined, leanNote: string | undefined): string | undefined {
  const at = note?.indexOf(LEAN_NOTE_START) ?? -1;
  const reader = (at >= 0 ? note!.slice(0, at) : (note ?? "")).trim();
  const joined = [reader, leanNote ?? ""].filter((n) => n !== "").join(" ").slice(0, 2000);
  return joined === "" ? undefined : joined;
}

/** What "Check again" answers: the region with its new Lean verdict, or why it could not run. */
export type LeanRecheck = { readonly ok: true; readonly region: Region } | { readonly ok: false; readonly status: 404 | 409; readonly error: string; readonly message: string };

export interface Converter {
  /** Takes the region's one job slot; false when a job for it is running. */
  claim(page: string, id: string): boolean;
  /** Gives the slot back when the job did not start. */
  release(page: string, id: string): void;
  /** Runs the job for a claimed region in the background; the promise is for tests and never rejects. */
  run(job: { page: string; id: string; want: Want; base64: string; allCaps?: boolean }): Promise<void>;
  /** Marks every region left "converting" (by a server that stopped) as failed. */
  recover(): Promise<number>;
  /**
   * "Check again": runs only the Lean check of a converted Lean region again, on the statement it
   * holds. The reading (LaTeX, statement, the reader's note) stays; no model is called.
   */
  checkLeanAgain(page: string, id: string): Promise<LeanRecheck>;
}

export interface ConverterDeps {
  readonly canvas: CanvasStore;
  /** The reader's model; null when no reader is set up. Or the current one, read at each conversion (a choice changed in Settings, live-models.ts). */
  readonly model: Model | null | (() => Model | null);
  readonly math: MathDoor;
  readonly log: (line: string) => void;
  /** Told after a region is converted, so search can index its text. */
  readonly onConverted?: () => void;
  /** The time limit of one conversion; DEFAULT_CONVERT_TIMEOUT_MS when left out. */
  readonly timeoutMs?: number;
  /** Model calls at once; MAX_CONVERSIONS_AT_ONCE when left out. */
  readonly atOnce?: number;
  /** The clock of the time limit; the global timers when left out. */
  readonly timers?: Timers;
  /**
   * "I write in all caps": a text reading of the section's ink in ordinary case, its letters' sizes
   * deciding (handstil foldCapsFromInk). Asked only when the device that asked for the reading
   * writes in all caps; left out, the reader's text is kept as it came.
   */
  readonly capsFold?: (page: string, region: Region, text: string) => Promise<string>;
}

/** A timer edge, so a test can end a time limit without waiting. */
export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const globalTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export function createConverter(deps: ConverterDeps): Converter {
  const running = new Set<string>();
  const key = (page: string, id: string): string => page + "/" + id;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_CONVERT_TIMEOUT_MS;
  const atOnce = Math.max(1, deps.atOnce ?? MAX_CONVERSIONS_AT_ONCE);
  const timers = deps.timers ?? globalTimers;
  const modelNow = (): Model | null => (typeof deps.model === "function" ? deps.model() : deps.model);

  // A small queue: at most atOnce model calls; a job that waits stays "converting".
  let busy = 0;
  const queue: Array<() => void> = [];
  const slot = (): Promise<void> => {
    if (busy < atOnce) {
      busy += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => queue.push(resolve));
  };
  const freeSlot = (): void => {
    const next = queue.shift();
    if (next) next();
    else busy -= 1;
  };

  /** One model conversion under the time limit: the call is aborted and the outcome is a plain failure. */
  const timed = async (job: { page: string; id: string; want: Want; base64: string }): Promise<Outcome> => {
    await slot();
    const controller = new AbortController();
    let handle: unknown;
    const late = new Promise<Outcome>((resolve) => {
      handle = timers.set(() => {
        controller.abort();
        resolve({ ok: false, error: timeoutMessage(timeoutMs) });
      }, timeoutMs);
    });
    try {
      // A busy service is tried again (reader.ts): the region says so while it waits, and stays converting.
      const onRetry = (): void => void busyLine(job.page, job.id);
      return await Promise.race([convertPicture({ model: modelNow(), math: deps.math, want: job.want, base64: job.base64, signal: controller.signal, onRetry }), late]);
    } finally {
      timers.clear(handle);
      freeSlot();
    }
  };

  /** "The reading service is busy. Trying again…" on a region still converting; a failure to write it changes nothing. */
  const busyLine = async (page: string, id: string): Promise<void> => {
    try {
      const now = await deps.canvas.region(page, id);
      if (now === null || now.state !== "converting" || now.image === undefined || now.progress === BUSY_PROGRESS) return;
      await deps.canvas.setState(page, id, { state: "converting", image: now.image, progress: BUSY_PROGRESS });
    } catch {
      deps.log("lara-server: the busy line could not be written");
    }
  };

  const finish = async (page: string, id: string, outcome: Outcome, allCaps = false): Promise<void> => {
    const now: Region | null = await deps.canvas.region(page, id);
    // Removed, or the person set a result by hand meanwhile: their word stands.
    if (now === null || now.state !== "converting") return;
    if (outcome.ok && allCaps && deps.capsFold !== undefined && outcome.result.kind === "text" && typeof outcome.result.text === "string") {
      try {
        outcome = { ...outcome, result: { ...outcome.result, text: await deps.capsFold(page, now, outcome.result.text) } };
      } catch {
        deps.log("lara-server: the all-caps reading could not be applied; the reader's text is kept");
      }
    }
    if (outcome.ok) {
      const settings = await deps.canvas.settings();
      try {
        const model =
          outcome.result.kind !== "image"
            ? { ...(outcome.model !== undefined ? { model: outcome.model.slice(0, 200) } : {}), ...(outcome.via !== undefined ? { via: outcome.via } : {}), ...(outcome.cost !== undefined ? { cost: outcome.cost } : {}) }
            : {};
        await deps.canvas.setState(page, id, { state: "converted", result: outcome.result, by: "reader", ...model }, { hideStrokes: settings.ink.keep === "drop-after-convert" });
      } catch (e) {
        if (!(e instanceof CanvasInputError)) throw e;
        await deps.canvas.setState(page, id, { state: "failed", error: "the reader's answer is too large to keep; mark a smaller region" });
        return;
      }
      deps.onConverted?.();
    } else await deps.canvas.setState(page, id, { state: "failed", error: outcome.error });
  };

  return {
    claim(page, id) {
      if (running.has(key(page, id))) return false;
      running.add(key(page, id));
      return true;
    },
    release: (page, id) => void running.delete(key(page, id)),
    async run(job) {
      try {
        const outcome = job.want === "image" ? await convertPicture({ model: modelNow(), math: deps.math, want: "image", base64: job.base64 }) : await timed(job);
        await finish(job.page, job.id, outcome, job.allCaps === true);
      } catch (e) {
        deps.log("lara-server: a conversion stopped (" + (e as Error).name + ")");
        try {
          await finish(job.page, job.id, { ok: false, error: "the conversion stopped on the server; convert again" });
        } catch {
          deps.log("lara-server: a failed conversion could not be recorded");
        }
      } finally {
        running.delete(key(job.page, job.id));
      }
    },
    async checkLeanAgain(page, id) {
      const region = await deps.canvas.region(page, id);
      if (region === null) return { ok: false, status: 404, error: "not-found", message: "the page has no region " + id };
      const result = region.result;
      if (region.state !== "converted" || result?.kind !== "lean" || ((result.lean?.statement ?? "") === "" && (result.latex ?? "") === "")) {
        return { ok: false, status: 409, error: "no-lean", message: region.state === "converting" ? "this region is converting now; check it when it is done" : "the region holds no Lean statement to check" };
      }
      if (running.has(key(page, id))) return { ok: false, status: 409, error: "busy", message: "this region is being converted or checked now; wait for it to finish" };
      running.add(key(page, id));
      {
        try {
          const step = await leanStep(deps.math, result.lean?.statement ?? "", result.latex ?? "");
          const now = await deps.canvas.region(page, id);
          if (now === null) return { ok: false, status: 404, error: "not-found", message: "the page has no region " + id };
          // The person changed the result meanwhile: their word stands.
          if (now.state !== "converted" || now.result?.kind !== "lean" || now.result.lean?.statement !== result.lean?.statement) {
            return { ok: false, status: 409, error: "busy", message: "the region changed while Lean checked it; check again" };
          }
          const note = withLeanNote(now.result.note, step.note);
          const { note: _old, ...rest } = now.result;
          const next = { ...rest, lean: step.lean, ...(note !== undefined ? { note } : {}) };
          const kept = await deps.canvas.setState(page, id, { state: "converted", result: next });
          return { ok: true, region: kept ?? now };
        } finally {
          running.delete(key(page, id));
        }
      }
    },
    async recover() {
      let n = 0;
      for (const r of await deps.canvas.converting()) {
        if (running.has(key(r.page, r.id))) continue;
        if ((await deps.canvas.setState(r.page, r.id, { state: "failed", error: RESTART_MESSAGE })) !== null) n += 1;
      }
      return n;
    },
  };
}
