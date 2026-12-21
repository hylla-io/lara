/**
 * The notebook endpoints of the page: pages, the reader, readings and their corrections, the
 * spending view and the math door. Pure request handling over the stores and edges it is given;
 * the server has checked Host, Origin and the content type before a write reaches here.
 *
 * Errors are JSON { error, message }. A message never carries model output or a secret.
 */
import { type Block, emptyStyle, learnFrom, read, STYLE_VERSION, type StyleSheet } from "blicka";
import { isPageId, isRecord } from "lara-delat";
import { isModelError } from "uttag";
import type { TextFile } from "./files.ts";
import { isMathOp, MAX_MATH_BODY, type MathDoor } from "./math.ts";
import { PageInputError, type PageStore } from "./pages.ts";
import type { Reader } from "./reader.ts";
import type { Recovery } from "./recover.ts";
import { perRead } from "./model-prices.ts";
import { type CorrectionReason, parseBlocks, parseBox, parseReason, parseStrokeIds, ReadingInputError, type ReadingStore } from "./readings.ts";

export const API_PAGES = "/api/pages";
/** The notes deleted for good that a safety copy still holds (recover.ts); no screen asks. */
export const API_PAGES_RECOVERABLE = API_PAGES + "/recoverable";
export const API_CONFIG = "/api/config";
export const API_READ = "/api/read";
export const API_READINGS = "/api/readings";
export const API_MATH = "/api/math/";

/** The base64 of an image of at most about 6 MB. */
const MAX_IMAGE_BASE64 = 8 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface NotebookDeps {
  readonly pages: PageStore;
  readonly readings: ReadingStore;
  readonly reader: Reader;
  readonly math: MathDoor;
  /** The person's style sheet, data/style.json. */
  readonly style: TextFile;
  readonly maxUsdPerDay: number;
  readonly spentToday: () => Promise<number>;
  /** Search by meaning's facts for GET /api/config (CONTRACT.md, "Config"); left out when absent. */
  readonly embeddings?: () => Promise<unknown>;
  /** Told after a page is deleted for good, to clear what was made from it (purge-derived.ts). */
  readonly purged?: () => void;
  /** Bringing back a note deleted for good, from the safety copies (recover.ts); for scripts/pages-recover.ts alone. */
  readonly recovery?: Recovery;
  readonly log: (line: string) => void;
}

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

/** The style sheet in the file; empty when there is none; null when the file does not read. */
export async function loadStyle(file: TextFile): Promise<StyleSheet | null> {
  try {
    const text = await file.read();
    if (text === null) return emptyStyle();
    const value = JSON.parse(text) as unknown;
    if (!isRecord(value) || value.version !== STYLE_VERSION || !Array.isArray(value.confusables) || !Array.isArray(value.corrections)) return null;
    return value as unknown as StyleSheet;
  } catch {
    return null;
  }
}

/**
 * Only each pair's verdict from a check-steps answer: its reason and counterexample can show the
 * learner the right line, which the page must not receive. null when the answer does not read.
 */
export function stepVerdicts(body: string): { from: number; to: number; verdict: string }[] | null {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(doc) || !Array.isArray(doc.pairs)) return null;
  const out: { from: number; to: number; verdict: string }[] = [];
  for (const p of doc.pairs) {
    if (!isRecord(p) || !Number.isSafeInteger(p.from) || !Number.isSafeInteger(p.to) || typeof p.verdict !== "string") return null;
    out.push({ from: p.from as number, to: p.to as number, verdict: p.verdict });
  }
  return out;
}

export type StepsAnswer =
  | { readonly ok: true; readonly pairs: { from: number; to: number; verdict: string }[] }
  | { readonly ok: false; readonly status: number; readonly error: string; readonly message: string };

/**
 * check-steps through the math door, verdicts only. Any body the service sends here can quote the
 * right line, so none is passed on: a 200 gives only the verdicts, and every other status a fixed
 * answer. The notebook's route and the canvas's "check my steps" both ask through this.
 */
export async function checkSteps(math: MathDoor, body: string): Promise<StepsAnswer> {
  if (body.length > MAX_MATH_BODY) return { ok: false, status: 413, error: "too-large", message: "a math request is at most 256 kB" };
  const answer = await math.call({ op: "check-steps", body });
  if (answer.kind === "no-math") return { ok: false, status: 503, error: "no-math", message: answer.message };
  if (answer.status === 400 || answer.status === 413 || answer.status === 422) return { ok: false, status: 422, error: "bad-steps", message: "the math service could not read these steps" };
  if (answer.status !== 200) return { ok: false, status: 503, error: "no-math", message: "the math service could not check these steps" };
  const pairs = stepVerdicts(answer.body);
  return pairs === null ? { ok: false, status: 503, error: "no-math", message: "the math service's answer did not read" } : { ok: true, pairs };
}

/** Whether a path is one this module answers. */
export function isNotebookPath(path: string): boolean {
  return path === API_PAGES || path.startsWith(API_PAGES + "/") || path === API_CONFIG || path === API_READ || path === API_READINGS || path.startsWith(API_READINGS + "/") || path.startsWith(API_MATH);
}

export interface Notebook {
  /** A GET; null when the path is not one of these. */
  get(path: string, query: URLSearchParams): Promise<Response | null>;
  /** A POST with its body text; null when the path is not one of these. */
  post(path: string, raw: string): Promise<Response | null>;
  /**
   * A canvas region's result corrected by the person: kept as a reading.correct entry aimed at
   * the region, and a "misread" teaches the style sheet, as a reading's correction does.
   */
  correctRegion(options: { page: string; region: string; before: readonly Block[]; after: readonly Block[]; reason: CorrectionReason }): Promise<void>;
}

export function createNotebook(deps: NotebookDeps): Notebook {
  // Corrections teach one at a time, so two cannot overwrite each other's lesson.
  let styleTurn: Promise<unknown> = Promise.resolve();

  const config = async (): Promise<Response> => {
    const r = deps.reader;
    let spentUsdToday = 0;
    try {
      spentUsdToday = await deps.spentToday();
    } catch {
      deps.log("lara-server: the ledger could not be read");
    }
    return json(200, {
      reader: r.ready ? { ready: true, kind: r.kind ?? "openrouter", model: r.modelName, providers: r.providers, perRead: perRead(r.kind ?? "openrouter", r.modelName) } : { ready: false, kind: r.kind ?? "openrouter", why: r.why },
      math: await deps.math.status(),
      limits: { maxUsdPerDay: deps.maxUsdPerDay, spentUsdToday },
      ...(deps.embeddings !== undefined ? { embeddings: await deps.embeddings() } : {}),
    });
  };

  const readPage = async (body: unknown): Promise<Response> => {
    const r = deps.reader;
    if (!r.ready) return problem(503, "no-reader", "the reader is not set up: " + r.why);
    if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
    if (!isPageId(body.page)) return problem(400, "bad-request", "page must be a page id");
    const strokeIds = parseStrokeIds(body.strokeIds);
    const box = parseBox(body.box);
    const image = body.image;
    if (!isRecord(image) || image.mediaType !== "image/png") return problem(400, "bad-request", 'image.mediaType must be "image/png"');
    if (typeof image.data !== "string") return problem(400, "bad-request", "image.data must be base64 of at most 6 MB");
    if (image.data.length > MAX_IMAGE_BASE64) return problem(413, "too-large", "the picture is larger than 6 MB; select less and read again");
    if (!BASE64.test(image.data)) return problem(400, "bad-request", "image.data must be base64 of at most 6 MB");
    const style = await loadStyle(deps.style);
    if (style === null) deps.log("lara-server: style.json does not read; reading without it");
    let reading;
    try {
      reading = await read({ kind: "image", mediaType: "image/png", data: image.data }, { model: r.model, ...(style ? { style } : {}), tag: "lara-read" });
    } catch (e) {
      if (isModelError(e, "refused-by-limits")) return problem(402, "limit", "reading this would pass the spending cap for today");
      deps.log("lara-server: a reading failed (" + (isModelError(e) ? e.kind : (e as Error).name) + ")");
      return problem(502, "reader-failed", "the reader could not read this; try again");
    }
    let record;
    try {
      record = await deps.readings.add({ page: body.page, strokeIds, box, reading });
    } catch (e) {
      if (e instanceof ReadingInputError) return problem(502, "reader-failed", "the reading is too large to keep");
      throw e;
    }
    return json(200, { id: record.id, reading: record.reading });
  };

  const learn = (before: readonly Block[], after: readonly Block[]): Promise<unknown> => {
    const run = styleTurn.then(async () => {
      const style = await loadStyle(deps.style);
      // A style file that does not read is left alone rather than replaced by one lesson.
      if (style === null) {
        deps.log("lara-server: style.json does not read; this correction teaches nothing");
        return;
      }
      const next = learnFrom({ style, reading: { blocks: before }, corrected: { blocks: after }, reason: "misread" });
      await deps.style.write(JSON.stringify(next, null, 2) + "\n");
    });
    styleTurn = run.catch(() => undefined);
    return run;
  };

  /** Only a "misread" teaches; a style file that cannot be written leaves the correction kept. */
  const teach = async (reason: CorrectionReason, before: readonly Block[], after: readonly Block[]): Promise<void> => {
    if (reason !== "misread") return;
    try {
      await learn(before, after);
    } catch {
      deps.log("lara-server: style.json could not be written");
    }
  };

  const correct = async (id: string, body: unknown): Promise<Response> => {
    if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
    const blocks = parseBlocks(body.blocks);
    const reason = parseReason(body.reason);
    const done = await deps.readings.correct({ id, blocks, reason });
    if (done === null) return problem(404, "not-found", "no reading has this id");
    await teach(reason, done.before.corrected?.blocks ?? done.before.reading.blocks, blocks);
    return json(200, { reading: done.after });
  };

  const correctRegion: Notebook["correctRegion"] = async ({ page, region, before, after, reason }) => {
    await deps.readings.correctRegion({ page, region, blocks: after, reason });
    await teach(reason, before, after);
  };

  const math = async (op: string, raw: string): Promise<Response> => {
    if (!isMathOp(op)) return problem(404, "not-found", "no such math operation");
    if (raw.length > MAX_MATH_BODY) return problem(413, "too-large", "a math request is at most 256 kB");
    if (op === "check-steps") {
      const steps = await checkSteps(deps.math, raw);
      return steps.ok ? json(200, { pairs: steps.pairs }) : problem(steps.status, steps.error, steps.message);
    }
    const answer = await deps.math.call({ op, body: raw });
    if (answer.kind === "no-math") return problem(503, "no-math", answer.message);
    return new Response(answer.body, { status: answer.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  };

  const get = async (path: string, query: URLSearchParams): Promise<Response | null> => {
    if (path === API_PAGES) return json(200, await deps.pages.listAll());
    if (path === API_PAGES_RECOVERABLE) return deps.recovery === undefined ? null : json(200, { recoverable: await deps.recovery.list() });
    const erased = /^\/api\/pages\/([^/]+)\/erased$/.exec(path);
    if (erased) return json(200, { page: erased[1], erased: await deps.pages.erased(erased[1]!) });
    if (path === API_CONFIG) return config();
    if (path === API_READINGS) {
      const page = query.get("page") ?? "";
      if (!isPageId(page)) return problem(400, "bad-request", "page must be a page id");
      return json(200, { readings: await deps.readings.list(page) });
    }
    return null;
  };

  const post = async (path: string, raw: string): Promise<Response | null> => {
    if (path.startsWith(API_MATH)) return math(path.slice(API_MATH.length), raw);
    let body: unknown;
    let isJson = true;
    try {
      body = JSON.parse(raw);
    } catch {
      isJson = false;
    }
    try {
      // Remove and restore read no body: one sent without a body (or with any) is answered the same.
      const remove = /^\/api\/pages\/([^/]+)\/remove$/.exec(path);
      if (remove) return (await deps.pages.remove(remove[1]!)) ? json(200, { ok: true }) : problem(404, "not-found", "no page has this id");
      const restore = /^\/api\/pages\/([^/]+)\/restore$/.exec(path);
      if (restore) return (await deps.pages.restore(restore[1]!)) ? json(200, { ok: true }) : problem(404, "not-found", "no deleted page has this id");
      // Delete for good (lara-delat purge.ts): only a deleted page; reads no body, as remove and restore.
      const purge = /^\/api\/pages\/([^/]+)\/purge$/.exec(path);
      if (purge) {
        const done = await deps.pages.purge(purge[1]!);
        if (done === "live") return problem(409, "page-live", "Only a deleted note can be deleted for good. Delete it first.");
        if (done !== "purged") return problem(404, "not-found", "no deleted page has this id");
        deps.purged?.();
        return json(200, { ok: true });
      }
      // A note deleted for good, brought back from the safety copies as a new note (recover.ts); reads no body.
      const back = /^\/api\/pages\/([^/]+)\/recover$/.exec(path);
      if (back && deps.recovery !== undefined) {
        const done = await deps.recovery.recover(back[1]!);
        if (done === "unknown") return problem(404, "not-found", "no note of this id was deleted for good");
        if (done === "gone") return problem(410, "gone", "no safety copy holds this note any more");
        return json(200, { ok: true, ...done });
      }
      if (!isJson) return problem(400, "bad-request", "the body is not JSON");
      if (path === API_PAGES) {
        if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
        const page = await deps.pages.create(body.title === undefined ? {} : { title: body.title as string });
        return json(200, { page });
      }
      const rename = /^\/api\/pages\/([^/]+)\/rename$/.exec(path);
      if (rename) {
        if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
        const page = await deps.pages.rename({ id: rename[1]!, title: body.title as string });
        return page === null ? problem(404, "not-found", "no page has this id") : json(200, { page });
      }
      const show = /^\/api\/pages\/([^/]+)\/show$/.exec(path);
      if (show) {
        if (!isRecord(body)) return problem(400, "bad-request", "send { ids }");
        return json(200, { shown: await deps.pages.showStrokes(show[1]!, body.ids as string[]) });
      }
      if (path === API_READ) return await readPage(body);
      const fix = /^\/api\/readings\/([^/]+)\/correct$/.exec(path);
      if (fix) return await correct(fix[1]!, body);
      return null;
    } catch (e) {
      if (e instanceof PageInputError || e instanceof ReadingInputError) return problem(400, "bad-request", e.message);
      if ((e as Error).name === "CapError") return problem(507, "full", (e as Error).message);
      throw e;
    }
  };

  return { get, post, correctRegion };
}
