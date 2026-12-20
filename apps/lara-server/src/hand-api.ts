/**
 * The hand endpoints of the trainer page: the stored hand and progress, tracing a photo or
 * drawing into samples, and asking an agent for adjustments. Request handling only, over the
 * hand store (hand.ts) and the reader's model (hand-trace.ts, hand-advise.ts). The server has
 * checked Host, Origin and the content type before a write reaches here. Errors are JSON
 * { error, message }; a message never carries model output.
 */
import { type Hand, HandError, type HandMetrics, validateHand } from "handstil";
import { isRecord } from "lara-delat";
import { isModelError } from "uttag";
import { AgentReplyError } from "./agent-call.ts";
import { adviseHand, MAX_SAY } from "./hand-advise.ts";
import { checkedHand, HandInputError, type HandStore, HandStoreError, HandTooLargeError, MAX_HAND_BYTES, MAX_PROGRESS_BYTES } from "./hand.ts";
import { MAX_EXPECT, MAX_TRACE_IMAGE_BASE64, TRACE_IMAGE_TYPES, traceHand } from "./hand-trace.ts";
import { fromBase64, imageSize } from "./image-size.ts";
import type { Reader } from "./reader.ts";

export const API_HAND = "/api/hand";
export const API_HAND_TRACE = "/api/hand/trace";
export const API_HAND_ADVISE = "/api/hand/advise";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

/** "Tell the agent" (hand-tweak.ts), mounted here when the server gives it an agent. */
export const API_HAND_TWEAK = "/api/hand/tweak";

export const isHandPath = (path: string): boolean => path === API_HAND || path === API_HAND_TRACE || path === API_HAND_ADVISE || path === API_HAND_TWEAK;

/** The largest body of PUT /api/hand and POST /api/hand/advise: a full hand and progress, with room for the JSON around them. */
export const MAX_HAND_BODY = MAX_HAND_BYTES + MAX_PROGRESS_BYTES + 64 * 1024;

/** In words, for the refusal of a picture of another type. */
export const TRACE_TYPES_TEXT = "PNG, JPEG or WebP (" + TRACE_IMAGE_TYPES.join(", ") + ")";

export interface HandApi {
  get(path: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
  put(path: string, raw: string): Promise<Response | null>;
}

export interface HandApiDeps {
  readonly store: HandStore;
  readonly reader: Reader;
  readonly log: (line: string) => void;
  /** POST /api/hand/tweak (hand-tweak.ts createHandTweakApi); left out, that path is not found. */
  readonly tweak?: { post(path: string, raw: string): Promise<Response | null> };
}

function parse(raw: string): { ok: true; body: unknown } | { ok: false } {
  try {
    return { ok: true, body: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

export function createHandApi(deps: HandApiDeps): HandApi {
  const guarded = async (work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof HandInputError) return problem(422, "bad-hand", e.message);
      if (e instanceof HandTooLargeError) return problem(413, "too-large", e.message);
      if (e instanceof HandStoreError) return problem(500, "store", e.message);
      if ((e as Error).name === "CapError") return problem(507, "full", (e as Error).message);
      throw e;
    }
  };

  /** Runs an agent call; maps the limits and the model's failures to 402 and 502. */
  const agent = async (what: string, work: () => Promise<unknown>): Promise<Response> => {
    try {
      return json(200, await work());
    } catch (e) {
      if (isModelError(e, "refused-by-limits")) return problem(402, "limit", "this would pass the spending cap for today");
      if (e instanceof AgentReplyError || e instanceof HandError || isModelError(e)) {
        deps.log("lara-server: a hand " + what + " failed (" + (isModelError(e) ? e.kind : "malformed") + ")");
        return problem(502, "reader-failed", "the agent could not do this; try again");
      }
      throw e;
    }
  };

  /** The stored hand as handstil reads it; null when none is stored; a store error when it does not read. */
  const storedHand = async (): Promise<{ hand: Hand | null; progress: Record<string, unknown> | null }> => {
    const { hand, progress } = await deps.store.get();
    if (hand === null) return { hand: null, progress };
    try {
      return { hand: validateHand(hand), progress };
    } catch (e) {
      if (e instanceof HandError) throw new HandStoreError("hand.json is not a hand handstil reads");
      throw e;
    }
  };

  /** The metrics the samples are measured in: the stored hand's, or handstil's defaults without one. */
  const metrics = async (): Promise<HandMetrics | undefined> => {
    try {
      return (await storedHand()).hand?.metrics;
    } catch {
      return undefined;
    }
  };

  const trace = async (body: unknown): Promise<Response> => {
    const r = deps.reader;
    if (!r.ready) return problem(503, "no-reader", "the reader is not set up: " + r.why);
    if (!isRecord(body) || !isRecord(body.image)) return problem(400, "bad-request", "send { image: { mediaType, data } }");
    const { mediaType, data } = body.image;
    if (typeof mediaType !== "string" || !(TRACE_IMAGE_TYPES as readonly string[]).includes(mediaType)) {
      return problem(400, "bad-request", "the picture must be " + TRACE_TYPES_TEXT);
    }
    if (typeof data !== "string") return problem(400, "bad-request", "image.data must be base64");
    if (data.length > MAX_TRACE_IMAGE_BASE64) return problem(413, "too-large", "the picture is larger than about 4.5 MB; make it smaller");
    if (!BASE64.test(data)) return problem(400, "bad-request", "image.data must be base64");
    // The size comes from the picture itself, so a traced fraction measures the same across and down.
    const size = imageSize(fromBase64(data));
    if (size === null || size.type !== mediaType) return problem(400, "bad-request", "the picture does not read as " + mediaType + "; send " + TRACE_TYPES_TEXT);
    const expect = body.expect;
    if (expect !== undefined && (typeof expect !== "string" || expect.length > MAX_EXPECT)) return problem(400, "bad-request", "expect must be text of at most " + MAX_EXPECT + " characters");
    const said = typeof expect === "string" && expect.trim() !== "" ? expect : null;
    const m = await metrics();
    return agent("trace", () => traceHand(r.model, { image: { mediaType, data }, expect: said, imageSize: { width: size.width, height: size.height }, ...(m ? { metrics: m } : {}) }));
  };

  const advise = async (body: unknown): Promise<Response> => {
    const r = deps.reader;
    if (!r.ready) return problem(503, "no-reader", "the reader is not set up: " + r.why);
    if (!isRecord(body) || typeof body.say !== "string" || body.say.trim() === "" || body.say.length > MAX_SAY) {
      return problem(400, "bad-request", "say must be text of 1 to " + MAX_SAY + " characters");
    }
    const say = body.say;
    // The page's own hand, unsaved changes and all, is the one described when it sends one.
    let hand: Hand | null = null;
    if (body.hand !== undefined) hand = checkedHand(body.hand).hand;
    const stored = await storedHand();
    hand ??= stored.hand;
    if (hand === null) return problem(404, "no-hand", "no hand was sent and none is stored; send one or save one first");
    const described = hand;
    return agent("advice", () => adviseHand(r.model, { hand: described, progress: stored.progress, say }));
  };

  return {
    async get(path) {
      if (path !== API_HAND) return null;
      return guarded(async () => json(200, await deps.store.get()));
    },
    async post(path, raw) {
      if (path === API_HAND_TWEAK) return deps.tweak ? deps.tweak.post(path, raw) : null;
      if (path !== API_HAND_TRACE && path !== API_HAND_ADVISE) return null;
      const parsed = parse(raw);
      if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
      return guarded(() => (path === API_HAND_TRACE ? trace(parsed.body) : advise(parsed.body)));
    },
    async put(path, raw) {
      if (path !== API_HAND) return null;
      const parsed = parse(raw);
      if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
      const body = parsed.body;
      if (!isRecord(body) || !("hand" in body)) return problem(400, "bad-request", "send { hand, progress? }");
      return guarded(async () => {
        await deps.store.put(body.hand, body.progress);
        return json(200, { ok: true });
      });
    },
  };
}
