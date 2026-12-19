/**
 * Finds what in the page would reach past the bundle: absolute http(s) or ws(s) addresses,
 * protocol-relative addresses, and loads (fetch, import, src, href, url()) of anything that is
 * neither a bundle file nor under /api/. The host opens the bundle offline, so any of these
 * fails or leaks.
 *
 * It reads text with patterns, not a parser: a load whose target is computed at run time cannot
 * be judged and is counted as unchecked, not passed or failed.
 */
import { API_PREFIX } from "./host-format.ts";

export type RefKind = "absolute-url" | "protocol-relative" | "load-outside" | "script-data";

export interface NetworkRef {
  readonly file: string;
  readonly line: number;
  readonly kind: RefKind;
  readonly text: string;
}

export interface ScanResult {
  readonly refs: readonly NetworkRef[];
  /** Loads whose target is computed at run time, by file and line. */
  readonly unchecked: readonly { readonly file: string; readonly line: number; readonly text: string }[];
}

/**
 * XML namespace names: identifiers the DOM compares as text, never fetched. Only these exact
 * texts are let through.
 */
export const NAMESPACE_NAMES: readonly string[] = [
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/1999/xhtml",
  "http://www.w3.org/1998/Math/MathML",
  "http://www.w3.org/1999/xlink",
  "http://www.w3.org/2000/xmlns/",
  "http://www.w3.org/XML/1998/namespace",
];

/** Absolute addresses of every network scheme; a scheme the host cannot serve is still a reach outside. */
const ABSOLUTE = /\b(?:https?|wss?|ftps?|sftp|file|gopher|ssh|telnet|smb|rtmp|rtsp):\/\/[^\s"'`<>()\\]*/gi;
const ABSOLUTE_SCHEMES = new Set(["http", "https", "ws", "wss", "ftp", "ftps", "sftp", "file", "gopher", "ssh", "telnet", "smb", "rtmp", "rtsp"]);
/** A slash written as a JS or JSON escape (a backslash before a slash, or the u002f and x2f escapes), read as a slash before the address scans. */
const ESCAPED_SLASH = /\\(?:\/|u002[fF]|x2[fF])/g;
/** <meta http-equiv="refresh" content="0; url=..."> navigates on its own. */
const META_REFRESH = /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?refresh\b[^>]*>/gi;
const META_CONTENT = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
/** A script element and its src: data: there is code from outside the bundle's files. */
const SCRIPT_SRC = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
/** XMLHttpRequest's open(method, url): the second argument is a load. */
const XHR_OPEN = /\.open\s*\(\s*(["'`])[A-Za-z]+\1\s*,\s*([^)]{0,200})/g;
/** fetch and its kin reached by a bracket, as window["fetch"]: the scan cannot follow it. */
const BRACKET_LOAD = /\[\s*(["'`])(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker|SharedWorker)\1\s*\]/g;
/** String pieces joined into "//host" or "scheme://host" at run time. */
const JOINED_ADDRESS = [
  /(["'`])[^"'`\n]*\/\1\s*\+\s*(["'`])\//g,
  /(["'`])(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/\1\s*\+/g,
  // A scheme of the network joined to the rest ("https:" + ...); a key prefix such as "view:" + id is no address.
  /(["'`])(?:https?|wss?|ftps?|sftp|file|gopher|ssh|telnet|smb|rtmp|rtsp):\/?\1\s*\+/gi,
  /\+\s*(["'`])\/\/(?:\1|[^"'`\s]*\1)/g,
];
const HTML_ATTR = /(?<![\w-])(src|href|action|formaction|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
const JS_PROTOCOL_RELATIVE = /(["'`])\/\/(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}[^"'`\s]*/g;
/** A call that loads its first argument; the argument is a literal (judged) or not (unchecked). */
const JS_LOAD = /(?<![\w$.])(?:(?:window|self|globalThis|top|parent)\s*\.\s*)?(?:fetch|import|importScripts|navigator\.sendBeacon|new\s+(?:WebSocket|EventSource|Worker|SharedWorker))\s*\(\s*([^)]{0,200})/g;
const JS_STATIC_IMPORT = /(?<![\w$.])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?(["'])([^"'\n]+)\1/g;

export type Has = (path: string) => boolean;

/** Scans one file; has() tells whether a bundle path exists. Files other than HTML, CSS and JS are skipped. */
export function scanFile(path: string, text: string, has: Has): ScanResult {
  const kind = fileKind(path);
  if (kind === null) return { refs: [], unchecked: [] };
  const refs: NetworkRef[] = [];
  const unchecked: { file: string; line: number; text: string }[] = [];
  const lineAt = lineFinder(text);
  const add = (index: number, k: RefKind, t: string): void => {
    refs.push({ file: path, line: lineAt(index), kind: k, text: t.slice(0, 200) });
  };
  const target = (index: number, raw: string): void => {
    const why = targetProblem(raw, path, has);
    if (why !== null) add(index, why, raw);
  };

  const unsure = (index: number, t: string): void => {
    unchecked.push({ file: path, line: lineAt(index), text: t.slice(0, 120) });
  };
  // Escaped slashes are read as slashes; the replacement keeps every line where it was.
  const plain = kind === "css" ? text : text.replace(ESCAPED_SLASH, "/");
  for (const m of plain.matchAll(ABSOLUTE)) {
    const url = m[0].replace(/[.,;:]+$/, "");
    if (!NAMESPACE_NAMES.includes(url)) add(m.index, "absolute-url", url);
  }
  if (kind === "html") {
    for (const m of text.matchAll(HTML_ATTR)) target(m.index, m[2] ?? m[3] ?? m[4] ?? "");
    for (const m of text.matchAll(META_REFRESH)) {
      const content = META_CONTENT.exec(m[0]);
      const url = /\burl\s*=\s*["']?([^"';]*)/i.exec(content?.[1] ?? content?.[2] ?? "");
      if (url !== null) target(m.index, url[1] ?? "");
    }
    for (const m of text.matchAll(SCRIPT_SRC)) {
      const src = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (/^data:/i.test(src)) add(m.index, "script-data", src);
    }
  }
  if (kind === "html" || kind === "css") {
    for (const m of text.matchAll(CSS_URL)) target(m.index, m[1] ?? m[2] ?? m[3] ?? "");
    for (const m of text.matchAll(CSS_IMPORT)) target(m.index, m[1] ?? m[2] ?? "");
  }
  if (kind === "html" || kind === "js") {
    for (const m of plain.matchAll(JS_PROTOCOL_RELATIVE)) add(m.index, "protocol-relative", m[0].slice(1));
    for (const m of text.matchAll(BRACKET_LOAD)) unsure(m.index, m[0]);
    for (const re of JOINED_ADDRESS) for (const m of plain.matchAll(re)) unsure(m.index, m[0]);
    const loads = [...text.matchAll(JS_LOAD)].map((m) => ({ index: m.index, whole: m[0], arg: m[1] ?? "", code: /\b(?:import|importScripts|Worker|SharedWorker)\b/.test(m[0].slice(0, m[0].indexOf("("))) }));
    for (const m of text.matchAll(XHR_OPEN)) loads.push({ index: m.index, whole: m[0], arg: m[2] ?? "", code: false });
    for (const m of loads) {
      const arg = m.arg.trimStart();
      const literal = /^(["'`])/.exec(arg);
      if (literal === null) {
        unsure(m.index, m.whole);
        continue;
      }
      const q = literal[1]!;
      const end = arg.indexOf(q, 1);
      const body = end < 0 ? arg.slice(1) : arg.slice(1, end);
      const hole = q === "`" ? body.indexOf("${") : -1;
      if (hole < 0) {
        if (m.code && /^data:/i.test(body.trim())) add(m.index, "script-data", body);
        else target(m.index, body.replace(ESCAPED_SLASH, "/"));
        continue;
      }
      // A template with a computed part: only its fixed start can be judged.
      const start = body.slice(0, hole);
      if (start === "") unsure(m.index, m.whole);
      else if (!start.startsWith(API_PREFIX)) add(m.index, "load-outside", start + "${...}");
    }
    for (const m of text.matchAll(JS_STATIC_IMPORT)) {
      const t = m[2] ?? "";
      if (/^data:/i.test(t.trim())) add(m.index, "script-data", t);
      else target(m.index, t);
    }
  }
  // In HTML an attribute value can be found by both the attribute and the script patterns.
  const seen = new Set<string>();
  const unique = refs.filter((r) => {
    const key = r.line + " " + r.kind + " " + r.text;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const seenU = new Set<string>();
  const uniqueU = unchecked.filter((u) => {
    const key = u.line + " " + u.text;
    if (seenU.has(key)) return false;
    seenU.add(key);
    return true;
  });
  return { refs: unique, unchecked: uniqueU.sort((a, b) => a.line - b.line) };
}

/** Scans every file of a bundle, in path order. */
export function scanBundle(files: ReadonlyMap<string, Uint8Array>): ScanResult {
  const has: Has = (p) => files.has(p);
  const refs: NetworkRef[] = [];
  const unchecked: { file: string; line: number; text: string }[] = [];
  const decoder = new TextDecoder();
  for (const path of [...files.keys()].sort()) {
    const r = scanFile(path, decoder.decode(files.get(path)), has);
    refs.push(...r.refs);
    unchecked.push(...r.unchecked);
  }
  return { refs, unchecked };
}

function fileKind(path: string): "html" | "css" | "js" | null {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "html" || ext === "htm" || ext === "svg") return "html";
  if (ext === "css") return "css";
  if (ext === "js" || ext === "mjs") return "js";
  return null;
}

/**
 * Why a load target reaches outside the bundle, or null when it stays inside: under /api/, a
 * bundle file, a fragment, or a data: or blob: address. Absolute addresses are reported by the
 * address scan, so they are not reported twice here.
 */
export function targetProblem(raw: string, from: string, has: Has): RefKind | null {
  const t = raw.trim();
  if (t === "" || t.startsWith("#")) return null;
  if (t.startsWith("//")) return "protocol-relative";
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(t);
  if (scheme !== null) {
    const s = scheme[1]!.toLowerCase();
    if (s === "data" || s === "blob" || s === "mailto" || s === "tel" || s === "javascript") return null;
    // An address the address scan reports is not reported twice.
    return ABSOLUTE_SCHEMES.has(s) && /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(t) ? null : "load-outside";
  }
  if (t.startsWith(API_PREFIX)) return null;
  const resolved = resolvePath(t.replace(/[?#].*$/, ""), from);
  if (resolved === null) return "load-outside";
  return has(resolved) || has(resolved === "" ? "index.html" : resolved + "/index.html") || has(resolved.replace(/\/$/, "") + "/index.html")
    ? null
    : "load-outside";
}

/** A bundle path for a reference from a file, or null when it climbs out of the bundle. */
function resolvePath(ref: string, from: string): string | null {
  const parts = ref.startsWith("/") ? [] : from.split("/").slice(0, -1);
  const trailing = ref.endsWith("/");
  for (const p of ref.split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(safeDecode(p));
  }
  const joined = parts.join("/");
  return trailing && joined !== "" ? joined + "/" : joined;
}

function safeDecode(p: string): string {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

function lineFinder(text: string): (index: number) => number {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}
