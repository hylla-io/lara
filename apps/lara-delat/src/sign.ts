/**
 * Request and reply signing for every /sync/ call, as pure functions over Web Crypto.
 *
 * sig = base64url(HMAC-SHA256(key, METHOD \n pathWithQuery \n ts \n nonce \n sha256hex(body)))
 * The key is the 32 bytes the pairing secret encodes (base64url-decoded). A reply is signed the
 * same way with the method word REPLY, the request's path, and the reply body.
 */
import { constantTimeEqual, fromBase64url, sha256Hex, toBase64url, utf8 } from "./bytes.ts";

export const HEADER_DEVICE = "x-zs-device";
export const HEADER_TS = "x-zs-ts";
export const HEADER_NONCE = "x-zs-nonce";
export const HEADER_SIG = "x-zs-sig";
export const REPLY_METHOD = "REPLY";

/** Seconds a timestamp may be off from the receiver's clock. */
export const MAX_SKEW_SECONDS = 120;
/** Seconds a nonce is remembered; twice the skew, so a replay inside the window is always caught. */
export const NONCE_MEMORY_SECONDS = 240;

const NONCE = /^[A-Za-z0-9_-]{8,128}$/;
const TS = /^[0-9]{1,12}$/;

export interface SignInput {
  /** The 32-byte secret as base64url, as the pairing link carries it. */
  readonly secret: string;
  readonly method: string;
  readonly pathWithQuery: string;
  /** Epoch seconds, as the header text. */
  readonly ts: string;
  readonly nonce: string;
  readonly body: Uint8Array;
}

export async function canonicalText(input: Omit<SignInput, "secret">): Promise<string> {
  return input.method + "\n" + input.pathWithQuery + "\n" + input.ts + "\n" + input.nonce + "\n" + (await sha256Hex(input.body));
}

async function hmac(secret: string, text: string): Promise<Uint8Array> {
  const key = fromBase64url(secret);
  if (key === null || key.length !== 32) throw new Error("the secret must be 32 bytes as base64url");
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, utf8(text)));
}

export async function sign(input: SignInput): Promise<string> {
  return toBase64url(await hmac(input.secret, await canonicalText(input)));
}

/** Whether sig is the signature of input; the comparison is constant time. */
export async function verify(input: SignInput & { readonly sig: string }): Promise<boolean> {
  const given = fromBase64url(input.sig);
  if (given === null) return false;
  return constantTimeEqual(given, await hmac(input.secret, await canonicalText(input)));
}

export function isNonce(value: string): boolean {
  return NONCE.test(value);
}

/** Whether a header timestamp is well formed and within the skew of nowSeconds. */
export function freshTimestamp(options: { ts: string; nowSeconds: number }): boolean {
  if (!TS.test(options.ts)) return false;
  return Math.abs(Number(options.ts) - options.nowSeconds) <= MAX_SKEW_SECONDS;
}

/** The four headers of a signed request or reply. */
export async function signedHeaders(options: {
  secret: string;
  device: string;
  method: string;
  pathWithQuery: string;
  nowSeconds: number;
  nonce: string;
  body: Uint8Array;
}): Promise<Record<string, string>> {
  const ts = String(Math.floor(options.nowSeconds));
  const sig = await sign({ secret: options.secret, method: options.method, pathWithQuery: options.pathWithQuery, ts, nonce: options.nonce, body: options.body });
  return { [HEADER_DEVICE]: options.device, [HEADER_TS]: ts, [HEADER_NONCE]: options.nonce, [HEADER_SIG]: sig };
}
