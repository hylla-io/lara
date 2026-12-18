/**
 * The hand endpoints of the trainer page: the stored hand and progress, tracing a photo or
 * drawing into samples, and asking an agent for adjustments. Request handling only, over the
 * hand store (hand.ts) and the reader's model (hand-trace.ts, hand-advise.ts). The server has
 * checked Host, Origin and the content type before a write reaches here. Errors are JSON
 * { error, message }; a message never carries model output.
 */
import { isRecord } from "lara-delat";
import { isModelError } from "uttag";
import { AgentReplyError } from "./agent-call.ts";
import { adviseHand, MAX_SAY } from "./hand-advise.ts";
import { HandInputError, type HandStore, HandStoreError } from "./hand.ts";
import { MAX_EXPECT, MAX_TRACE_IMAGE_BASE64, TRACE_IMAGE_TYPES, traceHand } from "./hand-trace.ts";
import type { Reader } from "./reader.ts";

export const API_HAND = "/api/hand";
export const API_HAND_TRACE = "/api/hand/trace";
export const API_HAND_ADVISE = "/api/hand/advise";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

export const isHandPath = (path: string): boolean => path === API_HAND || path === API_HAND_TRACE || path === API_HAND_ADVISE;

export interface HandApi {
  get(path: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
  put(path: string, raw: string): Promise<Response | null>;
}

export interface HandApiDeps {
  readonly store: HandStore;
  readonly reader: Reader;
  readonly log: (line: string) => void;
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
      if (e instanceof AgentReplyError || isModelError(e)) {
        deps.log("lara-server: a hand " + what + " failed (" + (e instanceof AgentReplyError ? "malformed" : e.kind) + ")");
        return problem(502, "reader-failed", "the agent could not do this; try again");
      }
      throw e;
    }
  };

  const trace = async (body: unknown): Promise<Response> => {
    const r = deps.reader;
    if (!r.ready) return problem(503, "no-reader", "the reader is not set up: " + r.why);
    if (!isRecord(body) || !isRecord(body.image)) return problem(400, "bad-request", "send { image: { mediaType, data } }");
    const { mediaType, data } = body.image;
    if (typeof mediaType !== "string" || !(TRACE_IMAGE_TYPES as readonly string[]).includes(mediaType)) {
      return problem(400, "bad-request", "image.mediaType must be one of " + TRACE_IMAGE_TYPES.join(", "));
    }
    if (typeof data !== "string") return problem(400, "bad-request", "image.data must be base64");
    if (data.length > MAX_TRACE_IMAGE_BASE64) return problem(413, "too-large", "the picture is larger than about 4.5 MB; make it smaller");
    if (!BASE64.test(data)) return problem(400, "bad-request", "image.data must be base64");
    const expect = body.expect;
    if (expect !== undefined && (typeof expect !== "string" || expect.length > MAX_EXPECT)) return problem(400, "bad-request", "expect must be text of at most " + MAX_EXPECT + " characters");
    const said = typeof expect === "string" && expect.trim() !== "" ? expect : null;
    return agent("trace", async () => ({ letters: await traceHand(r.model, { image: { mediaType, data }, expect: said }) }));
  };

  const advise = async (body: unknown): Promise<Response> => {
    const r = deps.reader;
    if (!r.ready) return problem(503, "no-reader", "the reader is not set up: " + r.why);
    if (!isRecord(body) || typeof body.say !== "string" || body.say.trim() === "" || body.say.length > MAX_SAY) {
      return problem(400, "bad-request", "say must be text of 1 to " + MAX_SAY + " characters");
    }
    const say = body.say;
    const { hand, progress } = await deps.store.get();
    if (hand === null) return problem(404, "no-hand", "no hand is stored yet; save one first");
    return agent("advice", () => adviseHand(r.model, { hand, progress, say }));
  };

  return {
    async get(path) {
      if (path !== API_HAND) return null;
      return guarded(async () => json(200, await deps.store.get()));
    },
    async post(path, raw) {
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
