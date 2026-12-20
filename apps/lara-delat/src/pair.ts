/**
 * The pairing link the person taps or pastes into the host's settings (the ro browser, BRIDGE.md "Pairing links"):
 * ro-applet://pair?v=1&name=lara&base=<https .ts.net base>&device=<16 bytes>&secret=<32 bytes>
 * Bytes are base64url. Randomness is passed in, so a test gives fixed bytes. Links are made only in the ro-applet
 * form; a link of the old zephium-applet form (the host's name before) is still read, the scheme in any letter case.
 */
import { fromBase64url, toBase64url } from "./bytes.ts";
import { APPLET_NAME, ContractError } from "./entry.ts";

export const PAIR_PREFIX = "ro-applet://pair?";
/** The form made before the host was renamed; read, never made. */
export const OLD_PAIR_PREFIX = "zephium-applet://pair?";

export interface Pairing {
  readonly name: "lara";
  readonly base: string;
  readonly device: string;
  readonly secret: string;
}

/**
 * Throws unless base is an https origin on a .ts.net name: no login, path, query or fragment (a
 * trailing slash is allowed). Zephium refuses the same (zephium-mobile applet/link.rs Base::parse).
 */
export function checkBase(base: string): string {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new ContractError("base is not an address");
  }
  if (url.protocol !== "https:") throw new ContractError("base must be https");
  if (!url.hostname.endsWith(".ts.net")) throw new ContractError("base must be a .ts.net name");
  // An empty "?" or "#" reads as no query in URL, but Zephium sees one and refuses it.
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "" || /[?#]/.test(base)) throw new ContractError("base must have no login, query or fragment");
  if (url.pathname !== "/") throw new ContractError("base must be an origin with no path");
  return base.replace(/\/+$/, "");
}

/** A new device id and secret, from 16 and 32 random bytes. */
export function newPairing(options: { base: string; randomBytes: (n: number) => Uint8Array }): Pairing {
  const device = options.randomBytes(16);
  const secret = options.randomBytes(32);
  if (device.length !== 16 || secret.length !== 32) throw new Error("randomBytes gave the wrong length");
  return { name: APPLET_NAME, base: checkBase(options.base), device: toBase64url(device), secret: toBase64url(secret) };
}

export function buildPairLink(pairing: Pairing): string {
  const q = new URLSearchParams({ v: "1", name: pairing.name, base: checkBase(pairing.base), device: pairing.device, secret: pairing.secret });
  return PAIR_PREFIX + q.toString();
}

/** The query of a pairing link, after either scheme in any letter case; null when it is not one. */
function pairQuery(link: string): string | null {
  for (const prefix of [PAIR_PREFIX, OLD_PAIR_PREFIX]) if (link.slice(0, prefix.length).toLowerCase() === prefix) return link.slice(prefix.length);
  return null;
}

export function parsePairLink(link: string): Pairing {
  const query = pairQuery(link);
  if (query === null) throw new ContractError("not a ro-applet pairing link");
  const q = new URLSearchParams(query);
  for (const k of q.keys()) if (!["v", "name", "base", "device", "secret"].includes(k)) throw new ContractError("the link has an unknown part " + k);
  if (q.get("v") !== "1") throw new ContractError("the link is not version 1");
  if (q.get("name") !== APPLET_NAME) throw new ContractError("the link is not for lara");
  const base = checkBase(q.get("base") ?? "");
  const device = q.get("device") ?? "";
  const secret = q.get("secret") ?? "";
  if (fromBase64url(device)?.length !== 16) throw new ContractError("device must be 16 bytes as base64url");
  if (fromBase64url(secret)?.length !== 32) throw new ContractError("secret must be 32 bytes as base64url");
  return { name: APPLET_NAME, base, device, secret };
}
