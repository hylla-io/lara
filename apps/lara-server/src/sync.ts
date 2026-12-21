/**
 * The /sync/ endpoints a paired host (Zephium) calls. Every request is signed by its device.
 *
 * Before the signature is verified, every refusal is one unsigned 401 with one body, whatever
 * failed: an unknown or revoked device, a bad timestamp, a bad nonce or a bad signature. An
 * unknown device is checked against a throwaway secret, so it costs the same work as a known
 * one; an outsider cannot tell which device ids exist. Only a reply to a verified request is
 * signed back (method word REPLY). After the signature, the timestamp floor and then the nonce
 * memory refuse a replay, so a bad signature cannot use up a nonce. Clock, nonce source and
 * stores are passed in.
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
  isPurgedStub,
  isPurgedStubAdd,
  isPurgeKind,
  KIND_LOG_FORMAT,
  KIND_PURGED,
  LARA_FORMAT,
  OLD_CLIENT_WORDS,
  OlderLaraError,
  ownerOf,
  entryTargets,
  checkProjectPayload,
  isProjectKind,
  checkLibraryPayload,
  isLibraryKind,
  isDeviceId,
  isNonce,
  isSha256Hex,
  MAX_BLOB_BYTES,
  toBase64url,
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
import type { NonceMemory, ReplayFloor } from "./replay.ts";

export const SYNC_PREFIX = "/sync/";
/** Largest body of a push or a missing-blobs call. */
export const MAX_SYNC_BODY = 32 * 1024 * 1024;

export interface SyncDeps {
  readonly log: ChangeLog;
  readonly blobs: BlobStore;
  readonly devices: DeviceRegistry;
  readonly nonces: NonceMemory;
  readonly floor: ReplayFloor;
  /** Epoch milliseconds. */
  readonly now: () => number;
  /** A fresh nonce for a signed reply. */
  readonly newNonce: () => string;
  /** Told when a push leaves a hole in a device's seq numbers; not an error. */
  readonly onGaps?: (gaps: readonly SeqGap[]) => void;
  /**
   * The form of the notes a device's Lära said it knows (lara-delat format.ts), or null when it never said; absent: not
   * asked. The host sends no word of it on /sync/ itself; it is noted from the device's own /api/ calls (index.ts).
   */
  readonly formatOf?: (device: string) => number | null;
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
  // A project entry (pärm) is checked by pärm's own reader.
  if (isProjectKind(entry.kind)) return checkProjectPayload(entry.kind, entry.payload);
  // A Library entry (a page's preview or pin, lara-delat library.ts) by its own reader.
  if (isLibraryKind(entry.kind)) return checkLibraryPayload(entry.kind, entry.payload);
  if (!isChangeKind(entry.kind)) return;
  const change = readChange(entry.kind, entry.payload);
  // A purged stub is the purge of its stroke in the add's place (lara-delat isPurgedStubAdd): taken as a purge is.
  if (change.kind === "stroke.add" && !isPurgedStub(change.stroke)) {
    try {
      strokeFromJson(change.stroke);
    } catch (e) {
      throw new ContractError("entry " + entry.id + ": " + (e as Error).message);
    }
  }
}

/**
 * A device's entry that would remove something for good: a stroke.purge, a page.purge or project.purge (lara-delat
 * purge.ts), a stub of a stroke the log has not purged, or a stub of a page's or project's entry the log has not deleted.
 * And the mark of the log's form (format.ts), which would stop every older Lära from writing: the Mac's alone too.
 */
function removesInk(entry: Entry, turn: { purged(target: string): boolean; ownerPurged(owner: string): boolean }): boolean {
  if (entry.kind === "stroke.purge" || entry.kind === KIND_LOG_FORMAT || isPurgeKind(entry.kind)) return true;
  if (entry.kind === KIND_PURGED) {
    const owner = ownerOf(entry.kind, entry.payload);
    return owner === null || !turn.ownerPurged(owner);
  }
  if (!isPurgedStubAdd(entry.kind, entry.payload)) return false;
  return !entryTargets(entry).every((t) => turn.purged(t));
}

const plain = (status: number, message: string): Response =>
  new Response(message + "\n", { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** The one answer to every request whose signature did not verify. */
export const UNAUTHORISED_BODY = "refused: an unknown or revoked device, a bad signature, a bad nonce, or a timestamp not within 120 seconds of this server's clock";

// Checked against when the device is unknown, so that path does the same work as a known one.
const THROWAWAY_SECRET = toBase64url(crypto.getRandomValues(new Uint8Array(32)));

export async function handleSync(deps: SyncDeps, request: Request): Promise<Response> {
  const target = pathWithQuery(request.url);
  const path = new URL(request.url).pathname;
  const device = request.headers.get(HEADER_DEVICE) ?? "";
  const ts = request.headers.get(HEADER_TS) ?? "";
  const nonce = request.headers.get(HEADER_NONCE) ?? "";
  const sig = request.headers.get(HEADER_SIG) ?? "";

  // Every request reads the registry once, known device or not.
  const known = await deps.devices.secretFor(device);
  const secret = known ?? THROWAWAY_SECRET;

  // Size refusals come before verifying and are the same for every device, so they say nothing.
  const blobPut = request.method === "PUT" && path.startsWith("/sync/blob/");
  const limit = blobPut ? MAX_BLOB_BYTES : MAX_SYNC_BODY;
  if (Number(request.headers.get("content-length") ?? "0") > limit) return plain(413, "too large");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > limit) return plain(413, "too large");

  const signed = await verify({ secret, method: request.method, pathWithQuery: target, ts, nonce, body, sig });
  const fresh = freshTimestamp({ ts, nowSeconds: Math.floor(deps.now() / 1000) });
  if (known === null || !signed || !fresh || !isNonce(nonce)) return plain(401, UNAUTHORISED_BODY);

  const reply = async (status: number, bytes: Uint8Array, type: string): Promise<Response> => {
    const headers = await signedHeaders({ secret: known, device, method: REPLY_METHOD, pathWithQuery: target, nowSeconds: deps.now() / 1000, nonce: deps.newNonce(), body: bytes });
    return new Response(new Uint8Array(bytes), { status, headers: { ...headers, "Content-Type": type, "Cache-Control": "no-store" } });
  };
  const json = (status: number, value: unknown): Promise<Response> => reply(status, encoder.encode(JSON.stringify(value)), "application/json");
  const text = (status: number, message: string): Promise<Response> => reply(status, encoder.encode(message + "\n"), "text/plain; charset=utf-8");

  const tsNumber = Number(ts);
  if (!deps.floor.admits({ device, ts: tsNumber })) return text(401, "this request is not newer than one taken before the server restarted: a replay is refused");
  const verdict = deps.nonces.remember({ device, nonce, nowMs: deps.now() });
  if (verdict === "replay") return text(401, "this nonce was used already: a replay is refused");
  if (verdict === "full") return text(503, "too many requests from this device in the last minutes; try again later");
  try {
    await deps.floor.accept({ device, ts: tsNumber });
  } catch {
    return text(503, "this server cannot record the request; try again later");
  }

  try {
    if (path === "/sync/push") {
      if (request.method !== "POST") return text(405, "POST only");
      const push = validatePushBody(parseJson(new TextDecoder().decode(body)));
      if (push.device !== device) throw new ContractError("the body's device is not the signing device");
      for (const e of push.entries) checkEntry(e);
      // Only the Mac removes ink for good (its sweep, canvas.ts sweepInk) and deletes a page or project for good (the
      // person's Delete for good, pages.ts and projects.ts), and the log gives back the bytes of what a purge names: a
      // device's new purge of any of these, or a new stub of what is not purged, is not stored (nor said held), so no
      // device, by a fault or on purpose, takes anything away. The same entry again, or a stub of what is purged, is.
      // A device's write for a page or project deleted for good is stored as its stub alone, its own line in the safety
      // copy (changelog.ts).
      const result = await deps.log.appendLocal((turn) => push.entries.filter((e) => turn.hasId(e.id) || !removesInk(e, turn)));
      if (result.gaps.length > 0) deps.onGaps?.(result.gaps);
      // A Lära too old to know that a note can be deleted for good is told so, once: all it sent is held by now, so its
      // next round finds nothing to send again and goes on.
      if (deps.formatOf !== undefined && (deps.formatOf(device) ?? 1) < LARA_FORMAT) {
        const stubs = new Set(push.entries.filter((e) => e.kind === KIND_PURGED).map((e) => e.id));
        if (result.added.some((x) => x.entry.kind === KIND_PURGED && !stubs.has(x.entry.id))) return text(409, OLD_CLIENT_WORDS);
      }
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
    // The log is in a newer form than this server knows: it is read, never written; the device keeps what it has.
    if (e instanceof OlderLaraError) return text(409, e.message);
    throw e;
  }
}

/** Whether a request carries any of the four signature headers: then it must verify. */
export function hasSignature(request: Request): boolean {
  return [HEADER_DEVICE, HEADER_TS, HEADER_NONCE, HEADER_SIG].some((h) => request.headers.has(h));
}

/**
 * An /api/ request that came through a paired host (Zephium's appletHost.request), signed with
 * the device's pairing secret exactly as a /sync/ request (BRIDGE.md, "Signatures"). It is checked
 * as /sync/ checks: a known device, a signature over the method, the path and query, the time, the
 * nonce and the body's hash, a time within the skew, and a nonce not seen before. The body is read
 * to be hashed, so the request is given back, with the same body, for the /api/ handler.
 * A request with no signature header is not this function's (tailnet Safari: as today).
 */
export async function verifyApiRequest(deps: Pick<SyncDeps, "devices" | "nonces" | "floor" | "now">, request: Request): Promise<{ ok: true; device: string; request: Request } | { ok: false; status: 401 | 413 | 503; message: string }> {
  const device = request.headers.get(HEADER_DEVICE) ?? "";
  const ts = request.headers.get(HEADER_TS) ?? "";
  const nonce = request.headers.get(HEADER_NONCE) ?? "";
  const sig = request.headers.get(HEADER_SIG) ?? "";
  const known = await deps.devices.secretFor(device);
  const secret = known ?? THROWAWAY_SECRET;
  if (Number(request.headers.get("content-length") ?? "0") > MAX_SYNC_BODY) return { ok: false, status: 413, message: "too large" };
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_SYNC_BODY) return { ok: false, status: 413, message: "too large" };
  const signed = await verify({ secret, method: request.method, pathWithQuery: pathWithQuery(request.url), ts, nonce, body, sig });
  const fresh = freshTimestamp({ ts, nowSeconds: Math.floor(deps.now() / 1000) });
  if (known === null || !signed || !fresh || !isNonce(nonce)) return { ok: false, status: 401, message: UNAUTHORISED_BODY };
  const tsNumber = Number(ts);
  if (!deps.floor.admits({ device, ts: tsNumber })) return { ok: false, status: 401, message: "this request is not newer than one taken before the server restarted: a replay is refused" };
  const verdict = deps.nonces.remember({ device, nonce, nowMs: deps.now() });
  if (verdict === "replay") return { ok: false, status: 401, message: "this nonce was used already: a replay is refused" };
  if (verdict === "full") return { ok: false, status: 503, message: "too many requests from this device in the last minutes; try again later" };
  try {
    await deps.floor.accept({ device, ts: tsNumber });
  } catch {
    return { ok: false, status: 503, message: "this server cannot record the request; try again later" };
  }
  const again = new Request(request.url, { method: request.method, headers: request.headers, ...(request.method === "GET" || request.method === "HEAD" ? {} : { body }) });
  return { ok: true, device, request: again };
}
