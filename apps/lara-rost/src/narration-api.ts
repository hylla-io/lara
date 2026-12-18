/**
 * The narration-making API as one request handler, for this program's own page and for a larger server to mount:
 *   GET  /api/voices                  keys present (by variable name), today's spend and cap, voices, the recommended
 *                                     ones, prices, scenes
 *   POST /api/narration/plan          { sentences | scene, speed? } -> every voice priced for these sentences
 *   POST /api/narration/sample        { voice, text, confirm? } -> a short sample, under the same confirm rule
 *   POST /api/narration/make          { voice, sentences | scene, speed?, confirm? } -> 202 { id }, or a refusal
 *   GET  /api/narration/<id>          progress per sentence, then the narration and its receipt
 *   GET  /api/narration/clip/<file>   a clip or joined scene file from the cache folder, one byte range honoured
 *   POST /api/prices/refresh          reads OpenRouter's public model list, only when given a get function
 * Any other path gives null, so a host server can go on to its own routes. Host and Origin checks are injected.
 */
import { readdir, readFile } from "node:fs/promises";
import { hostOk, originOk, type Access } from "./access.ts";
import { join } from "node:path";
import { CapError, type SpendingCap } from "./budget.ts";
import { CACHE_FILE } from "./cache.ts";
import { rangeResponse } from "./range.ts";
import { KEY_VARS, recommendedVoices } from "./catalog.ts";
import type { Clock } from "./edges.ts";
import { UnknownVoiceError, type VoiceEngine } from "./engine.ts";
import { checkMake, cleanSentences, makeNarration, plan, type ClipOutcome, type Made, type MakeRefusal, type NarrationPlan } from "./making.ts";
import { spokenText } from "./spoken.ts";
import { MissingKeyError } from "./openai.ts";
import { DEFAULT_PRICES, refreshOpenRouterPrices, type GetFn, type PriceTable } from "./prices.ts";
import { MEDIA_TYPES, type AudioFormat } from "./types.ts";
import { MAX_RECOMMENDED } from "./voice-filter.ts";

export const MAX_API_BODY_BYTES = 32_768;
export const MAX_SAMPLE_TEXT = 300;

/** The Host and Origin rules of the server this handler sits in. */
export interface RequestCheck {
  host(header: string | null): boolean;
  /** For writes: null (a client that is not a browser) is the check's own decision. */
  origin(header: string | null): boolean;
}

export interface SceneChoice {
  readonly title: string;
  readonly sentences: readonly string[];
}

export interface NarrationApiOptions {
  readonly engine: VoiceEngine;
  /** Defaults to the engine's own cap. */
  readonly cap?: SpendingCap;
  /** Narrations are kept under <dataDir>/narrations/<id>; the ledger is <dataDir>/ledger.jsonl. */
  readonly dataDir: string;
  readonly check: RequestCheck;
  readonly clock: Clock;
  readonly prices?: PriceTable;
  /** Scenes a person may pick by number, such as paj's demo scenes. */
  readonly scenes?: readonly SceneChoice[];
  /** A plain GET for refreshing prices; without it the refresh route says it is off. */
  readonly get?: GetFn;
  /** A new narration's id; random unless a test gives one. */
  readonly newId?: () => string;
  /** The voice the person chose (from the chooser's settings), shown first; null or absent when none is chosen. */
  readonly chosenVoice?: () => Promise<string | null>;
}

export interface NarrationJob {
  readonly id: string;
  state: "making" | "done" | "failed";
  readonly voice: string;
  readonly total: number;
  readonly progress: ClipOutcome[];
  made?: Made;
  error?: string;
}

const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" };
const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { ...HEADERS, "Content-Type": "application/json; charset=utf-8" } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);

const ID = /^[a-z0-9][a-z0-9-]{7,63}$/;

async function readBody(request: Request): Promise<Record<string, unknown> | Response> {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get("content-type") ?? "")) return fail(415, "send JSON");
  if (Number(request.headers.get("content-length") ?? "0") > MAX_API_BODY_BYTES) return fail(413, "too large");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_API_BODY_BYTES) return fail(413, "too large");
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(400, "send a JSON object");
    return value as Record<string, unknown>;
  } catch {
    return fail(400, "not JSON");
  }
}

function readConfirm(value: unknown): { estimateUsd: number } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const usd = (value as { estimateUsd?: unknown }).estimateUsd;
  return typeof usd === "number" && Number.isFinite(usd) && usd >= 0 ? { estimateUsd: usd } : undefined;
}

export function createNarrationApi(options: NarrationApiOptions): (request: Request) => Promise<Response | null> {
  const engine = options.engine;
  const cap = options.cap ?? engine.cap;
  const ledgerPath = join(options.dataDir, "ledger.jsonl");
  const narrationsDir = join(options.dataDir, "narrations");
  const scenes = options.scenes ?? [];
  let prices: PriceTable = options.prices ?? DEFAULT_PRICES;
  const newId = options.newId ?? (() => `n-${options.clock().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`);
  const jobs = new Map<string, NarrationJob>();
  // One make at a time: the Mac's speech and the spending cap both want calls in order.
  let queue: Promise<unknown> = Promise.resolve();

  const cachedKeys = async (): Promise<Set<string>> => {
    try {
      const names = await readdir(engine.cache.dir);
      return new Set(names.filter((n) => /^[0-9a-f]{64}\.json$/.test(n)).map((n) => n.slice(0, 64)));
    } catch {
      return new Set();
    }
  };

  const sentencesFrom = (body: Record<string, unknown>): string[] => {
    if (body.scene !== undefined) {
      const i = body.scene;
      const scene = typeof i === "number" && Number.isInteger(i) ? scenes[i] : undefined;
      if (scene === undefined) throw new Error("no such scene");
      return cleanSentences(scene.sentences);
    }
    return cleanSentences(body.sentences);
  };

  const speedFrom = (value: unknown): number => {
    if (value === undefined) return 1;
    if (typeof value !== "number" || !(value >= 0.5 && value <= 2)) throw new Error("speed must be a number from 0.5 to 2");
    return value;
  };

  const freshPlan = async (sentences: readonly string[], speed: number): Promise<NarrationPlan> =>
    plan({ sentences, groups: await engine.catalog(), prices, cachedKeys: await cachedKeys(), speed });

  const keys = async () => {
    const groups = await engine.catalog();
    return Object.values(KEY_VARS).map((variable) => ({ variable, set: groups.some((g) => g.missingKey === null && g.provider !== "mac" && KEY_VARS[g.provider] === variable) }));
  };

  const readJob = async (id: string): Promise<unknown> => {
    const live = jobs.get(id);
    if (live !== undefined) return live;
    try {
      const [narration, receipt] = await Promise.all(
        ["narration.json", "receipt.json"].map(async (f) => JSON.parse(await readFile(join(narrationsDir, id, f), "utf8")) as unknown),
      );
      return { id, state: "done", made: { narration, receipt } };
    } catch {
      return null;
    }
  };

  return async (request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith("/api/voices") && !path.startsWith("/api/narration") && !path.startsWith("/api/prices")) return null;
    if (!options.check.host(request.headers.get("host"))) return fail(421, "wrong host");

    if (request.method === "GET" || request.method === "HEAD") {
      if (path === "/api/voices") {
        const groups = await engine.catalog();
        return json({
          keys: await keys(),
          spentTodayUsd: cap.spentUsd(),
          capUsd: cap.capUsd,
          groups,
          // The reader's ranked voices, which the make page shows first among the others.
          recommended: recommendedVoices(groups)
            .slice(0, MAX_RECOMMENDED)
            .map((r) => r.voice.id),
          prices,
          scenes: scenes.map((s, index) => ({ index, title: s.title, sentences: s.sentences })),
          chosen: (await options.chosenVoice?.()) ?? null,
        });
      }
      if (path.startsWith("/api/narration/clip/")) {
        const name = path.slice("/api/narration/clip/".length);
        if (!CACHE_FILE.test(name)) return fail(404, "not found");
        const f = Bun.file(join(engine.cache.dir, name));
        if (!(await f.exists())) return fail(404, "not found");
        const ext = name.slice(name.lastIndexOf(".") + 1) as AudioFormat;
        return rangeResponse(request, new Uint8Array(await f.arrayBuffer()), { ...HEADERS, "Content-Type": MEDIA_TYPES[ext] });
      }
      const id = path.slice("/api/narration/".length);
      if (path.startsWith("/api/narration/") && ID.test(id)) {
        const job = await readJob(id);
        return job === null ? fail(404, "no such narration") : json(job);
      }
      return fail(404, "not found");
    }

    if (request.method !== "POST") return fail(405, "method not allowed");
    if (!options.check.origin(request.headers.get("origin"))) return fail(403, "wrong origin");
    const body = await readBody(request);
    if (body instanceof Response) return body;

    if (path === "/api/prices/refresh") {
      if (options.get === undefined) return fail(404, "price refresh is off in this server");
      try {
        const result = await refreshOpenRouterPrices(options.get, prices, options.clock);
        prices = result.prices;
        return json({ updated: result.updated, unchanged: result.unchanged, prices });
      } catch (error) {
        return fail(502, error instanceof Error ? error.message : "the refresh failed");
      }
    }

    if (path === "/api/narration/plan") {
      try {
        return json(await freshPlan(sentencesFrom(body), speedFrom(body.speed)));
      } catch (error) {
        return fail(400, error instanceof Error ? error.message : "bad request");
      }
    }

    if (path === "/api/narration/sample") {
      const voice = body.voice;
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (typeof voice !== "string" || voice.length > 200) return fail(400, "voice must be a voice id");
      if (text === "" || text.length > MAX_SAMPLE_TEXT) return fail(400, `text must be 1 to ${MAX_SAMPLE_TEXT} characters`);
      const fresh = await freshPlan([text], 1);
      const checked = checkMake(fresh, voice, readConfirm(body.confirm), cap.spentUsd(), cap.capUsd);
      if (!checked.ok) return refusal(checked);
      try {
        const made = await engine.speak(voice, spokenText(text));
        return json({ audio: `/api/narration/clip/${made.fileName}`, seconds: made.clip.seconds, fromCache: made.fromCache, estimateUsd: checked.row.estimateUsd });
      } catch (error) {
        return speakError(error);
      }
    }

    if (path === "/api/narration/make") {
      const voice = body.voice;
      if (typeof voice !== "string" || voice.length > 200) return fail(400, "voice must be a voice id");
      let sentences: string[];
      let speed: number;
      try {
        sentences = sentencesFrom(body);
        speed = speedFrom(body.speed);
      } catch (error) {
        return fail(400, error instanceof Error ? error.message : "bad request");
      }
      const fresh = await freshPlan(sentences, speed);
      const checked = checkMake(fresh, voice, readConfirm(body.confirm), cap.spentUsd(), cap.capUsd);
      if (!checked.ok) return refusal(checked);
      const id = newId();
      const job: NarrationJob = { id, state: "making", voice, total: sentences.length, progress: [] };
      jobs.set(id, job);
      const run = async () => {
        try {
          job.made = await makeNarration(
            { id, row: checked.row, sentences, speed },
            {
              speak: (v, t, o) => engine.speak(v, t, o),
              join: engine.join,
              cacheDir: engine.cache.dir,
              outDir: join(narrationsDir, id),
              ledgerPath,
              clock: options.clock,
              onProgress: (outcome) => void job.progress.push(outcome),
            },
          );
          job.state = "done";
        } catch (error) {
          job.state = "failed";
          job.error = error instanceof Error ? error.message : String(error);
        }
      };
      queue = queue.then(run);
      return json({ id, state: job.state, total: job.total, estimateUsd: checked.row.estimateUsd }, 202);
    }
    return fail(404, "not found");
  };
}

function refusal(r: MakeRefusal): Response {
  const status = r.reason === "unknown-voice" ? 400 : r.reason === "missing-key" ? 400 : r.reason === "cap" ? 402 : 409;
  const { ok: _ok, message, ...rest } = r;
  return fail(status, message, rest);
}

function speakError(error: unknown): Response {
  if (error instanceof CapError) return fail(402, error.message);
  if (error instanceof MissingKeyError || error instanceof UnknownVoiceError) return fail(400, error.message);
  return fail(502, error instanceof Error ? error.message : "the sample failed");
}

/** A RequestCheck from the same Access rules the chooser uses. */
export function accessCheck(access: Access): RequestCheck {
  return { host: (h) => hostOk(h, access), origin: (o) => originOk(o, access) };
}
