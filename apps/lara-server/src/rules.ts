/**
 * The server's rules as plain functions: the flags, the Tailscale address, the Host and Origin
 * checks, and which URL paths may name a static file.
 */

export const DEFAULT_PORT = 8790;

export const DEFAULT_MAX_PAGES = 10_000;
export const DEFAULT_MAX_BYTES = 4 * 1024 ** 3;

export const USAGE = [
  "usage: bun apps/lara-server/src/index.ts [--port 8790] [--tailscale [--tls-cert <file> --tls-key <file>]] [--allow-host <name>]...",
  "         [--dev] [--data <folder>] [--max-pages <n>] [--max-bytes <n>[k|m|g]]",
  "         [--read-model <openrouter model id>] [--read-fallback-model <id>]... [--provider <slug>]... [--max-usd-per-day 1] [--estimate-usd-per-call 0.05]",
  "         [--reader openrouter | claude-code]   (claude-code: the claude program, safe-mode, no tools, no key; --read-model haiku by default)",
  "         [--allow-remote-math]   (FUNDERA_URL may then be a remote https address)",
  "         [--mac-voices]   (also offer the Mac's own say voices; off: voices come through a provider's API)",
  "         [--no-export]   (GET /api/export answers 403; whoever can reach the page could otherwise download every note)",
  "         [--convert-timeout 120]   (seconds one canvas conversion may take before it is stopped and marked failed)",
  "         [--embed openai:<model> | openrouter:<model>] [--embed-provider <slug>]... [--embed-dimensions <n>]",
  "         [--embed-max-usd-per-day 0.5] [--embed-usd-per-million <usd per million input tokens>]",
  "                             (search by meaning: OPENAI_API_KEY or OPENROUTER_API_KEY, read at each call; without --embed, words only;",
  "                             nothing is sent until search by meaning is switched on in Settings)",
  "         [--behind-https]   (an HTTPS proxy such as \"tailscale serve\" is in front of this http listener: for an --allow-host name",
  "                             the page's Origin must be https, and answers carry Strict-Transport-Security; needs --allow-host)",
  "         [--applet-icon]   (the applet manifest names its icon, brand/icon-applet-512.png; off: a Zephium that refuses",
  "                             unknown manifest keys would stop refreshing the copy)",
  "         [--speech-daily-seconds <n>] [--speech-daily-usd <usd>]   (speech to text's cap a day, in seconds of audio and dollars; absent: no cap)",
  "       bun apps/lara-server/src/index.ts up [the flags above] [--no-math]",
  "         (also starts the math service from services/fundera with uv, on a free port, and stops it on exit)",
  "       bun apps/lara-server/src/index.ts pair --base https://<mac>.<tailnet>.ts.net[:port] [--label <name>] [--data <folder>]",
  "       bun apps/lara-server/src/index.ts devices [--data <folder>]",
  "       bun apps/lara-server/src/index.ts revoke <device id> [--data <folder>]",
].join("\n");

export interface ServerArgs {
  readonly port: number;
  readonly tailscale: boolean;
  readonly allowHosts: readonly string[];
  /** Rebuild the page on change and send no-store for scripts too. */
  readonly dev: boolean;
  readonly dataDir: string | null;
  readonly help: boolean;
  /** Certificate and key from "tailscale cert"; with them the Tailscale listener serves https. */
  readonly tlsCert: string | null;
  readonly tlsKey: string | null;
  readonly maxPages: number;
  readonly maxBytes: number;
  /** Which reader: OpenRouter (the default) or the claude program (--reader claude-code). */
  readonly reader: "openrouter" | "claude-code";
  /** The model the reader asks; without it an OpenRouter reader is not ready, and claude-code asks haiku. */
  readonly readModel: string | null;
  /** Models tried in order when the provider finally refuses the reader's model (--read-fallback-model); none by default. */
  readonly readFallbackModels: readonly string[];
  /** OpenRouter provider slugs the reader may be routed to; empty means any. */
  readonly providers: readonly string[];
  readonly maxUsdPerDay: number;
  /** The cost a model call counts at before its reply says what it cost. */
  readonly estimateUsdPerCall: number;
  /** FUNDERA_URL may name a remote https service; without it only loopback http is allowed. */
  readonly allowRemoteMath: boolean;
  /** Turns GET /api/export off. */
  readonly noExport: boolean;
  /** Offers the Mac's own "say" voices too; off by default, so voices come through a provider's API. */
  readonly macVoices: boolean;
  /**
   * An HTTPS proxy ("tailscale serve") is in front of the loopback listener: a request for an
   * --allow-host name came over https, so its page's Origin is https and its answers carry HSTS.
   */
  readonly behindHttps: boolean;
  /** The embedder for search by meaning (--embed); null for words only. */
  readonly embed: EmbedSpec | null;
  /** The embedder's own daily cap, apart from the reader's. */
  readonly embedMaxUsdPerDay: number;
  /** OpenRouter provider slugs the embedder may be routed to (provider.only, no fallbacks); empty means any. */
  readonly embedProviders: readonly string[];
  /** The vector size asked of the model (the request's dimensions field); null asks for none. */
  readonly embedDimensions: number | null;
  /** The owner's price, for a reply that names no cost; null when not given ("price not known"). */
  readonly embedUsdPerMillionTokens: number | null;
  /** How long one canvas conversion may take, in milliseconds (--convert-timeout, given in seconds). */
  readonly convertTimeoutMs: number;
  /** The applet manifest names its icon file (the key "icon"); off by default (--applet-icon). */
  readonly appletIcon: boolean;
  /** Speech to text's cap a day: seconds of audio sent to a listener, and dollars; null: no cap (--speech-daily-seconds, --speech-daily-usd). */
  readonly speechDailySeconds: number | null;
  readonly speechDailyUsd: number | null;
}

/** The time limit of one canvas conversion when --convert-timeout is not given. */
export const DEFAULT_CONVERT_TIMEOUT_SECONDS = 120;

export const EMBED_PROVIDERS = ["openai", "openrouter"] as const;
export type EmbedProvider = (typeof EMBED_PROVIDERS)[number];

export interface EmbedSpec {
  readonly provider: EmbedProvider;
  readonly model: string;
}

/** "openai:text-embedding-3-small" or "openrouter:<vendor>/<model>"; null when it does not read. */
export function parseEmbedSpec(text: string): EmbedSpec | null {
  const at = text.indexOf(":");
  if (at < 0) return null;
  const provider = text.slice(0, at);
  const model = text.slice(at + 1);
  if (!(EMBED_PROVIDERS as readonly string[]).includes(provider) || !MODEL_ID.test(model)) return null;
  return { provider: provider as EmbedProvider, model };
}

export const DEFAULT_EMBED_MAX_USD_PER_DAY = 0.5;
/** The largest vector size the flag takes; 3072 is the largest any embedding model we know of makes. */
export const MAX_EMBED_DIMENSIONS = 8192;
export const DEFAULT_MAX_USD_PER_DAY = 1;
export const DEFAULT_ESTIMATE_USD_PER_CALL = 0.05;

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const PROVIDER_SLUG = /^[a-z0-9][a-z0-9._/-]{0,63}$/;

function usd(flag: string, v: string): number {
  const n = /^[0-9]{1,6}(\.[0-9]{1,6})?$/.test(v) ? Number(v) : NaN;
  if (!(n >= 0)) throw new Error(flag + " " + v + ": not an amount of dollars such as 1 or 0.25\n" + USAGE);
  return n;
}

/** A whole number of bytes, with an optional k, m or g (powers of 1024). */
export function parseByteCount(text: string): number | null {
  const m = /^([0-9]{1,15})([kmg]?)$/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]) * 1024 ** "_kmg".indexOf((m[2] || "_").toLowerCase());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

export function parseArgs(args: readonly string[]): ServerArgs {
  let port = DEFAULT_PORT;
  let tailscale = false;
  let dev = false;
  let help = false;
  let dataDir: string | null = null;
  let tlsCert: string | null = null;
  let tlsKey: string | null = null;
  let maxPages = DEFAULT_MAX_PAGES;
  let maxBytes = DEFAULT_MAX_BYTES;
  let readModel: string | null = null;
  const readFallbackModels: string[] = [];
  let reader: "openrouter" | "claude-code" = "openrouter";
  let maxUsdPerDay = DEFAULT_MAX_USD_PER_DAY;
  let estimateUsdPerCall = DEFAULT_ESTIMATE_USD_PER_CALL;
  let allowRemoteMath = false;
  let noExport = false;
  let macVoices = false;
  let behindHttps = false;
  let appletIcon = false;
  let speechDailySeconds: number | null = null;
  let speechDailyUsd: number | null = null;
  let embed: EmbedSpec | null = null;
  let embedMaxUsdPerDay = DEFAULT_EMBED_MAX_USD_PER_DAY;
  let embedDimensions: number | null = null;
  let embedUsdPerMillionTokens: number | null = null;
  const embedProviders: string[] = [];
  let convertTimeoutMs = DEFAULT_CONVERT_TIMEOUT_SECONDS * 1000;
  const providers: string[] = [];
  const allowHosts: string[] = [];
  const value = (i: number, flag: string): string => {
    const v = args[i];
    if (v === undefined || v.startsWith("--")) throw new Error(flag + " needs a value\n" + USAGE);
    return v;
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case "--port": {
        const v = value(++i, "--port");
        const n = /^[0-9]{1,5}$/.test(v) ? Number(v) : NaN;
        if (!(n <= 65535)) throw new Error("--port " + v + ": not a port number\n" + USAGE);
        port = n;
        break;
      }
      case "--tailscale":
        tailscale = true;
        break;
      case "--allow-host": {
        const name = value(++i, "--allow-host").toLowerCase();
        if (!HOST_NAME.test(name)) throw new Error("--allow-host " + name + ": not a host name\n" + USAGE);
        if (!allowHosts.includes(name)) allowHosts.push(name);
        break;
      }
      case "--dev":
        dev = true;
        break;
      case "--data":
        dataDir = value(++i, "--data");
        break;
      case "--tls-cert":
        tlsCert = value(++i, "--tls-cert");
        break;
      case "--tls-key":
        tlsKey = value(++i, "--tls-key");
        break;
      case "--max-pages": {
        const v = value(++i, "--max-pages");
        if (!/^[1-9][0-9]{0,8}$/.test(v)) throw new Error("--max-pages " + v + ": not a whole number from 1\n" + USAGE);
        maxPages = Number(v);
        break;
      }
      case "--max-bytes": {
        const v = value(++i, "--max-bytes");
        const n = parseByteCount(v);
        if (n === null) throw new Error("--max-bytes " + v + ": not a byte count such as 500m or 4g\n" + USAGE);
        maxBytes = n;
        break;
      }
      case "--read-model": {
        const v = value(++i, "--read-model");
        if (!MODEL_ID.test(v)) throw new Error("--read-model " + v + ": not a model id such as vendor/model\n" + USAGE);
        readModel = v;
        break;
      }
      case "--read-fallback-model": {
        const v = value(++i, "--read-fallback-model");
        if (!MODEL_ID.test(v)) throw new Error("--read-fallback-model " + v + ": not a model id such as vendor/model\n" + USAGE);
        if (!readFallbackModels.includes(v)) readFallbackModels.push(v);
        break;
      }
      case "--reader": {
        const v = value(++i, "--reader");
        if (v !== "openrouter" && v !== "claude-code") throw new Error("--reader " + v + ": not openrouter or claude-code\n" + USAGE);
        reader = v;
        break;
      }
      case "--provider": {
        const v = value(++i, "--provider").toLowerCase();
        if (!PROVIDER_SLUG.test(v)) throw new Error("--provider " + v + ": not a provider slug\n" + USAGE);
        if (!providers.includes(v)) providers.push(v);
        break;
      }
      case "--max-usd-per-day":
        maxUsdPerDay = usd("--max-usd-per-day", value(++i, "--max-usd-per-day"));
        break;
      case "--estimate-usd-per-call":
        estimateUsdPerCall = usd("--estimate-usd-per-call", value(++i, "--estimate-usd-per-call"));
        break;
      case "--allow-remote-math":
        allowRemoteMath = true;
        break;
      case "--no-export":
        noExport = true;
        break;
      case "--mac-voices":
        macVoices = true;
        break;
      case "--behind-https":
        behindHttps = true;
        break;
      case "--applet-icon":
        appletIcon = true;
        break;
      case "--speech-daily-seconds": {
        const v = value(++i, "--speech-daily-seconds");
        if (!/^[1-9][0-9]{0,5}$/.test(v)) throw new Error("--speech-daily-seconds " + v + ": not a whole number of seconds from 1\n" + USAGE);
        speechDailySeconds = Number(v);
        break;
      }
      case "--speech-daily-usd":
        speechDailyUsd = usd("--speech-daily-usd", value(++i, "--speech-daily-usd"));
        break;
      case "--embed": {
        const v = value(++i, "--embed");
        embed = parseEmbedSpec(v);
        if (embed === null) throw new Error("--embed " + v + ": not openai:<model> or openrouter:<model>\n" + USAGE);
        break;
      }
      case "--embed-max-usd-per-day":
        embedMaxUsdPerDay = usd("--embed-max-usd-per-day", value(++i, "--embed-max-usd-per-day"));
        break;
      case "--embed-usd-per-million":
        embedUsdPerMillionTokens = usd("--embed-usd-per-million", value(++i, "--embed-usd-per-million"));
        break;
      case "--embed-provider": {
        const v = value(++i, "--embed-provider").toLowerCase();
        if (!PROVIDER_SLUG.test(v)) throw new Error("--embed-provider " + v + ": not a provider slug\n" + USAGE);
        if (!embedProviders.includes(v)) embedProviders.push(v);
        break;
      }
      case "--embed-dimensions": {
        const v = value(++i, "--embed-dimensions");
        if (!/^[1-9][0-9]{0,4}$/.test(v) || Number(v) > MAX_EMBED_DIMENSIONS) throw new Error("--embed-dimensions " + v + ": not a whole number from 1 to " + MAX_EMBED_DIMENSIONS + "\n" + USAGE);
        embedDimensions = Number(v);
        break;
      }
      case "--convert-timeout": {
        const v = value(++i, "--convert-timeout");
        if (!/^[1-9][0-9]{0,4}$/.test(v) || Number(v) > 3600) throw new Error("--convert-timeout " + v + ": not a whole number of seconds from 1 to 3600\n" + USAGE);
        convertTimeoutMs = Number(v) * 1000;
        break;
      }
      case "--help":
      case "-h":
        help = true;
        break;
      default:
        throw new Error("unknown argument " + String(arg) + "\n" + USAGE);
    }
  }
  if ((tlsCert === null) !== (tlsKey === null)) throw new Error("--tls-cert and --tls-key go together\n" + USAGE);
  if (tlsCert !== null && !tailscale) throw new Error("--tls-cert and --tls-key serve the Tailscale address; give --tailscale too\n" + USAGE);
  if (behindHttps && allowHosts.length === 0) throw new Error("--behind-https needs the proxy's name: give --allow-host <mac>.<tailnet>.ts.net\n" + USAGE);
  if (reader === "claude-code" && readFallbackModels.length > 0) throw new Error("--read-fallback-model goes with an OpenRouter reader, not --reader claude-code\n" + USAGE);
  if (reader === "claude-code" && providers.length > 0) throw new Error("--provider routes OpenRouter; it does not go with --reader claude-code\n" + USAGE);
  if (embedProviders.length > 0 && embed?.provider !== "openrouter") throw new Error("--embed-provider routes OpenRouter; give --embed openrouter:<model> with it\n" + USAGE);
  return { port, tailscale, allowHosts, dev, dataDir, help, tlsCert, tlsKey, maxPages, maxBytes, reader, readModel, readFallbackModels, providers, maxUsdPerDay, estimateUsdPerCall, allowRemoteMath, noExport, macVoices, behindHttps, embed, embedProviders, embedDimensions, embedMaxUsdPerDay, embedUsdPerMillionTokens, convertTimeoutMs, appletIcon, speechDailySeconds, speechDailyUsd };
}

/**
 * The one line to print when the Tailscale address is served over plain http: the iPad then
 * treats the page as not in a secure context. Null when there is nothing to say.
 */
export function secureContextNote(args: Pick<ServerArgs, "tailscale" | "tlsCert" | "allowHosts"> & { readonly behindHttps?: boolean }): string | null {
  if (!args.tailscale || args.tlsCert !== null || args.behindHttps === true) return null;
  const name = args.allowHosts.find((h) => h.endsWith(".ts.net")) ?? "<mac>.<tailnet>.ts.net";
  return "lara-server: the Tailscale address is plain http, so the page there is not in a secure context; make a certificate with: tailscale cert " + name + " (then pass --tls-cert " + name + ".crt --tls-key " + name + ".key)";
}

/** One entry of os.networkInterfaces(). */
export interface NetIface {
  readonly address: string;
  readonly family: string | number;
  readonly internal: boolean;
}

function ipv4Octets(s: string): number[] | null {
  const m = /^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$/.exec(s);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}

/** Whether an address is in Tailscale's range, 100.64.0.0/10. */
export function isTailscaleIpv4(address: string): boolean {
  const o = ipv4Octets(address);
  return o !== null && o[0] === 100 && o[1]! >= 64 && o[1]! <= 127;
}

/** The first IPv4 address in 100.64.0.0/10, in interface order; null when there is none. */
export function pickTailscaleAddress(ifaces: Readonly<Record<string, readonly NetIface[] | undefined>>): string | null {
  for (const list of Object.values(ifaces)) {
    for (const a of list ?? []) {
      if (a.internal || (a.family !== "IPv4" && a.family !== 4)) continue;
      if (isTailscaleIpv4(a.address)) return a.address;
    }
  }
  return null;
}

/** A Host value's name and port; null when it is malformed. */
function splitHost(host: string): { name: string; port: number | null } | null {
  const h = host.trim().toLowerCase();
  let name: string;
  let port: string | null;
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    if (end < 0) return null;
    name = h.slice(0, end + 1);
    const rest = h.slice(end + 1);
    if (rest === "") port = null;
    else if (rest.startsWith(":")) port = rest.slice(1);
    else return null;
  } else {
    const at = h.indexOf(":");
    name = at < 0 ? h : h.slice(0, at);
    port = at < 0 ? null : h.slice(at + 1);
  }
  if (name === "") return null;
  if (port === null) return { name, port: null };
  if (!/^[0-9]{1,5}$/.test(port)) return null;
  return { name, port: Number(port) };
}

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Whether a Host header names this server: a loopback name, the address the listener is bound
 * to, or an --allow-host name, each with no port or this server's port. Any other name, such as
 * one a rebinding DNS answer points here, is refused.
 */
export function hostAllowed(options: {
  host: string | null;
  port: number;
  boundAddress: string;
  allowHosts: readonly string[];
}): boolean {
  if (options.host === null) return false;
  const split = splitHost(options.host);
  if (!split) return false;
  if (split.port !== null && split.port !== options.port) return false;
  return LOOPBACK_NAMES.has(split.name) || split.name === options.boundAddress || options.allowHosts.includes(split.name);
}

/**
 * How one request reached this server, as far as the server can trust it: the host its page was
 * served as, the scheme the browser used, and whether answers carry Strict-Transport-Security.
 */
export interface Door {
  /** The host and port the browser asked for, lower case, as it is in the page's Origin. */
  readonly host: string;
  readonly scheme: "http" | "https";
  readonly hsts: boolean;
}

/** One year: the browser keeps to https for the --allow-host names this long. */
export const HSTS_VALUE = "max-age=31536000";

/**
 * The door a request came through, or null when its Host is refused (see hostAllowed).
 *
 * Without behindHttps nothing changes: the scheme is the listener's own (https only on a TLS
 * listener). With behindHttps an HTTPS proxy is in front of the loopback listener, so:
 * - a Host that is an --allow-host name is the proxy's: its scheme is https, it may carry the
 *   proxy's port (the name alone stops DNS rebinding), and its answers carry HSTS;
 * - a loopback name keeps http, since a page opened on this Mac by 127.0.0.1 is plain http;
 * - X-Forwarded-Host and X-Forwarded-Proto are read only here, only for a request that came
 *   over loopback (the listener on 127.0.0.1, which nothing off this Mac reaches), and only when
 *   they say https and name an --allow-host name, and only after the Host itself passed. Any other
 *   forwarded header is ignored, so a forwarded header never widens what the Host check allows.
 */
export function doorOf(options: {
  host: string | null;
  port: number;
  boundAddress: string;
  allowHosts: readonly string[];
  /** The listener serves TLS itself (--tls-cert). */
  secure: boolean;
  behindHttps: boolean;
  forwardedHost?: string | null;
  forwardedProto?: string | null;
}): Door | null {
  const { host, allowHosts, behindHttps } = options;
  if (host === null) return null;
  const split = splitHost(host);
  if (split === null) return null;
  const proxied = behindHttps && allowHosts.includes(split.name);
  // The Host is checked first, forwarded headers or not: it is what stops DNS rebinding.
  if (!proxied && !hostAllowed(options)) return null;
  if (behindHttps && options.boundAddress === "127.0.0.1" && options.forwardedHost != null && options.forwardedProto != null) {
    const proto = options.forwardedProto.split(",")[0]!.trim().toLowerCase();
    const fwd = splitHost(options.forwardedHost.split(",")[0]!);
    if (proto === "https" && fwd !== null && allowHosts.includes(fwd.name)) {
      return { host: fwd.name + (fwd.port === null ? "" : ":" + fwd.port), scheme: "https", hsts: true };
    }
  }
  const normal = split.name + (split.port === null ? "" : ":" + split.port);
  if (proxied) return { host: normal, scheme: "https", hsts: true };
  return { host: normal, scheme: options.secure ? "https" : "http", hsts: false };
}

/** A write must come from this server's own page: no Origin (not a browser) or <scheme>://<Host>. */
export function originAllowed(options: { origin: string | null; host: string; secure?: boolean }): boolean {
  if (options.origin === null) return true;
  return options.origin.toLowerCase() === (options.secure ? "https://" : "http://") + options.host.trim().toLowerCase();
}

export type StaticTarget =
  | { readonly kind: "file"; readonly name: string }
  | { readonly kind: "notfound" }
  | { readonly kind: "refused"; readonly why: string };

/**
 * The file a URL path names under the static root, as a relative name. "/" is index.html.
 * Dot files and dot folders are never served; "..", empty parts, backslashes and NUL are refused.
 */
export function staticTarget(path: string): StaticTarget {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return { kind: "refused", why: "a bad escape" };
  }
  if (!decoded.startsWith("/")) return { kind: "refused", why: "not an absolute path" };
  if (decoded.includes("\0") || decoded.includes("\\")) return { kind: "refused", why: "a NUL or a backslash" };
  if (decoded === "/") return { kind: "file", name: "index.html" };
  const parts = decoded.slice(1).split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") return { kind: "refused", why: "an empty or dot part" };
    if (part.startsWith(".")) return { kind: "notfound" };
  }
  return { kind: "file", name: parts.join("/") };
}

const TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
  webmanifest: "application/manifest+json",
  txt: "text/plain; charset=utf-8",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  jpg: "image/jpeg", webm: "video/webm", mp4: "video/mp4", vtt: "text/vtt; charset=utf-8",
};

/**
 * The Content-Security-Policy of every answer. Media comes only from this origin: the sound-unlock clip
 * (site/silence.wav) and prepared narration clips are files the server serves, so neither data: nor blob:
 * media is allowed.
 */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export function contentType(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return (dot > 0 && TYPES[base.slice(dot + 1).toLowerCase()]) || "application/octet-stream";
}

/** HTML is never cached, so a new build shows on reload; scripts and styles too in dev. */
export function cacheControl(options: { contentType: string; dev: boolean }): string {
  if (options.contentType.startsWith("text/html") || options.dev) return "no-store";
  return "no-cache";
}
