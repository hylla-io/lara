/**
 * The canvas's two calls to the server, over fetch: POST /api/ops for the outbox and
 * GET /api/strokes?since= for what is new. A server built before /api/ops answers 404; then each
 * change goes by the one-stroke routes it does have, and the answers are read as /api/ops answers.
 * fetch is given, so the tests use a fake one and nothing here reaches a network.
 */
import { refusalReason } from "./refused.ts";
import type { CanvasAnswer, OpResult, OpsTransport, PostAnswer } from "./canvas-sender.ts";
import type { CanvasCall, StrokeOp } from "./canvas-store.ts";
import { API_HIDE, API_SHOW, API_STROKES } from "./wire.ts";

export const API_OPS = "/api/ops";

export interface FetchReply {
  readonly status: number;
  text(): Promise<string>;
}
export type FetchLike = (path: string, init: { method: "GET" | "POST" | "PUT" | "DELETE"; headers?: Record<string, string>; body?: string; cache?: "no-store"; keepalive?: boolean }) => Promise<FetchReply>;

/** What the browser lets a keepalive request carry, all such requests in flight together: 64 KiB. */
export const KEEPALIVE_MAX_CHARS = 60_000;

/** What GET /api/strokes came to. */
export type PullAnswer =
  | { readonly kind: "ok"; readonly strokes: readonly unknown[]; readonly hidden: readonly string[]; readonly cursor: string | null; readonly held?: readonly HeldCount[] }
  /** The cursor is not one this server gave (a log replaced): ask again without it. */
  | { readonly kind: "bad-cursor" }
  | { readonly kind: "unreachable" };

/** One converted section's ink the server left out of the page's load (held=count): how many strokes, how many bytes. */
export interface HeldCount {
  readonly region: string;
  readonly count: number;
  readonly bytes: number;
}

/** One section's ink, asked for by "Show my ink" (GET /api/strokes/section). */
export const API_SECTION_INK = API_STROKES + "/section";

export interface SyncTransport extends OpsTransport {
  /** What is new since the cursor; the ink converted sections keep out of sight is counted, not sent. */
  pullStrokes(page: string, since: string | null): Promise<PullAnswer>;
  /** One section's ink, as JSON for the caller to decode; null when the server could not give it. */
  sectionInk?(page: string, region: string): Promise<readonly unknown[] | null>;
  canvasCall(call: CanvasCall): Promise<CanvasAnswer>;
  /** A last send as the page goes away: fetch with keepalive, its answer never read. */
  keepalive(method: "POST" | "PUT", path: string, body: string): void;
}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Reads the results of POST /api/ops; undefined when they do not read. */
export function parseResults(value: unknown): OpResult[] | undefined {
  const list = typeof value === "object" && value !== null ? (value as { results?: unknown }).results : undefined;
  if (!Array.isArray(list)) return undefined;
  const out: OpResult[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) return undefined;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id : "";
    if (r.ok === true) out.push(r.already === true ? { id, ok: true, already: true } : { id, ok: true });
    else if (r.ok === false && typeof r.error === "string") out.push(typeof r.message === "string" ? { id, ok: false, error: r.error, message: r.message } : { id, ok: false, error: r.error });
    else return undefined;
  }
  return out;
}

/** Reads the answer of GET /api/strokes; strokes are left as JSON for the caller to decode. */
export function parsePull(value: unknown): PullAnswer | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const o = value as Record<string, unknown>;
  if (!Array.isArray(o.strokes)) return undefined;
  const hidden = Array.isArray(o.hidden) ? o.hidden.filter((h): h is string => typeof h === "string") : [];
  const held = Array.isArray(o.held)
    ? o.held.flatMap((h): HeldCount[] => {
        const r = typeof h === "object" && h !== null ? (h as Record<string, unknown>) : {};
        return typeof r.region === "string" && typeof r.count === "number" && typeof r.bytes === "number" ? [{ region: r.region, count: r.count, bytes: r.bytes }] : [];
      })
    : undefined;
  return { kind: "ok", strokes: o.strokes, hidden, cursor: typeof o.cursor === "string" ? o.cursor : null, ...(held !== undefined ? { held } : {}) };
}

/** The error code of a JSON error body. */
function codeOf(text: string): string | undefined {
  const v = json(text);
  const e = typeof v === "object" && v !== null ? (v as { error?: unknown }).error : undefined;
  return typeof e === "string" ? e : undefined;
}

export function httpTransport(fetchFn: FetchLike): SyncTransport {
  /** Set once the server answers 404 to /api/ops, so later batches go the old way at once. */
  let legacy = false;
  const post = async (path: string, body: string): Promise<FetchReply | null> => {
    try {
      return await fetchFn(path, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    } catch {
      return null;
    }
  };

  /** One change by the old routes, read as an /api/ops result; null when the server did not answer. */
  const oneByOld = async (page: string, op: StrokeOp): Promise<OpResult | "full" | null> => {
    const q = "?page=" + encodeURIComponent(page);
    const id = op.op === "add" ? op.stroke.id : op.id;
    const reply = op.op === "add" ? await post(API_STROKES + q, JSON.stringify(op.stroke)) : await post((op.op === "hide" ? API_HIDE : API_SHOW) + q, JSON.stringify({ ids: [op.id] }));
    if (reply === null || (reply.status >= 500 && reply.status !== 507)) return null;
    if (reply.status === 507) return "full";
    if (reply.status >= 200 && reply.status < 300) return { id, ok: true };
    const text = await reply.text().catch(() => "");
    const code = codeOf(text);
    if (reply.status === 409 && code === "ink-not-stored") return { id, ok: false, error: "ink-not-stored" };
    // Notes in a newer form than this Lära knows: no refusal, the change waits here (postOps).
    if (reply.status === 409 && code === "older") return null;
    return { id, ok: false, error: code ?? "bad-request", message: refusalReason({ status: reply.status, body: text }) };
  };

  const byOld = async (page: string, body: string): Promise<PostAnswer> => {
    const ops = ((json(body) as { ops?: StrokeOp[] } | undefined)?.ops ?? []);
    const results: OpResult[] = [];
    for (const op of ops) {
      const r = await oneByOld(page, op);
      if (r === null || r === "full") return results.length > 0 ? { kind: "results", results } : { kind: r === "full" ? "full" : "unreachable" };
      results.push(r);
    }
    return { kind: "results", results };
  };

  return {
    async postOps(page, body) {
      if (legacy) return byOld(page, body);
      const reply = await post(API_OPS, body);
      if (reply === null) return { kind: "unreachable" };
      if (reply.status === 404) {
        legacy = true;
        return byOld(page, body);
      }
      if (reply.status === 507) return { kind: "full" };
      if (reply.status === 413) return { kind: "too-large" };
      const text = await reply.text().catch(() => "");
      if (reply.status === 200) {
        const results = parseResults(json(text));
        return results ? { kind: "results", results } : { kind: "unreachable" };
      }
      if (reply.status === 409 && codeOf(text) === "page-purged") return { kind: "purged" };
      // Notes in a newer form than this Lära knows: the page says so (newer-notes.ts), and the change waits here.
      if (reply.status === 409 && codeOf(text) === "older") return { kind: "unreachable" };
      // A proxy's or the server's own trouble passes; a refusal of the request itself does not.
      if (reply.status >= 500 || reply.status === 408 || reply.status === 429) return { kind: "unreachable" };
      return { kind: "refused", reason: refusalReason({ status: reply.status, body: text }) };
    },
    async canvasCall(call) {
      let reply: FetchReply;
      try {
        reply = await fetchFn(call.path, { method: call.method, ...(call.body !== undefined ? { headers: { "Content-Type": "application/json" }, body: call.body } : {}) });
      } catch {
        return { kind: "unreachable" };
      }
      const text = await reply.text().catch(() => "");
      if (reply.status >= 200 && reply.status < 300) return { kind: "ok", body: text };
      if (reply.status === 507) return { kind: "full" };
      if (reply.status === 409 && codeOf(text) === "page-purged") return { kind: "purged" };
      if (reply.status === 409 && codeOf(text) === "older") return { kind: "unreachable" };
      if (reply.status >= 500 || reply.status === 408 || reply.status === 429) return { kind: "unreachable" };
      return { kind: "refused", reason: refusalReason({ status: reply.status, body: text }) };
    },
    keepalive(method, path, body) {
      if (body.length > KEEPALIVE_MAX_CHARS) return;
      void fetchFn(path, { method, headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
    },
    async pullStrokes(page, since) {
      // held=count: the ink a converted section keeps out of sight stays on the Mac until "Show my ink" asks for it.
      const q = "?page=" + encodeURIComponent(page) + "&held=count" + (since !== null ? "&since=" + encodeURIComponent(since) : "");
      let reply: FetchReply;
      try {
        reply = await fetchFn(API_STROKES + q, { method: "GET", cache: "no-store" });
      } catch {
        return { kind: "unreachable" };
      }
      if (reply.status === 400 && since !== null) return { kind: "bad-cursor" };
      if (reply.status !== 200) return { kind: "unreachable" };
      return parsePull(json(await reply.text().catch(() => ""))) ?? { kind: "unreachable" };
    },
    async sectionInk(page, region) {
      let reply: FetchReply;
      try {
        reply = await fetchFn(API_SECTION_INK + "?page=" + encodeURIComponent(page) + "&region=" + encodeURIComponent(region), { method: "GET", cache: "no-store" });
      } catch {
        return null;
      }
      if (reply.status !== 200) return null;
      const list = (json(await reply.text().catch(() => "")) as { strokes?: unknown } | undefined)?.strokes;
      return Array.isArray(list) ? list : null;
    },
  };
}
