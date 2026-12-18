/**
 * The sync contract, JSON v1: an entry of the change log, the push and pull bodies, the blob
 * bodies and the cursor. Each validator takes parsed JSON and returns the typed value or throws
 * ContractError with a plain reason.
 */
import { SHA256_HEX, utf8 } from "./bytes.ts";

export const CONTRACT_VERSION = 1;
export const APPLET_NAME = "lara";
/** Largest payload, as UTF-8 JSON. */
export const MAX_PAYLOAD_BYTES = 256 * 1024;
/** Largest blob. */
export const MAX_BLOB_BYTES = 32 * 1024 * 1024;
/** Most entries one pull answers with; also the most one push may carry. */
export const MAX_PULL_LIMIT = 500;
export const MAX_PUSH_ENTRIES = 500;
export const MAX_HASHES = 1000;

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export interface Entry {
  readonly id: string;
  readonly device: string;
  readonly seq: number;
  readonly time: number;
  readonly kind: string;
  readonly payload: Json;
}

export interface PushBody {
  readonly v: 1;
  readonly applet: "lara";
  readonly device: string;
  readonly entries: readonly Entry[];
}

export interface PushReply {
  readonly v: 1;
  readonly have: readonly string[];
}

export interface PullReply {
  readonly v: 1;
  readonly entries: readonly Entry[];
  readonly cursor: string;
  readonly more: boolean;
}

export interface MissingBody {
  readonly v: 1;
  readonly hashes: readonly string[];
}

export interface MissingReply {
  readonly v: 1;
  readonly missing: readonly string[];
}

export class ContractError extends Error {
  override name = "ContractError";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/;
const KIND = /^[a-z][a-z0-9._-]{0,63}$/;

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const isDeviceId = (v: unknown): v is string => typeof v === "string" && DEVICE.test(v);
export const isKind = (v: unknown): v is string => typeof v === "string" && KIND.test(v);
export const isSha256Hex = (v: unknown): v is string => typeof v === "string" && SHA256_HEX.test(v);

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Throws unless value is an object with exactly the required keys and some of the optional ones. */
export function exactKeys(value: unknown, what: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!isRecord(value)) throw new ContractError(what + " must be an object");
  for (const k of required) if (!(k in value)) throw new ContractError(what + " lacks " + k);
  for (const k of Object.keys(value)) {
    if (!required.includes(k) && !optional.includes(k)) throw new ContractError(what + " has an unknown key " + k);
  }
  return value;
}

function isCount(v: unknown, min: number): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min;
}

/** Parses JSON text; ContractError when it is not JSON. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ContractError("the body is not JSON");
  }
}

export function payloadBytes(payload: Json): number {
  return utf8(JSON.stringify(payload)).length;
}

export function validateEntry(value: unknown): Entry {
  const e = exactKeys(value, "an entry", ["id", "device", "seq", "time", "kind", "payload"]);
  if (!isUuid(e.id)) throw new ContractError("entry id must be a lower-case uuid");
  const where = "entry " + e.id + ": ";
  if (!isDeviceId(e.device)) throw new ContractError(where + "device must be 1 to 64 of A-Z, a-z, 0-9, _ and -");
  if (!isCount(e.seq, 1)) throw new ContractError(where + "seq must be a whole number from 1");
  if (!isCount(e.time, 0)) throw new ContractError(where + "time must be epoch milliseconds");
  if (!isKind(e.kind)) throw new ContractError(where + "kind must be 1 to 64 of a-z, 0-9, ., _ and -, starting with a letter");
  if (e.payload === undefined) throw new ContractError(where + "payload is missing");
  const payload = e.payload as Json;
  if (payloadBytes(payload) > MAX_PAYLOAD_BYTES) throw new ContractError(where + "payload is larger than 256 KB");
  return { id: e.id, device: e.device, seq: e.seq, time: e.time, kind: e.kind, payload };
}

export function validatePushBody(value: unknown): PushBody {
  const b = exactKeys(value, "the push body", ["v", "applet", "device", "entries"]);
  if (b.v !== CONTRACT_VERSION) throw new ContractError("v must be 1");
  if (b.applet !== APPLET_NAME) throw new ContractError("applet must be lara");
  if (!isDeviceId(b.device)) throw new ContractError("device is not a device id");
  if (!Array.isArray(b.entries)) throw new ContractError("entries must be an array");
  if (b.entries.length > MAX_PUSH_ENTRIES) throw new ContractError("more than " + MAX_PUSH_ENTRIES + " entries");
  const entries = b.entries.map(validateEntry);
  for (const e of entries) if (e.device !== b.device) throw new ContractError("entry " + e.id + ": device is not the pushing device");
  return { v: 1, applet: "lara", device: b.device, entries };
}

export function validatePullReply(value: unknown): PullReply {
  const b = exactKeys(value, "the pull reply", ["v", "entries", "cursor", "more"]);
  if (b.v !== CONTRACT_VERSION) throw new ContractError("v must be 1");
  if (!Array.isArray(b.entries)) throw new ContractError("entries must be an array");
  if (typeof b.cursor !== "string") throw new ContractError("cursor must be a string");
  if (typeof b.more !== "boolean") throw new ContractError("more must be true or false");
  return { v: 1, entries: b.entries.map(validateEntry), cursor: b.cursor, more: b.more };
}

export function validatePushReply(value: unknown): PushReply {
  const b = exactKeys(value, "the push reply", ["v", "have"]);
  if (b.v !== CONTRACT_VERSION || !Array.isArray(b.have) || !b.have.every(isUuid)) throw new ContractError("not a push reply");
  return { v: 1, have: b.have };
}

export function validateMissingBody(value: unknown): MissingBody {
  const b = exactKeys(value, "the missing body", ["v", "hashes"]);
  if (b.v !== CONTRACT_VERSION) throw new ContractError("v must be 1");
  if (!Array.isArray(b.hashes) || b.hashes.length > MAX_HASHES) throw new ContractError("hashes must be an array of at most " + MAX_HASHES);
  if (!b.hashes.every(isSha256Hex)) throw new ContractError("each hash must be 64 lower-case hex digits");
  return { v: 1, hashes: b.hashes };
}

/** The query of a pull, read from URL search parameters. */
export function parsePullQuery(params: URLSearchParams): { device: string; after: string; limit: number } {
  if (params.get("applet") !== APPLET_NAME) throw new ContractError("applet must be lara");
  const device = params.get("device");
  if (!isDeviceId(device)) throw new ContractError("device is not a device id");
  const after = params.get("after") ?? "";
  const rawLimit = params.get("limit");
  let limit = MAX_PULL_LIMIT;
  if (rawLimit !== null) {
    if (!/^[0-9]{1,6}$/.test(rawLimit) || Number(rawLimit) < 1) throw new ContractError("limit must be a whole number from 1");
    limit = Math.min(Number(rawLimit), MAX_PULL_LIMIT);
  }
  return { device, after, limit };
}

/**
 * Cursors. To a device a cursor is opaque text it hands back. Inside Lära it is "1." and the
 * arrival position of the last entry the device was given, so the server and conflicts() can
 * compare two of them. The empty cursor is position 0.
 */
export function cursorAt(position: number): string {
  return "1." + position;
}

export function cursorPosition(cursor: string): number | null {
  if (cursor === "") return 0;
  const m = /^1\.(0|[1-9][0-9]{0,15})$/.exec(cursor);
  return m ? Number(m[1]) : null;
}
