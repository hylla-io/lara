/**
 * The /sync/ endpoints a paired host (Zephium) calls. Every request is signed by its device and
 * every answer is signed back (method word REPLY). The order of checks: a known, unrevoked
 * device; a fresh timestamp; a well-formed nonce; the signature; then the nonce is remembered,
 * so a bad signature cannot use up a nonce. Clock, nonce source and stores are passed in.
 */
import { strokeFromJson } from "linje";
import {
  ContractError,
  type Entry,
  freshTimestamp,
  HEADER_DEVICE,
  HEADER_NONCE,
  HEADER_SIG,
  HEADER_TS,
  isChangeKind,
  isDeviceId,
  isNonce,
  isSha256Hex,
  MAX_BLOB_BYTES,
  parseJson,
  parsePullQuery,
  readChange,
  REPLY_METHOD,
  signedHeaders,
  validateMissingBody,
  validatePushBody,
  verify,
} from "lara-delat";
import { type BlobStore, BlobInputError } from "./blobs.ts";
import { CapError, type ChangeLog, type SeqGap } from "./changelog.ts";
import type { DeviceRegistry } from "./devices.ts";
import type { NonceMemory } from "./replay.ts";

export const SYNC_PREFIX = "/sync/";
/** Largest body of a push or a missing-blobs call. */
export const MAX_SYNC_BODY = 32 * 1024 * 1024;

export interface SyncDeps {
  readonly log: ChangeLog;
  readonly blobs: BlobStore;
  readonly devices: DeviceRegistry;
  readonly nonces: NonceMemory;
  /** Epoch milliseconds. */
  readonly now: () => number;
  /** A fresh nonce for a signed reply. */
  readonly newNonce: () => string;
  /** Told when a push leaves a hole in a device's seq numbers; not an error. */
  readonly onGaps?: (gaps: readonly SeqGap[]) => void;
}

const encoder = new TextEncoder();

/** The path and query exactly as the request line carried them. */
export function pathWithQuery(url: string): string {
  const scheme = url.indexOf("://");
  const slash = url.indexOf("/", scheme < 0 ? 0 : scheme + 3);
  return slash < 0 ? "/" : url.slice(slash);
}

/** Checks an entry of a kind Lära knows; an unknown kind is kept as it is. */
export function checkEntry(entry: Entry): void {
  if (!isChangeKind(entry.kind)) return;
  const change = readChange(entry.kind, entry.payload);
  if (change.kind === "stroke.add") {
    try {
      strokeFromJson(change.stroke);
    } catch (e) {
      throw new ContractError("entry " + entry.id + ": " + (e as Error).message);
    }
  }
}

const plain = (status: number, message: string): Response =>
  new Response(message + "\n", { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function handleSync(deps: SyncDeps, request: Request): Promise<Response> {
  const target = pathWithQuery(request.url);
  const path = new URL(request.url).pathname;
  const device = request.headers.get(HEADER_DEVICE) ?? "";
  const ts = request.headers.get(HEADER_TS) ?? "";
  const nonce = request.headers.get(HEADER_NONCE) ?? "";
  const sig = request.headers.get(HEADER_SIG) ?? "";

  const secret = isDeviceId(device) ? await deps.devices.secretFor(device) : null;
  if (secret === null) return plain(401, "unknown or revoked device");

  const reply = async (status: number, body: Uint8Array, type: string): Promise<Response> => {
    const headers = await signedHeaders({ secret, device, method: REPLY_METHOD, pathWithQuery: target, nowSeconds: deps.now() / 1000, nonce: deps.newNonce(), body });
    return new Response(new Uint8Array(body), { status, headers: { ...headers, "Content-Type": type, "Cache-Control": "no-store" } });
  };
  const json = (status: number, value: unknown): Promise<Response> => reply(status, encoder.encode(JSON.stringify(value)), "application/json");
  const text = (status: number, message: string): Promise<Response> => reply(status, encoder.encode(message + "\n"), "text/plain; charset=utf-8");

  if (!freshTimestamp({ ts, nowSeconds: Math.floor(deps.now() / 1000) })) return text(401, "the timestamp is not within 120 seconds of this server's clock");
  if (!isNonce(nonce)) return text(400, "the nonce must be 8 to 128 base64url characters");

  const blobPut = request.method === "PUT" && path.startsWith("/sync/blob/");
  const limit = blobPut ? MAX_BLOB_BYTES : MAX_SYNC_BODY;
  if (Number(request.headers.get("content-length") ?? "0") > limit) return text(413, "too large");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > limit) return text(413, "too large");

  if (!(await verify({ secret, method: request.method, pathWithQuery: target, ts, nonce, body, sig }))) return text(401, "the signature does not match");
  const verdict = deps.nonces.remember(device + " " + nonce, deps.now());
  if (verdict === "replay") return text(401, "this nonce was used already: a replay is refused");
  if (verdict === "full") return text(503, "too many requests in the last minutes; try again later");

  try {
    if (path === "/sync/push") {
      if (request.method !== "POST") return text(405, "POST only");
      const push = validatePushBody(parseJson(new TextDecoder().decode(body)));
      if (push.device !== device) throw new ContractError("the body's device is not the signing device");
      for (const e of push.entries) checkEntry(e);
      const result = await deps.log.append(push.entries);
      if (result.gaps.length > 0) deps.onGaps?.(result.gaps);
      return json(200, { v: 1, have: result.have });
    }
    if (path === "/sync/pull") {
      if (request.method !== "GET") return text(405, "GET only");
      const q = parsePullQuery(new URL(request.url).searchParams);
      if (q.device !== device) throw new ContractError("the query's device is not the signing device");
      return json(200, await deps.log.pull(q));
    }
    if (path === "/sync/blobs/missing") {
      if (request.method !== "POST") return text(405, "POST only");
      const m = validateMissingBody(parseJson(new TextDecoder().decode(body)));
      return json(200, { v: 1, missing: deps.blobs.missing(m.hashes) });
    }
    if (path.startsWith("/sync/blob/")) {
      const hash = path.slice("/sync/blob/".length);
      if (!isSha256Hex(hash)) return text(400, "the name must be 64 lower-case hex digits");
      if (request.method === "PUT") {
        const outcome = await deps.blobs.put(hash, body);
        return json(200, { v: 1, hash, stored: outcome === "stored" });
      }
      if (request.method === "GET") {
        const bytes = await deps.blobs.get(hash);
        return bytes === null ? text(404, "no such blob") : reply(200, bytes, "application/octet-stream");
      }
      return text(405, "GET or PUT only");
    }
    return text(404, "not found");
  } catch (e) {
    if (e instanceof ContractError || e instanceof BlobInputError) return text(400, e.message);
    if (e instanceof CapError) return text(507, e.message);
    throw e;
  }
}
