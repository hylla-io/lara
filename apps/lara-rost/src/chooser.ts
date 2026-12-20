/**
 * The chooser's request handler, apart from the listening socket so tests call it with plain Requests.
 * It answers only requests whose Host is the bound address and port (or a name allowed for a proxy in
 * front, such as tailscale serve), serves audio only from the
 * cache folder, lists no folder, and takes small JSON posts only.
 */
import { SILENT_WAV_BYTES } from "@hylla-io/paj";
import { join } from "node:path";
import { hostOk, originOk, type Access } from "./access.ts";
import { CapError } from "./budget.ts";
import { CACHE_FILE } from "./cache.ts";
import { findVoice } from "./catalog.ts";
import type { Clock } from "./edges.ts";
import { UnknownVoiceError, type VoiceEngine } from "./engine.ts";
import { FAVICON_PNG_FILE, HOUSE_CSS, ICON_SVG } from "./house.ts";
import { MissingKeyError } from "./openai.ts";
import { choiceText, MAX_SAMPLE_CHARS, PAGE_CSS, PAGE_JS, renderPage, SPEEDS } from "./page.ts";
import { rangeResponse } from "./range.ts";
import { readChoice, writeChoice } from "./settings.ts";
import { MEDIA_TYPES, type AudioFormat } from "./types.ts";

export const MAX_BODY_BYTES = 4096;

export interface ChooserOptions {
  readonly engine: VoiceEngine;
  /** The address and port the server is bound to; the only Host it answers. */
  readonly host: string;
  readonly port: number;
  /** Names a proxy in front may use as Host, with this port; see access.ts. */
  readonly allowHosts?: readonly string[];
  /** True when an HTTPS proxy sits in front, so writes come from https://<allowed name>:<port>. */
  readonly behindHttps?: boolean;
  readonly settingsPath: string;
  readonly clock: Clock;
  /** Reads a cached audio file; injected so tests need no disk. */
  readonly readAudio?: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>;
}

export { hostHeaderFor } from "./access.ts";

const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function reply(body: BodyInit, type: string, status = 200): Response {
  return new Response(body, { status, headers: { ...BASE_HEADERS, "Content-Type": type } });
}

function json(value: unknown, status = 200): Response {
  return reply(JSON.stringify(value), "application/json; charset=utf-8", status);
}

const fail = (status: number, error: string) => json({ error }, status);

async function readSmallJson(request: Request): Promise<Record<string, unknown> | Response> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) return fail(415, "send JSON");
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return fail(413, "too large");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return fail(413, "too large");
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(400, "send a JSON object");
    return value as Record<string, unknown>;
  } catch {
    return fail(400, "not JSON");
  }
}

function readSpeed(value: unknown): number | null {
  return typeof value === "number" && SPEEDS.includes(value) ? value : null;
}

export function createChooser(options: ChooserOptions): (request: Request) => Promise<Response> {
  const access: Access = {
    host: options.host,
    port: options.port,
    ...(options.allowHosts === undefined ? {} : { allowHosts: options.allowHosts }),
    ...(options.behindHttps === undefined ? {} : { behindHttps: options.behindHttps }),
  };
  const readAudio =
    options.readAudio ??
    (async (path: string) => {
      const f = Bun.file(path);
      return (await f.exists()) ? new Uint8Array(await f.arrayBuffer()) : null;
    });

  return async (request) => {
    // A page on another site cannot reach this server by renaming itself (DNS rebinding).
    if (!hostOk(request.headers.get("host"), access)) return fail(421, "wrong host");
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" || request.method === "HEAD") {
      if (path === "/") {
        const [groups, choice] = await Promise.all([options.engine.catalog(), readChoice(options.settingsPath)]);
        return reply(renderPage(groups, choice), "text/html; charset=utf-8");
      }
      if (path === "/app.js") return reply(PAGE_JS, "text/javascript; charset=utf-8");
      if (path === "/app.css") return reply(PAGE_CSS, "text/css; charset=utf-8");
      if (path === "/house.css") return reply(HOUSE_CSS, "text/css; charset=utf-8");
      if (path === "/favicon.svg") return reply(ICON_SVG, "image/svg+xml");
      if (path === "/favicon-32.png") return reply(await Bun.file(FAVICON_PNG_FILE).bytes(), "image/png");
      // A tenth of a second of silence, played inside a tap so later sound is allowed (iOS's autoplay rule).
      if (path === "/silence.wav") return rangeResponse(request, new Uint8Array(SILENT_WAV_BYTES), { ...BASE_HEADERS, "Content-Type": "audio/wav" });
      if (path.startsWith("/audio/")) {
        const name = path.slice("/audio/".length);
        if (!CACHE_FILE.test(name)) return fail(404, "not found");
        const audio = await readAudio(join(options.engine.cache.dir, name));
        if (audio === null) return fail(404, "not found");
        const ext = name.slice(name.lastIndexOf(".") + 1) as AudioFormat;
        // iOS plays audio only from a server that honours byte ranges.
        return rangeResponse(request, audio, { ...BASE_HEADERS, "Content-Type": MEDIA_TYPES[ext] });
      }
      return fail(404, "not found");
    }

    if (request.method !== "POST") return fail(405, "method not allowed");
    if (path !== "/api/sample" && path !== "/api/choose") return fail(404, "not found");
    // Browsers send Origin on posts; one from elsewhere is refused.
    if (!originOk(request.headers.get("origin"), access)) return fail(403, "wrong origin");
    const body = await readSmallJson(request);
    if (body instanceof Response) return body;
    const voice = body.voice;
    const speed = readSpeed(body.speed ?? 1);
    if (typeof voice !== "string" || voice.length > 200) return fail(400, "voice must be a voice id");
    if (speed === null) return fail(400, `speed must be one of ${SPEEDS.join(", ")}`);

    if (path === "/api/choose") {
      const groups = await options.engine.catalog();
      if (findVoice(groups, voice) === undefined) return fail(400, "no such voice");
      // The explainers' switch for new ones is kept as the person left it.
      const before = (await readChoice(options.settingsPath))?.withNewExplainers;
      const choice = { voice, speed, chosenAt: options.clock().toISOString(), ...(before === undefined ? {} : { withNewExplainers: before }) };
      await writeChoice(options.settingsPath, choice);
      return json({ choice, message: choiceText(choice, groups) });
    }

    const text = body.text;
    if (typeof text !== "string" || text.trim() === "") return fail(400, "text must be words");
    if (text.length > MAX_SAMPLE_CHARS) return fail(400, `text must be at most ${MAX_SAMPLE_CHARS} characters`);
    try {
      const made = await options.engine.speak(voice, text.trim(), { speed });
      return json({ audio: `/audio/${made.fileName}`, seconds: made.clip.seconds, fromCache: made.fromCache });
    } catch (error) {
      if (error instanceof CapError) return fail(402, error.message);
      if (error instanceof MissingKeyError || error instanceof UnknownVoiceError) return fail(400, error.message);
      const message = error instanceof Error ? error.message : "the sample failed";
      return fail(502, message);
    }
  };
}
