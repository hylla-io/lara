#!/usr/bin/env bun
/**
 * lara-server: serves the iPad page (bundled at start with Bun.build, and again on change with
 * --dev), keeps every change in one change log under data/, and is the Mac side of the applet
 * bridge: the signed /sync/ endpoints a paired host calls, and the page's offline copy under
 * /applet/.
 *
 * Binds 127.0.0.1, and with --tailscale also the first address in 100.64.0.0/10, one listener
 * each; never 0.0.0.0. Every request's Host must name the listener (DNS rebinding); every write
 * to /api/ must come from the page's own origin; every /sync/ request must be signed.
 *
 * The notebook endpoints (pages, the reader, readings, the math door) are in notebook.ts; the
 * reader is set up once at start from OPENROUTER_API_KEY and --read-model (reader.ts).
 */
import { type FSWatcher, watch } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { API_HIDE, API_SHOW, API_STROKES, siteLayout } from "lara-sida";
import { MANIFEST_PATH, toBase64url } from "lara-delat";
import { type Applet, appletFile, buildApplet, readTree } from "./applet.ts";
import { nodeBlobFiles, openBlobStore } from "./blobs.ts";
import { type ChangeLog, nodeLogFiles, openChangeLog } from "./changelog.ts";
import { deviceRegistryAt, parseCommand, runDeviceCommand } from "./cli.ts";
import { privateTextFile } from "./files.ts";
import { DEFAULT_MATH_URL, mathDoor } from "./math.ts";
import { createNotebook, isNotebookPath, type Notebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { makeReader, type Reader, spent, todayLedger } from "./reader.ts";
import { createReadingStore } from "./readings.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { jsonlLedger } from "uttag";
import {
  cacheControl,
  contentType,
  DEFAULT_ESTIMATE_USD_PER_CALL,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_USD_PER_DAY,
  hostAllowed,
  type NetIface,
  originAllowed,
  pickTailscaleAddress,
  secureContextNote,
  staticTarget,
  USAGE,
} from "./rules.ts";
import { createStrokeStore, importLegacy, StoreInputError, type StrokeStore } from "./store.ts";
import { handleSync, MAX_SYNC_BODY, SYNC_PREFIX, type SyncDeps } from "./sync.ts";

export {
  cacheControl,
  contentType,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_PAGES,
  DEFAULT_PORT,
  hostAllowed,
  isTailscaleIpv4,
  type NetIface,
  originAllowed,
  parseArgs,
  parseByteCount,
  pickTailscaleAddress,
  secureContextNote,
  type ServerArgs,
  staticTarget,
  type StaticTarget,
  USAGE,
} from "./rules.ts";
export { createStrokeStore, foldEntries, importLegacy, MAC_PAGE_DEVICE, type PageStrokes, StoreInputError, type StrokeStore } from "./store.ts";
export { type AppendResult, CapError, type ChangeLog, type LogFiles, nodeLogFiles, openChangeLog, type SeqGap } from "./changelog.ts";
export { type BlobFiles, BlobInputError, type BlobStore, nodeBlobFiles, openBlobStore } from "./blobs.ts";
export { createDeviceRegistry, type Device, type DeviceFiles, type DeviceRegistry, nodeDeviceFiles } from "./devices.ts";
export { createNonceMemory, DEFAULT_NONCES_PER_DEVICE, type FloorFiles, type NonceMemory, type NonceVerdict, openReplayFloor, type ReplayFloor } from "./replay.ts";
export { checkEntry, handleSync, pathWithQuery, type SyncDeps, UNAUTHORISED_BODY } from "./sync.ts";
export { privateTextFile, type TextFile } from "./files.ts";
export { checkTitle, createPageStore, DEFAULT_TITLE, FIRST_PAGE, foldPages, PageInputError, type PageStore, type PageSummary } from "./pages.ts";
export { type CorrectionReason, createReadingStore, foldReadings, type PageBox, parseBlocks, ReadingInputError, type ReadingRecord, type ReadingStore } from "./readings.ts";
export { KEY_VARIABLE, localDay, makeReader, OPENROUTER_BASE_URL, type Reader, type ReaderSetup, spent, todayLedger } from "./reader.ts";
export { DEFAULT_MATH_URL, isMathOp, MATH_OPS, type MathAnswer, type MathDoor, mathDoor, type MathOp, type MathSetup, SECRET_VARIABLE } from "./math.ts";
export { API_CONFIG, API_MATH, API_PAGES, API_READ, API_READINGS, createNotebook, isNotebookPath, loadStyle, type Notebook, type NotebookDeps } from "./notebook.ts";
export { type Applet, appletFile, buildApplet } from "./applet.ts";
export { type Command, parseCommand, runDeviceCommand } from "./cli.ts";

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
  /** Paths from "tailscale cert"; the Tailscale listener then serves https. */
  readonly tls?: { readonly cert: string; readonly key: string };
  readonly maxPages?: number;
  readonly maxBytes?: number;
  /** Epoch milliseconds; defaults to Date.now. */
  readonly now?: () => number;
  readonly randomBytes?: (n: number) => Uint8Array;
  /** The reader's model id (--read-model); without it the reader is not ready. */
  readonly readModel?: string | null;
  readonly providers?: readonly string[];
  readonly maxUsdPerDay?: number;
  readonly estimateUsdPerCall?: number;
  /** Reads an environment variable when called; defaults to process.env. */
  readonly env?: (name: string) => string | undefined;
  /** The network edge for the model and the math service; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
  /** Replaces the reader made from the environment; given in tests. */
  readonly reader?: Reader;
}

export interface RunningServer {
  readonly port: number;
  readonly urls: readonly string[];
  stop(): void;
}

interface Context {
  readonly options: StartOptions;
  readonly store: StrokeStore;
  readonly notebook: Notebook;
  readonly sync: SyncDeps;
  readonly staticRoot: string;
  readonly bundles: () => Bundles;
  readonly applet: () => Applet;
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

function serveApplet(ctx: Context, path: string, head: boolean): Response {
  const applet = ctx.applet();
  if (path === MANIFEST_PATH) return reply(200, head ? "" : JSON.stringify(applet.manifest), "application/json");
  const f = appletFile(applet, path);
  if (f === null) return text(404, "not found");
  return reply(200, head ? "" : new Uint8Array(f.bytes), f.type, cacheControl({ contentType: f.type, dev: ctx.options.dev }));
}

async function serveApi(ctx: Context, request: Request, path: string, host: string, secure: boolean): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const page = query.get("page") ?? "";
  try {
    if (request.method === "GET") {
      if (path === API_STROKES) {
        const { strokes, skipped } = await ctx.store.list(page);
        if (skipped > 0) ctx.options.log("lara-server: page " + page + ": " + skipped + " unreadable entries skipped");
        return json(200, { page, strokes });
      }
      return (await ctx.notebook.get(path, query)) ?? text(404, "not found");
    }
    if (request.method !== "POST") return text(405, "GET or POST only");
    if (!originAllowed({ origin: request.headers.get("origin"), host, secure })) return text(403, "this Origin may not write");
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
    return (await ctx.notebook.post(path, body)) ?? text(404, "not found");
  } catch (e) {
    if (e instanceof StoreInputError) return text(400, e.message);
    if ((e as Error).name === "CapError") return text(507, (e as Error).message);
    throw e;
  }
}

async function handle(ctx: Context, request: Request, boundAddress: string, secure: boolean): Promise<Response> {
  const host = request.headers.get("host");
  if (!hostAllowed({ host, port: ctx.port(), boundAddress, allowHosts: ctx.options.allowHosts }) || host === null) {
    return text(403, "this Host is not allowed");
  }
  const path = new URL(request.url).pathname;
  if (path.startsWith(SYNC_PREFIX)) return handleSync(ctx.sync, request);
  if (path === API_STROKES || path.startsWith(API_STROKES + "/") || isNotebookPath(path)) return serveApi(ctx, request, path, host, secure);
  if (request.method !== "GET" && request.method !== "HEAD") return text(405, "GET and HEAD only");
  if (path.startsWith("/applet/")) return serveApplet(ctx, path, request.method === "HEAD");
  return serveStatic(ctx, path, request.method === "HEAD");
}

function defaultRandomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** Opens the change log and blobs with the byte cap shared between them. */
async function openStores(options: StartOptions, now: () => number): Promise<{ log: ChangeLog; sync: Pick<SyncDeps, "log" | "blobs">; store: StrokeStore }> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  let logBytes = (): number => 0;
  const blobs = await openBlobStore({ files: nodeBlobFiles(join(options.dataDir, "blobs")), caps: { maxBytes, otherBytes: () => logBytes() } });
  const log = await openChangeLog({ dir: options.dataDir, caps: { maxBytes, maxPages: options.maxPages ?? DEFAULT_MAX_PAGES, otherBytes: blobs.bytes } });
  logBytes = log.bytes;
  if (log.skipped > 0) options.log("lara-server: the change log has " + log.skipped + " unreadable lines; they are skipped and kept in the file");
  const imported = await importLegacy({ dir: options.dataDir, files: nodeLogFiles, log, now });
  if (imported.added > 0) options.log("lara-server: read " + imported.added + " changes from the earlier per-page files into the change log");
  const gaps = log.gaps();
  for (const g of gaps) options.log("lara-server: device " + g.device + " is missing seq " + g.missing.map(([a, b]) => (a === b ? a : a + "-" + b)).join(", "));
  const store = createStrokeStore({ log, now, newId: () => crypto.randomUUID() });
  return { log, sync: { log, blobs }, store };
}

/** Builds the page, opens the stores, then listens on 127.0.0.1 and, with tailscale, on the Tailscale address. */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  const log = options.log;
  const now = options.now ?? Date.now;
  const randomBytes = options.randomBytes ?? defaultRandomBytes;
  let bundles = await bundle(options.dev);
  const staticRoot = await realpath(siteLayout.staticRoot);
  const statics = await readTree(staticRoot);
  let applet = await buildApplet({ statics, bundles });
  const stores = await openStores(options, now);
  const env = options.env ?? ((name: string) => process.env[name]);
  const netFetch = options.fetch ?? fetch;
  const pages = createPageStore({ log: stores.log, now, newId: () => crypto.randomUUID() });
  await pages.ensureFirst();
  const ledger = todayLedger({ ledger: jsonlLedger({ path: join(options.dataDir, "ledger.jsonl") }), now });
  const maxUsdPerDay = options.maxUsdPerDay ?? DEFAULT_MAX_USD_PER_DAY;
  const reader =
    options.reader ??
    makeReader({
      env,
      readModel: options.readModel ?? null,
      providers: options.providers ?? [],
      maxUsdPerDay,
      estimateUsdPerCall: options.estimateUsdPerCall ?? DEFAULT_ESTIMATE_USD_PER_CALL,
      ledger,
      now,
      onLedgerError: () => log("lara-server: the ledger could not be written"),
      fetch: netFetch,
    });
  log("lara-server: reader " + (reader.ready ? "ready, model " + reader.modelName : "not ready: " + reader.why));
  const notebook = createNotebook({
    pages,
    readings: createReadingStore({ log: stores.log, now, newId: () => crypto.randomUUID() }),
    reader,
    math: mathDoor({ url: env("FUNDERA_URL") || DEFAULT_MATH_URL, env, fetch: (u, init) => netFetch(u, init), timeout: (ms) => AbortSignal.timeout(ms) }),
    style: privateTextFile(join(options.dataDir, "style.json")),
    maxUsdPerDay,
    spentToday: async () => spent(await ledger.entries()),
    log,
  });
  const floor = await openReplayFloor({ files: privateTextFile(join(options.dataDir, "replay.json")) });
  const listeners: ReturnType<typeof Bun.serve>[] = [];
  const watchers: FSWatcher[] = [];
  let port = options.port;
  const ctx: Context = {
    options,
    store: stores.store,
    notebook,
    sync: {
      ...stores.sync,
      devices: deviceRegistryAt(options.dataDir),
      nonces: createNonceMemory(),
      floor,
      now,
      newNonce: () => toBase64url(randomBytes(16)),
      onGaps: (gaps) => {
        for (const g of gaps) log("lara-server: device " + g.device + " is missing seq " + g.missing.map(([a, b]) => (a === b ? a : a + "-" + b)).join(", ") + "; kept going");
      },
    },
    staticRoot,
    bundles: () => bundles,
    applet: () => applet,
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

  const listen = (hostname: string, secure: boolean): void => {
    const server = Bun.serve({
      hostname,
      port,
      development: false,
      maxRequestBodySize: MAX_SYNC_BODY + 1024,
      ...(secure && options.tls ? { tls: { cert: Bun.file(options.tls.cert), key: Bun.file(options.tls.key) } } : {}),
      async fetch(request) {
        const response = await handle(ctx, request, hostname, secure);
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
    listen("127.0.0.1", false);
    if (tailscaleAddress !== null) listen(tailscaleAddress, options.tls !== undefined);
  } catch (e) {
    stop();
    throw e;
  }

  if (options.dev) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const rebuild = (): void => {
      timer = null;
      bundle(true)
        .then(async (b) => {
          const a = await buildApplet({ statics: await readTree(staticRoot), bundles: b });
          bundles = b;
          applet = a;
          log("lara-server: rebuilt the page");
        })
        .catch((e: unknown) => log("lara-server: " + (e as Error).message + "\nlara-server: serving the last good build"));
    };
    for (const dir of siteLayout.watch) {
      watchers.push(watch(dir, { recursive: true }, () => (timer ??= setTimeout(rebuild, REBUILD_SETTLE_MS))));
    }
  }

  const tsScheme = options.tls ? "https://" : "http://";
  const urls = ["http://127.0.0.1:" + port + "/", ...(tailscaleAddress ? [tsScheme + tailscaleAddress + ":" + port + "/"] : [])];
  return { port, urls, stop };
}

if (import.meta.main) {
  let command;
  try {
    command = parseCommand(process.argv.slice(2));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  const defaultData = join(import.meta.dir, "..", "data");
  if (command.kind !== "serve") {
    try {
      const code = await runDeviceCommand(command, {
        devices: deviceRegistryAt(command.dataDir ?? defaultData),
        out: (line) => console.log(line),
        randomBytes: defaultRandomBytes,
        now: Date.now,
      });
      process.exit(code);
    } catch (e) {
      console.error("lara-server: " + (e as Error).message);
      process.exit(1);
    }
  }
  const args = command.args;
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
      dataDir: args.dataDir ?? defaultData,
      log: console.log,
      maxPages: args.maxPages,
      maxBytes: args.maxBytes,
      readModel: args.readModel,
      providers: args.providers,
      maxUsdPerDay: args.maxUsdPerDay,
      estimateUsdPerCall: args.estimateUsdPerCall,
      ...(args.tlsCert !== null && args.tlsKey !== null ? { tls: { cert: args.tlsCert, key: args.tlsKey } } : {}),
    });
  } catch (e) {
    console.error("lara-server: " + (e as Error).message);
    process.exit(1);
  }
  for (const url of running.urls) console.log("lara-server: " + url);
  const scheme = args.tlsCert !== null ? "https://" : "http://";
  for (const h of args.allowHosts) console.log("lara-server: also as " + scheme + h + ":" + running.port + "/ (--allow-host)");
  const note = secureContextNote(args);
  if (note !== null) console.log(note);
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      running.stop();
      process.exit(0);
    });
  }
}
