/**
 * Pairing from the page (CONTRACT.md, "Pairing from Settings"): the Settings page's button makes a
 * device exactly as "lara-server pair" does, in the same devices store, and answers its link once.
 *
 *   POST /api/pair                   { label }  →  { link, device: { id, label } }
 *   GET  /api/devices                →  [{ id, label, pairedAt, revoked, lastSeen? }]
 *   POST /api/devices/<id>/revoke    →  { id, revoked: true }
 *
 * The link holds the device's secret. It is answered once, with no-store, and never logged, kept
 * or answered again. Its base is this server's own https name on the tailnet (pairBase).
 *
 * A pair or a revoke must come from this server's own page: an Origin that is the page's own, the
 * header x-lara-pair (a cross-site form cannot set one, and a cross-site fetch that sets one is
 * stopped by the browser's preflight, which this server never allows), and, when the browser says,
 * Sec-Fetch-Site same-origin. Pairs are limited to PAIR_LIMIT a minute. A call signed by a paired
 * device (x-zs-*) may list the devices but never pair or revoke: a device must not mint devices.
 */
import { readFile } from "node:fs/promises";
import { isRecord } from "lara-delat";
import { DeviceInputError, type DeviceRegistry, isLabel } from "./devices.ts";
import type { Door } from "./rules.ts";

export const API_PAIR = "/api/pair";
export const API_DEVICES = "/api/devices";
/** The header the page sets on a pair or a revoke; its value is "1". */
export const PAIR_HEADER = "x-lara-pair";
/** Pairs a minute, from every page together. */
export const PAIR_LIMIT = 5;
export const PAIR_WINDOW_MS = 60_000;
const MAX_BODY = 1024;
const REVOKE = /^\/api\/devices\/([A-Za-z0-9_-]{1,64})\/revoke$/;

/** The words a refusal carries; the page shows them as they are. */
export const NO_HTTPS_NAME =
  "Zephium reaches Lära by its https name on your tailnet, and this Lära has none set up. Whoever set up this Mac can start Lära with --allow-host <mac>.<tailnet>.ts.net and --behind-https.";
export const SIGNED_REFUSED = "A device paired with Zephium cannot add or remove devices.";
export const NOT_FROM_PAGE = "Pairing works only from Lära's own Settings page.";
export const TOO_MANY = "Too many links were made in the last minute. Wait a minute and try again.";

export function isPairPath(path: string): boolean {
  return path === API_PAIR || path === API_DEVICES || REVOKE.test(path);
}

/**
 * The https origin Zephium is to call, or null when this server has none. The page's own door
 * when it is https on an --allow-host .ts.net name (the name and port the browser used); else
 * the first --allow-host .ts.net name: on the HTTPS proxy (--behind-https) at its own port 443,
 * or on this server's TLS listener at its port.
 */
export function pairBase(options: { door: Door; allowHosts: readonly string[]; behindHttps: boolean; tls: boolean; port: number }): string | null {
  const { door, allowHosts } = options;
  const doorName = door.host.replace(/:\d+$/, "");
  if (door.scheme === "https" && doorName.endsWith(".ts.net") && allowHosts.includes(doorName)) return "https://" + door.host;
  const name = allowHosts.find((h) => h.endsWith(".ts.net"));
  if (name === undefined) return null;
  if (options.behindHttps) return "https://" + name;
  if (options.tls) return "https://" + name + ":" + options.port;
  return null;
}

/** When each device was last heard from, epoch milliseconds: the replay floor's newest accepted time (replay.ts). */
export function replayLastSeen(path: string): () => Promise<ReadonlyMap<string, number>> {
  return async () => {
    const seen = new Map<string, number>();
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch {
      return seen;
    }
    try {
      const value = JSON.parse(text) as unknown;
      if (!isRecord(value) || !isRecord(value.newest)) return seen;
      for (const [device, ts] of Object.entries(value.newest)) if (typeof ts === "number" && Number.isSafeInteger(ts)) seen.set(device, ts * 1000);
    } catch {
      // A floor that does not read says nothing of when a device was seen.
    }
    return seen;
  };
}

/** A sliding window: at most max takes in any windowMs. */
export function rateLimit(options: { max: number; windowMs: number; now: () => number }): { take(): { ok: true } | { ok: false; retryAfterSeconds: number } } {
  const taken: number[] = [];
  return {
    take() {
      const now = options.now();
      while (taken.length > 0 && now - taken[0]! >= options.windowMs) taken.shift();
      if (taken.length >= options.max) return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((taken[0]! + options.windowMs - now) / 1000)) };
      taken.push(now);
      return { ok: true };
    },
  };
}

export interface PairRouteDeps {
  readonly devices: DeviceRegistry;
  readonly allowHosts: readonly string[];
  readonly behindHttps: boolean;
  /** This server serves TLS itself (--tls-cert). */
  readonly tls: boolean;
  readonly port: () => number;
  readonly randomBytes: (n: number) => Uint8Array;
  readonly now: () => number;
  readonly lastSeen: () => Promise<ReadonlyMap<string, number>>;
  /** Never given the link or the secret. */
  readonly log: (line: string) => void;
  readonly limit?: { readonly max: number; readonly windowMs: number };
}

/** Where the request came from, as the server's door check read it, and whether a paired device signed it (and it verified). */
export interface PairCall {
  readonly door: Door;
  readonly signed: boolean;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const refuse = (status: number, error: string, message: string, headers: Record<string, string> = {}): Response => json(status, { error, message }, headers);

/** Whether a write came from this server's own page (see the module's note). */
export function fromOwnPage(request: Request, door: Door): boolean {
  if (request.headers.get(PAIR_HEADER) !== "1") return false;
  const origin = request.headers.get("origin");
  if (origin === null || origin.toLowerCase() !== door.scheme + "://" + door.host.toLowerCase()) return false;
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}

export function createPairRoute(deps: PairRouteDeps): (request: Request, call: PairCall) => Promise<Response> {
  const limit = rateLimit({ max: deps.limit?.max ?? PAIR_LIMIT, windowMs: deps.limit?.windowMs ?? PAIR_WINDOW_MS, now: deps.now });

  const list = async (): Promise<Response> => {
    const [devices, seen] = await Promise.all([deps.devices.list(), deps.lastSeen()]);
    return json(
      200,
      devices.map((d) => {
        const at = seen.get(d.id);
        return { id: d.id, label: d.label, pairedAt: d.pairedAt, revoked: d.revoked, ...(at !== undefined ? { lastSeen: at } : {}) };
      }),
    );
  };

  const guard = (request: Request, call: PairCall): Response | null => {
    if (request.method !== "POST") return refuse(405, "method", "POST only", { allow: "POST" });
    if (call.signed) return refuse(403, "signed", SIGNED_REFUSED);
    if (!fromOwnPage(request, call.door)) return refuse(403, "not-from-page", NOT_FROM_PAGE);
    return null;
  };

  const pair = async (request: Request, call: PairCall): Promise<Response> => {
    const base = pairBase({ door: call.door, allowHosts: deps.allowHosts, behindHttps: deps.behindHttps, tls: deps.tls, port: deps.port() });
    if (base === null) return refuse(409, "no-https-name", NO_HTTPS_NAME);
    const text = await request.text();
    if (text.length > MAX_BODY) return refuse(413, "too-large", "too large");
    let label: unknown;
    try {
      const body = JSON.parse(text) as unknown;
      label = isRecord(body) ? body.label : undefined;
    } catch {
      return refuse(400, "label", "The body must be JSON with a label.");
    }
    if (typeof label !== "string" || !isLabel(label.trim())) return refuse(400, "label", "A name is 1 to 64 characters.");
    const taken = limit.take();
    if (!taken.ok) return refuse(429, "too-many", TOO_MANY, { "retry-after": String(taken.retryAfterSeconds) });
    try {
      const made = await deps.devices.pair({ label: label.trim(), base, randomBytes: deps.randomBytes, now: deps.now });
      deps.log("lara-server: paired " + made.device.id + " from Settings");
      return json(200, { link: made.link, device: { id: made.device.id, label: made.device.label } });
    } catch (e) {
      if (e instanceof DeviceInputError) return refuse(400, "label", e.message);
      throw e;
    }
  };

  return async (request, call) => {
    const path = new URL(request.url).pathname;
    if (path === API_DEVICES) {
      if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "method", "GET only", { allow: "GET" });
      return list();
    }
    const refused = guard(request, call);
    if (refused !== null) return refused;
    if (path === API_PAIR) return pair(request, call);
    const id = REVOKE.exec(path)?.[1];
    if (id === undefined) return refuse(404, "not-found", "not found");
    if (!(await deps.devices.revoke(id))) return refuse(404, "no-device", "No device has that id.");
    deps.log("lara-server: removed device " + id + " from Settings");
    return json(200, { id, revoked: true });
  };
}
