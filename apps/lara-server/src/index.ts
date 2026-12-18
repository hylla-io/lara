#!/usr/bin/env bun
/**
 * lara-server: serves the iPad page (bundled at start with Bun.build, and again on change with
 * --dev) and keeps the strokes the page sends, as JSON lines under data/.
 *
 * Binds 127.0.0.1, and with --tailscale also the first address in 100.64.0.0/10, one listener
 * each; never 0.0.0.0. Every request's Host must name the listener (DNS rebinding); every write
 * must come from the page's own origin.
 */
import { type FSWatcher, watch } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { API_HIDE, API_SHOW, API_STROKES, siteLayout } from "lara-sida";
import {
  cacheControl,
  contentType,
  hostAllowed,
  type NetIface,
  originAllowed,
  parseArgs,
  pickTailscaleAddress,
  staticTarget,
  USAGE,
} from "./rules.ts";
import { createStrokeStore, StoreInputError, type StrokeStore } from "./store.ts";

export {
  cacheControl,
  contentType,
  DEFAULT_PORT,
  hostAllowed,
  isTailscaleIpv4,
  type NetIface,
  originAllowed,
  parseArgs,
  pickTailscaleAddress,
  type ServerArgs,
  staticTarget,
  type StaticTarget,
  USAGE,
} from "./rules.ts";
export { createStrokeStore, foldRecords, nodeFiles, type PageStrokes, StoreInputError, type StoreFiles, type StoreRecord, type StrokeStore } from "./store.ts";

/** A stroke of 100,000 samples is about 3 MB as JSON. */
const MAX_BODY = 8 * 1024 * 1024;
const REBUILD_SETTLE_MS = 150;

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

function reply(status: number, body: string | Uint8Array<ArrayBuffer>, type: string, cache = "no-store"): Response {
  return new Response(body, { status, headers: { "Content-Type": type, "Cache-Control": cache, ...SECURITY_HEADERS } });
}

const text = (status: number, body: string): Response => reply(status, body + "\n", "text/plain; charset=utf-8");
const json = (status: number, value: unknown): Response => reply(status, JSON.stringify(value), "application/json");

/** The page bundles, by URL path ("/assets/ink-page.js"). */
type Bundles = ReadonlyMap<string, string>;

async function bundle(dev: boolean): Promise<Bundles> {
  const result = await Bun.build({
    entrypoints: [...siteLayout.entrypoints],
    target: "browser",
    format: "esm",
    minify: !dev,
    sourcemap: dev ? "inline" : "none",
    throw: false,
  });
  if (!result.success) {
    throw new Error("the page does not build:\n" + result.logs.map((l) => String(l)).join("\n"));
  }
  const out = new Map<string, string>();
  for (const artifact of result.outputs) {
    if (artifact.kind !== "entry-point") continue;
    const name = artifact.path.slice(artifact.path.lastIndexOf("/") + 1);
    out.set("/assets/" + name, await artifact.text());
  }
  return out;
}

export interface StartOptions {
  readonly port: number;
  readonly tailscale: boolean;
  readonly allowHosts: readonly string[];
  readonly dev: boolean;
  readonly dataDir: string;
  readonly log: (line: string) => void;
  /** Defaults to os.networkInterfaces(); given in tests. */
  readonly interfaces?: () => Readonly<Record<string, readonly NetIface[] | undefined>>;
}

export interface RunningServer {
  readonly port: number;
  readonly urls: readonly string[];
  stop(): void;
}

interface Context {
  readonly options: StartOptions;
  readonly store: StrokeStore;
  readonly staticRoot: string;
  readonly bundles: () => Bundles;
  readonly port: () => number;
}

async function serveStatic(ctx: Context, path: string, head: boolean): Promise<Response> {
  const built = ctx.bundles().get(path);
  if (built !== undefined) {
    const type = contentType(path);
    return reply(200, head ? "" : built, type, cacheControl({ contentType: type, dev: ctx.options.dev }));
  }
  const target = staticTarget(path);
  if (target.kind === "refused") return text(400, "refused: " + target.why);
  if (target.kind === "notfound") return text(404, "not found");
  let full: string;
  try {
    full = await realpath(join(ctx.staticRoot, target.name));
    if (!full.startsWith(ctx.staticRoot + "/") || !(await stat(full)).isFile()) return text(404, "not found");
  } catch {
    return text(404, "not found");
  }
  const type = contentType(full);
  const body = head ? "" : new Uint8Array(await readFile(full));
  return reply(200, body, type, cacheControl({ contentType: type, dev: ctx.options.dev }));
}

async function serveApi(ctx: Context, request: Request, path: string, host: string): Promise<Response> {
  const page = new URL(request.url).searchParams.get("page") ?? "";
  try {
    if (request.method === "GET" && path === API_STROKES) {
      const { strokes, skipped } = await ctx.store.list(page);
      if (skipped > 0) ctx.options.log("lara-server: page " + page + ": " + skipped + " unreadable lines skipped");
      return json(200, { page, strokes });
    }
    if (request.method !== "POST") return text(405, "GET or POST only");
    if (!originAllowed({ origin: request.headers.get("origin"), host })) return text(403, "this Origin may not write");
    // A JSON content type makes a cross-site browser ask first, and this server never says yes.
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return text(415, "send application/json");
    }
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_BODY) return text(413, "too large");
    const body = await request.text();
    if (body.length > MAX_BODY) return text(413, "too large");
    if (path === API_STROKES) return json(200, await ctx.store.add(page, body));
    if (path === API_HIDE) return json(200, { hidden: await ctx.store.hide(page, body) });
    if (path === API_SHOW) return json(200, { shown: await ctx.store.show(page, body) });
    return text(404, "not found");
  } catch (e) {
    if (e instanceof StoreInputError) return text(400, e.message);
    throw e;
  }
}

async function handle(ctx: Context, request: Request, boundAddress: string): Promise<Response> {
  const host = request.headers.get("host");
  if (!hostAllowed({ host, port: ctx.port(), boundAddress, allowHosts: ctx.options.allowHosts }) || host === null) {
    return text(403, "this Host is not allowed");
  }
  const path = new URL(request.url).pathname;
  if (path === API_STROKES || path.startsWith(API_STROKES + "/")) return serveApi(ctx, request, path, host);
  if (request.method !== "GET" && request.method !== "HEAD") return text(405, "GET and HEAD only");
  return serveStatic(ctx, path, request.method === "HEAD");
}

/** Builds the page, then listens on 127.0.0.1 and, with tailscale, on the Tailscale address. */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  const log = options.log;
  let bundles = await bundle(options.dev);
  const staticRoot = await realpath(siteLayout.staticRoot);
  const listeners: ReturnType<typeof Bun.serve>[] = [];
  const watchers: FSWatcher[] = [];
  let port = options.port;
  const ctx: Context = {
    options,
    store: createStrokeStore({ dir: options.dataDir }),
    staticRoot,
    bundles: () => bundles,
    port: () => port,
  };

  let tailscaleAddress: string | null = null;
  if (options.tailscale) {
    tailscaleAddress = pickTailscaleAddress((options.interfaces ?? networkInterfaces)() as Record<string, NetIface[]>);
    if (tailscaleAddress === null) throw new Error("--tailscale: no address in 100.64.0.0/10 on this machine; is Tailscale up?");
  }

  const stop = (): void => {
    for (const w of watchers) w.close();
    for (const l of listeners) l.stop(true);
  };

  const listen = (hostname: string): void => {
    const server = Bun.serve({
      hostname,
      port,
      development: false,
      maxRequestBodySize: MAX_BODY,
      async fetch(request) {
        const response = await handle(ctx, request, hostname);
        log(request.method + " " + new URL(request.url).pathname + " " + response.status);
        return response;
      },
      error(e) {
        log("lara-server: " + e.message);
        return text(500, "server error");
      },
    });
    listeners.push(server);
    port = server.port ?? port;
  };

  try {
    listen("127.0.0.1");
    if (tailscaleAddress !== null) listen(tailscaleAddress);
  } catch (e) {
    stop();
    throw e;
  }

  if (options.dev) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const rebuild = (): void => {
      timer = null;
      bundle(true).then(
        (b) => {
          bundles = b;
          log("lara-server: rebuilt the page");
        },
        (e: unknown) => log("lara-server: " + (e as Error).message + "\nlara-server: serving the last good build"),
      );
    };
    for (const dir of siteLayout.watch) {
      watchers.push(watch(dir, { recursive: true }, () => (timer ??= setTimeout(rebuild, REBUILD_SETTLE_MS))));
    }
  }

  const urls = ["http://127.0.0.1:" + port + "/", ...(tailscaleAddress ? ["http://" + tailscaleAddress + ":" + port + "/"] : [])];
  return { port, urls, stop };
}

if (import.meta.main) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  if (args.help) {
    console.log(USAGE);
    process.exit(0);
  }
  let running: RunningServer;
  try {
    running = await startServer({
      port: args.port,
      tailscale: args.tailscale,
      allowHosts: args.allowHosts,
      dev: args.dev,
      dataDir: args.dataDir ?? join(import.meta.dir, "..", "data"),
      log: console.log,
    });
  } catch (e) {
    console.error("lara-server: " + (e as Error).message);
    process.exit(1);
  }
  for (const url of running.urls) console.log("lara-server: " + url);
  for (const h of args.allowHosts) console.log("lara-server: also as http://" + h + ":" + running.port + "/ (--allow-host)");
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      running.stop();
      process.exit(0);
    });
  }
}
