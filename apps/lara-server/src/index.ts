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
 * The /api/ requests are in api.ts (the notebook endpoints in notebook.ts, the study endpoints
 * in study-api.ts over study.ts, the hand endpoints in hand-api.ts, the canvas in canvas-api.ts
 * with its conversions in convert.ts, search by meaning in meaning.ts, the export in export.ts);
 * CONTRACT.md lists them all. "up" starts the math service as a child first (launcher.ts). The reader is set up once at start from
 * --reader, OPENROUTER_API_KEY and --read-model (reader.ts); FUNDERA_URL is checked first (math-url.ts).
 */
import { type FSWatcher, watch } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { siteLayout } from "lara-sida";
import { INK_ORIGINAL, type InkCap, type InkOriginal, isInkCap, MANIFEST_PATH, toBase64url } from "lara-delat";
import { type Applet, appletFile, buildApplet, readTree, servedManifest } from "./applet.ts";
import { rangeResponse } from "./range.ts";
import { nodeBlobFiles, openBlobStore } from "./blobs.ts";
import { BACKUP_KEEP_MS, BACKUP_PREFIX, REMOVED_PREFIX, type ChangeLog, nodeLogFiles, openChangeLog } from "./changelog.ts";
import { deviceRegistryAt, parseCommand, runDeviceCommand, takeExitWithParent, watchParent } from "./cli.ts";
import { privateTextFile } from "./files.ts";
import { DEFAULT_MATH_URL, mathDoor } from "./math.ts";
import { checkMathUrl } from "./math-url.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { makeReader, type Reader, type ReaderKind, spent, todayLedger } from "./reader.ts";
import type { CostMeter } from "./spend.ts";
import { todayCost } from "./spend.ts";
import { AGENT_MAX_CALLS_PER_DAY, createAgentRoute } from "./agent-route.ts";
import { createReadingStore } from "./readings.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { jsonlLedger } from "uttag";
import {
  cacheControl,
  CONTENT_SECURITY_POLICY,
  contentType,
  DEFAULT_ESTIMATE_USD_PER_CALL,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_USD_PER_DAY,
  type Door,
  doorOf,
  HSTS_VALUE,
  type NetIface,
  originAllowed,
  pickTailscaleAddress,
  secureContextNote,
  type ServerArgs,
  staticTarget,
  USAGE,
} from "./rules.ts";
import { createStrokeStore, importLegacy, type StrokeStore } from "./store.ts";
import { type ApiDeps, handleApi, isApiPath } from "./api.ts";
import { createExporter } from "./export.ts";
import { createStudy } from "./study.ts";
import { createStudyApi } from "./study-api.ts";
import { createHandApi } from "./hand-api.ts";
import { checkedHand, createHandStore } from "./hand.ts";
import { createHandTweakApi } from "./hand-tweak.ts";
import { foldCapsFromInk, type Hand } from "handstil";
import { strokeFromJson } from "linje";
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
import { createCanvasStore } from "./canvas.ts";
import { derivedCleaner } from "./purge-derived.ts";
import { erasedInkSize, folderBytes, logBackup, startDailySweep, type StorageReport, storageReport } from "./storage.ts";
import { createCanvasApi } from "./canvas-api.ts";
import { checkTypedClaim, createConverter, DEFAULT_CONVERT_TIMEOUT_MS } from "./convert.ts";
import { type ConceptDoc, type EmbedSettings, indexFolder, makeEmbedder, meaningSearcher, meaningSwitch, type Meter, nodeIndexFiles, type Searcher, wordSearcher } from "./meaning.ts";
import type { Embedder } from "uttag";
import { nodeLauncherEdges, runUp, startMath } from "./launcher.ts";
import { type Scheduler, simpleScheduler } from "karta";
import { createCourse, createCourseApi, courseReader, nodeCourseFiles } from "./course.ts";
import { nodeFigureShelf } from "./course-figures.ts";
import { localStatementsGraph } from "./set-text.ts";
import { createTutorRoute, larareTutorMaker, TUTOR_MAX_CALLS_PER_DAY, tutorSessionFile, tutorWhoWords, type UnitPlace } from "./tutor-route.ts";
import { createExplainersRoute, explainerSearchDocs, forgetNoteText, explainerVoiceStore, nodeExplainerFiles } from "./explainers.ts";
import { createProjectsRoute, knownItems, tutorTalks } from "./projects.ts";
import { createLibraryRoute } from "./library.ts";
import { tutorChoice, tutorModel } from "lara-larare";
import { type CallStep, ENV_KEYS, type Ledger, type Model, withLimits } from "uttag";
import { DIRECT_KEYS, DIRECT_PROVIDERS, directModel, directWho, isDirectRoute } from "./direct-models.ts";
import { modelWords, TUTOR_BROKEN, TUTOR_OFF } from "lara-delat";
import { acceptedFormat, HEADER_FORMAT, LARA_FORMAT, OLDER_WORDS } from "lara-delat";
import { createRecovery, talkEntries } from "./recover.ts";
import { type DeviceFormats, openDeviceFormats } from "./device-formats.ts";
import { handleSync, hasSignature, MAX_SYNC_BODY, SYNC_PREFIX, type SyncDeps, verifyApiRequest } from "./sync.ts";
import { createNarrationRoute, isNarrationPath } from "./narration-route.ts";
import { createPairRoute, isPairPath, type PairCall, replayLastSeen } from "./pair-route.ts";
import { bunFetch, bunRunner, createVoiceEngine, type VoiceEngine } from "lara-rost";
import { createSpeechRoute, type FixChoice, isSpeechPath, speechSettingsOf } from "./speech-route.ts";
import { KIND_SETTINGS_SET, type SpeechPart } from "lara-delat";
import { createModelsStore, MODELS_FILE } from "./models-store.ts";
import { type ChatChoice, type Effective, effectiveModels, liveModel, liveReader, recent, thinking, tutorVars } from "./live-models.ts";
import { readCheck } from "./reader-check-route.ts";
import { createModelsApi } from "./models-api.ts";
import { chosenVoice, ledgerSpend, reachOf, startModelsOf, withMeaningChoice } from "./models-setup.ts";

export {
  cacheControl,
  contentType,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_PAGES,
  DEFAULT_PORT,
  type Door,
  doorOf,
  hostAllowed,
  HSTS_VALUE,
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
export { createStrokeStore, foldEntries, importLegacy, MAC_PAGE_DEVICE, MAX_OPS, type OpResult, type PageStrokes, StoreInputError, type StrokeChanges, type StrokeStore } from "./store.ts";
export { type AppendResult, CapError, type ChangeLog, type LogFiles, nodeLogFiles, openChangeLog, type SeqGap } from "./changelog.ts";
export { type BlobFiles, BlobInputError, type BlobStore, nodeBlobFiles, openBlobStore } from "./blobs.ts";
export { createDeviceRegistry, type Device, type DeviceFiles, type DeviceRegistry, nodeDeviceFiles } from "./devices.ts";
export { createNonceMemory, DEFAULT_NONCES_PER_DEVICE, type FloorFiles, type NonceMemory, type NonceVerdict, openReplayFloor, type ReplayFloor } from "./replay.ts";
export { checkEntry, handleSync, hasSignature, pathWithQuery, type SyncDeps, UNAUTHORISED_BODY, verifyApiRequest } from "./sync.ts";
export { privateTextFile, type TextFile } from "./files.ts";
export { checkTitle, createPageStore, DEFAULT_TITLE, FIRST_PAGE, foldPages, PageInputError, type PageStore, type PageSummary } from "./pages.ts";
export { type CorrectionReason, createReadingStore, foldReadings, type PageBox, parseBlocks, ReadingInputError, type ReadingRecord, type ReadingStore } from "./readings.ts";
export {
  DEFAULT_CLAUDE_CODE_MODEL,
  isReaderKind,
  KEY_VARIABLE,
  localDay,
  makeReader,
  OPENROUTER_BASE_URL,
  type Reader,
  READER_KINDS,
  type ReaderKind,
  type ReaderSetup,
  spent,
  todayLedger,
} from "./reader.ts";
export { DEFAULT_MATH_URL, HEALTH_TTL_MS, isMathOp, MATH_OPS, type MathAnswer, type MathDoor, mathDoor, type MathOp, type MathSetup, type MathStatus, SECRET_VARIABLE } from "./math.ts";
export { checkMathUrl } from "./math-url.ts";
export { API_CONFIG, API_MATH, API_PAGES, API_READ, API_READINGS, createNotebook, isNotebookPath, loadStyle, type Notebook, type NotebookDeps } from "./notebook.ts";
export { type Applet, APPLET_ICON_PATH, appletFile, buildApplet, servedManifest } from "./applet.ts";
export { type Command, parseCommand, runDeviceCommand } from "./cli.ts";
export { API_OPS, type ApiDeps, handleApi, isApiPath, MAX_BODY, MAX_OPS_BODY } from "./api.ts";
export { API_EXPORT, createExporter, EXPORT_VERSION, type ExportDeps, type Exporter, type PageExport } from "./export.ts";
export {
  type ConceptLine,
  createStudy,
  type Due,
  GRADES,
  type GradeName,
  isGradeName,
  MASTERY_VERSION,
  MAX_MASTERY_BYTES,
  type Outcome,
  parseMastery,
  type Reveal,
  type Study,
  type StudyDeps,
  type StudyFault,
  StudyFullError,
  StudyStoreError,
} from "./study.ts";
export {
  API_CONCEPT,
  API_GRAPH,
  API_MASTERY,
  API_NEXT,
  API_PLAN,
  API_PROBLEM,
  type CheckVerdict,
  checkAnswer,
  createStudyApi,
  isStudyPath,
  type PublicProblem,
  publicExplanation,
  publicProblem,
  type StudyApi,
} from "./study-api.ts";
export { API_HAND, API_HAND_ADVISE, API_HAND_TRACE, createHandApi, type HandApi, type HandApiDeps, isHandPath, MAX_HAND_BODY, TRACE_TYPES_TEXT } from "./hand-api.ts";
export {
  checkedHand,
  checkedProgressText,
  createHandStore,
  HAND_SAVE_VERSION,
  HandInputError,
  type HandStore,
  type HandStoreDeps,
  HandStoreError,
  HandTooLargeError,
  KIND_HAND_SAVE,
  MAX_HAND_BYTES,
  MAX_PROGRESS_BYTES,
  type StoredHand,
} from "./hand.ts";
export { checkTrace, type LeftOut, TRACE_IMAGE_TYPES, TRACE_LIMITS, TRACE_SCHEMA, type TracedChar, traceHand, type TraceResult, toSamples } from "./hand-trace.ts";
export { fromBase64, imageSize, type ImageSize, type ImageType } from "./image-size.ts";
export { type Advice, ADVISE_SCHEMA, adviseHand, checkAdvice, describeForAgent, type ProposedAdjustment, settingsForAgent } from "./hand-advise.ts";
export { checkSteps, type StepsAnswer, stepVerdicts } from "./notebook.ts";
export { createSectionStore, DEFAULT_SHOW, foldSections, type FoldedSections, IMPLICIT_ORDER, IMPLICIT_SECTION, type Section, SectionExistsError, SectionInputError, type SectionStore } from "./sections.ts";
export { blocksText, foldWord, MAX_HITS, MAX_QUERY, MAX_QUERY_WORDS, pageDocs, queryWords, regionDocs, regionText, type Search, type SearchDoc, type SearchHit, textSearch, wordsOf } from "./search.ts";
export { API_SEARCH, API_SECTIONS, createSectionsApi, isSectionsPath, sectionMethods, type SectionsApi, type SectionsApiDeps } from "./sections-api.ts";
export { type Canvas, CanvasInputError, CanvasRemovedError, type CanvasStore, createCanvasStore, foldCanvas, type FoldedCanvas, foldSettings, type Portal, type Region, type StateChange } from "./canvas.ts";
export {
  API_BLOB,
  API_CANVAS,
  API_CANVAS_PORTAL,
  API_CANVAS_REGION,
  API_CANVAS_VIEW,
  API_SETTINGS,
  type CanvasApi,
  type CanvasApiDeps,
  canvasMethods,
  createCanvasApi,
  isCanvasPath,
  MAX_CONVERT_BODY,
} from "./canvas-api.ts";
export {
  checkReply,
  CONVERT_SYSTEM,
  CONVERT_TAG,
  type Converter,
  type ConverterDeps,
  convertPicture,
  convertSchema,
  convertTask,
  createConverter,
  LEAN_BY,
  type LeanStep,
  leanStep,
  type Outcome as ConvertOutcome,
  RESTART_MESSAGE,
  type Want,
} from "./convert.ts";
export { checkPngBase64, checkPngBytes, crc32, MAX_PNG_BASE64, MAX_PNG_BYTES, MAX_PNG_PIXELS, MAX_PNG_SIDE, type PngCheck } from "./png.ts";
export {
  type AnswerHit,
  type ConceptDoc,
  type ConceptHit,
  conceptSearchText,
  type EmbedderSetup,
  type EmbedSettings,
  type Fallback,
  type IndexFiles,
  INDEX_DEBOUNCE_MS,
  indexFolder,
  type IndexStatus,
  isSearchMode,
  makeEmbedder,
  meaningSearcher,
  type MeaningDeps,
  meaningSwitch,
  type MeaningSwitch,
  type Meter,
  nodeIndexFiles,
  type PriceState,
  type Schedule,
  type SearchAnswer,
  type Searcher,
  SEARCH_MODES,
  type SearchMode,
  withRetries,
  wordSearcher,
} from "./meaning.ts";
export { LEAN_ROUTES, LEAN_TIMEOUT_MS, type LeanRoute } from "./math.ts";
export { DEFAULT_EMBED_MAX_USD_PER_DAY, EMBED_PROVIDERS, type EmbedProvider, type EmbedSpec, parseEmbedSpec } from "./rules.ts";
export {
  type Child,
  isReservedPort,
  RESERVED_PORT_RANGE,
  RESERVED_PORTS,
  CHILD_ENV_NAMES,
  CHILD_ENV_PREFIXES,
  childEnv,
  type LauncherEdges,
  LEAN_PROJECT_VARIABLE,
  type MathChild,
  nodeLauncherEdges,
  runUp,
  serverEnv,
  type Spawn,
  startMath,
  STOP_SIGNALS,
  type StopSignal,
} from "./launcher.ts";

const REBUILD_SETTLE_MS = 150;

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
};

/** Sets the security headers on an API answer; a stricter policy an answer brings (a stored picture's) is kept. */
export function withSecurityHeaders(response: Response): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (name === "Content-Security-Policy" && response.headers.has(name)) continue;
    response.headers.set(name, value);
  }
  return response;
}

/** A file's bytes as a GET or HEAD answer, one byte range honoured: iOS plays no audio from a server that ignores Range. */
export function staticFileResponse(request: Request, bytes: Uint8Array<ArrayBuffer>, type: string, cache: string): Response {
  return rangeResponse(request, bytes, { "Content-Type": type, "Cache-Control": cache, ...SECURITY_HEADERS });
}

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
  /** Which reader (--reader); OpenRouter by default. */
  readonly readerKind?: ReaderKind;
  /** The reader's model id (--read-model); without it an OpenRouter reader is not ready. */
  readonly readModel?: string | null;
  /** Models tried in order when the provider finally refuses readModel (--read-fallback-model). */
  readonly readFallbackModels?: readonly string[];
  readonly providers?: readonly string[];
  readonly maxUsdPerDay?: number;
  readonly estimateUsdPerCall?: number;
  /** Reads an environment variable when called; defaults to process.env. */
  readonly env?: (name: string) => string | undefined;
  /** The network edge for the model and the math service; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
  /** FUNDERA_URL may name a remote https service (--allow-remote-math). */
  readonly allowRemoteMath?: boolean;
  /** Offers the Mac's own "say" voices too (--mac-voices); off by default. */
  readonly macVoices?: boolean;
  /** Replaces the reader made from the environment; given in tests. */
  readonly reader?: Reader;
  /** GET /api/export answers 403 when false (--no-export). Defaults to true. */
  readonly exportEnabled?: boolean;
  /** The review scheduler; defaults to karta's simpleScheduler. */
  readonly scheduler?: Scheduler;
  /** An HTTPS proxy ("tailscale serve") is in front of the loopback listener (--behind-https); see doorOf. */
  readonly behindHttps?: boolean;
  /** Search by meaning (the --embed flags); none by default, and then search is by words only. */
  readonly embedSettings?: EmbedSettings | null;
  /**
   * Replaces the network client made from embedSettings and the environment; given in tests. The
   * daily cap, the price and the retries still wrap it, and embedSettings still names the model.
   */
  readonly embedTransport?: Embedder;
  /** Waits between tries of a failed embed call; given in tests. */
  readonly embedSleep?: (ms: number) => Promise<void>;
  /** How long one canvas conversion may take (--convert-timeout); DEFAULT_CONVERT_TIMEOUT_MS when left out. */
  readonly convertTimeoutMs?: number;
  /**
   * The tutor's model; given in tests. Left out, the tutor is on only when LARA_TUTOR is set
   * (lara-larare's tutorModel, capped at TUTOR_MAX_CALLS_PER_DAY calls a day). null: off.
   */
  readonly tutorModel?: Model | null;
  /** What the tutor's calls cost, read from a ledger; given in tests with tutorModel. Left out, it is the tutor ledger's when LARA_TUTOR is set. */
  readonly tutorCost?: CostMeter;
  /**
   * The agent's model on a page; given in tests. Left out, the agent is on only when LARA_AGENT (else LARA_TUTOR) is
   * set: the tutor's harness, with its own ledger (data/ledger-agent.jsonl) and AGENT_MAX_CALLS_PER_DAY. null: off.
   */
  readonly agentModel?: Model | null;
  /**
   * The voice engine behind narration (CONTRACT.md, "Narration"); given in tests with fake speakers. Left out, it is
   * lara-rost's engine over <data>/rost, made at the first narration request, reading its key at each call.
   */
  readonly voiceEngine?: VoiceEngine;
  /** The applet manifest names its icon (--applet-icon); off by default, so the manifest keeps its five keys. */
  readonly appletIcon?: boolean;
  /** Speech to text's cap a day (--speech-daily-seconds, --speech-daily-usd); left out: no cap. */
  readonly speechCap?: { readonly seconds?: number; readonly usd?: number };
  /** Claude Code can fix speech on this Mac; left out: whether the claude program is on PATH. */
  readonly speechHarness?: boolean;
  /** The model that fixes a transcript; given in tests. Left out: OpenRouter, or Claude Code for the harness. */
  readonly speechFixModel?: (choice: FixChoice) => Model;
}

export interface RunningServer {
  readonly port: number;
  readonly urls: readonly string[];
  stop(): void;
}

interface Context {
  readonly options: StartOptions;
  readonly api: ApiDeps;
  readonly sync: SyncDeps;
  readonly formats: DeviceFormats;
  readonly staticRoot: string;
  readonly bundles: () => Bundles;
  readonly applet: () => Applet;
  readonly port: () => number;
  readonly narration: (request: Request) => Promise<Response>;
  /** Pairing from the Settings page (pair-route.ts). */
  readonly pairing: (request: Request, call: PairCall) => Promise<Response>;
  /** Speech to text (speech-route.ts). */
  readonly speech: (request: Request) => Promise<Response>;
}

async function serveStatic(ctx: Context, request: Request, path: string, head: boolean): Promise<Response> {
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
  return staticFileResponse(request, new Uint8Array(await readFile(full)), type, cacheControl({ contentType: type, dev: ctx.options.dev }));
}

function serveApplet(ctx: Context, path: string, head: boolean): Response {
  const applet = ctx.applet();
  if (path === MANIFEST_PATH) return reply(200, head ? "" : JSON.stringify(servedManifest(applet, { icon: ctx.options.appletIcon ?? false })), "application/json");
  const f = appletFile(applet, path);
  if (f === null) return text(404, "not found");
  return reply(200, head ? "" : new Uint8Array(f.bytes), f.type, cacheControl({ contentType: f.type, dev: ctx.options.dev }));
}

async function handle(ctx: Context, request: Request, boundAddress: string, secure: boolean): Promise<Response> {
  const door = doorOf({
    host: request.headers.get("host"),
    port: ctx.port(),
    boundAddress,
    allowHosts: ctx.options.allowHosts,
    secure,
    behindHttps: ctx.options.behindHttps ?? false,
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  if (door === null) return text(403, "this Host is not allowed");
  const response = await route(ctx, request, door);
  // A name the HTTPS proxy serves stays https in the browser from now on.
  if (door.hsts) response.headers.set("Strict-Transport-Security", HSTS_VALUE);
  return response;
}

async function route(ctx: Context, incoming: Request, door: Door): Promise<Response> {
  const host = door.host;
  const secure = door.scheme === "https";
  const path = new URL(incoming.url).pathname;
  if (path.startsWith(SYNC_PREFIX)) return handleSync(ctx.sync, incoming);
  let request = incoming;
  // The form of the notes this client's Lära knows (lara-delat format.ts); null: one from before the numbers.
  const speaks = acceptedFormat(incoming.headers.get("accept"));
  const form = ctx.sync.log.format();
  // Through a paired host (Zephium) an /api/ call is signed by its device: it must verify. Unsigned
  // calls (Safari on the tailnet) are answered as before.
  if (path.startsWith("/api/") && hasSignature(incoming)) {
    const v = await verifyApiRequest(ctx.sync, incoming);
    if (!v.ok) return withSecurityHeaders(json(v.status, { error: v.status === 401 ? "unsigned" : v.status === 413 ? "too-large" : "busy", message: v.message }));
    request = v.request;
    await ctx.formats.note(v.device, speaks);
  }
  // Notes in a newer form than this server or this client knows are read and never written.
  if (path.startsWith("/api/") && request.method !== "GET" && request.method !== "HEAD" && (form > LARA_FORMAT || (speaks !== null && speaks < form))) {
    return withSecurityHeaders(json(409, { error: "older", message: OLDER_WORDS }));
  }
  if (isPairPath(path)) {
    try {
      return withSecurityHeaders(await ctx.pairing(request, { door, signed: hasSignature(incoming) }));
    } catch (e) {
      ctx.options.log("lara-server: " + (e as Error).name + " on " + path);
      return withSecurityHeaders(json(500, { error: "server", message: "server error" }));
    }
  }
  if (isNarrationPath(path)) {
    if (request.method !== "GET" && request.method !== "HEAD" && !originAllowed({ origin: request.headers.get("origin"), host, secure })) {
      return withSecurityHeaders(json(403, { error: "origin", message: "this Origin may not write" }));
    }
    let response: Response;
    try {
      response = await ctx.narration(request);
    } catch (e) {
      ctx.options.log("lara-server: " + (e as Error).name + " on " + path + ": " + (e as Error).message);
      response = json(500, { error: "server", message: "server error" });
    }
    return withSecurityHeaders(response);
  }
  if (isSpeechPath(path)) {
    if (request.method !== "GET" && request.method !== "HEAD" && !originAllowed({ origin: request.headers.get("origin"), host, secure })) {
      return withSecurityHeaders(json(403, { error: "origin", message: "this Origin may not write" }));
    }
    let response: Response;
    try {
      response = await ctx.speech(request);
    } catch (e) {
      ctx.options.log("lara-server: " + (e as Error).name + " on " + path);
      response = json(500, { error: "server", message: "server error" });
    }
    return withSecurityHeaders(response);
  }
  if (isApiPath(path)) {
    let response: Response;
    try {
      // A device that keeps its own model choices has its calls made with them (models-api.ts, "around").
      const answer = (): Promise<Response> => handleApi(ctx.api, request, { path, host, secure, oldClient: speaks === null });
      response = await (ctx.api.models?.around(request, answer) ?? answer());
    } catch (e) {
      ctx.options.log("lara-server: " + (e as Error).name + " on " + path);
      response = json(500, { error: "server", message: "server error" });
    }
    withSecurityHeaders(response);
    response.headers.set(HEADER_FORMAT, String(form));
    return response;
  }
  if (request.method !== "GET" && request.method !== "HEAD") return text(405, "GET and HEAD only");
  if (path.startsWith("/applet/")) return serveApplet(ctx, path, request.method === "HEAD");
  return serveStatic(ctx, request, path, request.method === "HEAD");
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
  // Notes in a newer form than this server knows (a Lära rolled back): read, never written.
  if (log.format() > LARA_FORMAT) options.log("lara-server: " + OLDER_WORDS + " Nothing is written until then.");
  const imported = log.format() > LARA_FORMAT ? { added: 0 } : await importLegacy({ dir: options.dataDir, files: nodeLogFiles, log, now });
  if (imported.added > 0) options.log("lara-server: read " + imported.added + " changes from the earlier per-page files into the change log");
  const gaps = log.gaps();
  for (const g of gaps) options.log("lara-server: device " + g.device + " is missing seq " + g.missing.map(([a, b]) => (a === b ? a : a + "-" + b)).join(", "));
  // Every write of this server's own on a removed page is refused (page-guard.ts); sync is not.
  const guarded = guardRemovedPages(log);
  const store = createStrokeStore({ log: guarded, now, newId: () => crypto.randomUUID() });
  return { log: guarded, sync: { log, blobs }, store };
}

/** Builds the page, opens the stores, then listens on 127.0.0.1 and, with tailscale, on the Tailscale address. */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  const log = options.log;
  const now = options.now ?? Date.now;
  const randomBytes = options.randomBytes ?? defaultRandomBytes;
  const env = options.env ?? ((name: string) => process.env[name]);
  // Checked before anything is built or opened, so a refused address changes nothing.
  const mathUrl = checkMathUrl(env("FUNDERA_URL") || DEFAULT_MATH_URL, options.allowRemoteMath ?? false);
  let bundles = await bundle(options.dev);
  const staticRoot = await realpath(siteLayout.staticRoot);
  const statics = await readTree(staticRoot);
  let applet = await buildApplet({ statics, bundles });
  const stores = await openStores(options, now);
  const netFetch = options.fetch ?? fetch;
  const pages = createPageStore({ log: stores.log, now, newId: () => crypto.randomUUID() });
  const older = stores.sync.log.format() > LARA_FORMAT;
  if (!older) await pages.ensureFirst();
  const ledger = todayLedger({ ledger: jsonlLedger({ path: join(options.dataDir, "ledger.jsonl") }), now });
  const maxUsdPerDay = options.maxUsdPerDay ?? DEFAULT_MAX_USD_PER_DAY;
  // The person's model choices (models-store.ts) over the flags and LARA_TUTOR, job by job (live-models.ts).
  const modelsStore = createModelsStore({
    file: privateTextFile(join(options.dataDir, MODELS_FILE)),
    settingsEntries: () => stores.log.select((row) => row.kind === KIND_SETTINGS_SET),
    appendToLog: (patch) => canvas.patchSettings({ models: patch }),
    now,
  });
  const startModels = startModelsOf(options, env);
  let models: Effective = effectiveModels(startModels, await modelsStore.get().catch(() => ({})));
  const buildReader = (r: Effective["read"], onCall?: (step: CallStep) => void): Reader =>
    makeReader({
      kind: r.route,
      env,
      readModel: r.model,
      fallbackModels: r.fallbacks,
      providers: r.providers,
      maxUsdPerDay,
      estimateUsdPerCall: options.estimateUsdPerCall ?? DEFAULT_ESTIMATE_USD_PER_CALL,
      ledger,
      now,
      onLedgerError: () => log("lara-server: the ledger could not be written"),
      fetch: netFetch,
      ...(r.think !== undefined ? { think: r.think } : {}),
      ...(onCall !== undefined ? { onCall } : {}),
    });
  // The choices of the device whose request is answered, when it keeps its own (models-api.ts, "around"); set below.
  let deviceModels: () => Effective | null = () => null;
  const readerFor = recent((r: Effective["read"]) => buildReader(r));
  // A new reading choice is used from the next call: the routes hold this live reader.
  const liveRead = liveReader(options.reader ?? buildReader(models.read), () => {
    const d = deviceModels();
    return d === null || options.reader !== undefined ? null : readerFor(d.read);
  });
  const reader = liveRead.reader;
  log("lara-server: reader " + (reader.ready ? "ready, " + (reader.kind ?? "openrouter") + ", model " + reader.modelName + ((reader.fallbackModels ?? []).length > 0 ? ", then " + reader.fallbackModels!.join(", ") : "") : "not ready: " + reader.why));
  const readings = createReadingStore({ log: stores.log, now, newId: () => crypto.randomUUID() });
  const sections = createSectionStore({ log: stores.log, now, newId: () => crypto.randomUUID() });
  const canvas = createCanvasStore({ log: stores.log, now, newId: () => crypto.randomUUID(), blobHeld: (key) => stores.sync.blobs.size(key) !== null });
  // The searcher is chosen below, once the documents can be read; requests reach it through this.
  let searcher: Searcher = wordSearcher();
  const search: Searcher = {
    get meaning() {
      return searcher.meaning;
    },
    search: (input) => searcher.search(input),
    changed: () => searcher.changed(),
    switched: (on) => searcher.switched(on),
    forget: (gone) => searcher.forget(gone),
    status: () => searcher.status(),
    idle: () => searcher.idle(),
  };
  // The kept explainers are made below, once the tutor's model is known; search reads them through this.
  let explainerDocs: () => Promise<ReturnType<typeof explainerSearchDocs>> = async () => [];
  const sectionsApi = createSectionsApi({ sections, log: stores.log, pages, searcher: search, concepts: () => concepts(), meaningSwitch: { get: () => switchFile.get(), set: (on) => switchFile.set(on) }, explainers: () => explainerDocs() });
  const math = mathDoor({ url: mathUrl, env, fetch: (u, init) => netFetch(u, init), timeout: (ms) => AbortSignal.timeout(ms), now });
  // The hand store: the hand endpoints' (below), and the all-caps reading's measure of small and large capitals.
  const handStore = createHandStore({
    handFile: privateTextFile(join(options.dataDir, "hand.json")),
    progressFile: privateTextFile(join(options.dataDir, "hand-progress.json")),
    blobs: stores.sync.blobs,
    log: stores.log,
    now,
    newId: () => crypto.randomUUID(),
  });
  const converter = createConverter({
    canvas,
    model: () => (reader.ready ? reader.model : null),
    math,
    log,
    capsFold: async (page, region, text) => {
      const ids = new Set(region.strokeIds);
      const strokes = (await stores.store.list(page)).strokes.filter((s) => ids.has(s.id)).map((s) => strokeFromJson(s));
      let hand: Hand | undefined;
      try {
        const stored = await handStore.get();
        hand = stored.hand === null ? undefined : checkedHand(stored.hand).hand;
      } catch {
        hand = undefined;
      }
      return foldCapsFromInk(text, strokes, hand ? { hand } : {});
    },
    onConverted: () => search.changed(),
    ...(options.convertTimeoutMs !== undefined ? { timeoutMs: options.convertTimeoutMs } : {}),
  });
  const failed = older ? 0 : await converter.recover();
  if (failed > 0) log("lara-server: " + failed + " conversions were cut off by the last stop; marked failed");
  // A saved choice of search by meaning's model is taken here, at the start: its index is kept per model.
  const embedSettings = withMeaningChoice(options.embedSettings ?? null, models.meaning);
  const switchFile = meaningSwitch(privateTextFile(join(options.dataDir, "search", "switch.json")));
  const courseBuilt = courseReader(nodeCourseFiles(join(options.dataDir, "course")));
  const concepts = async (): Promise<ConceptDoc[]> =>
    ((await courseBuilt()).graph?.concepts ?? []).map((c) => ({ id: c.id, title: c.title, gist: c.one_line, aliases: c.aliases ?? [], ...(c.numbered === true ? { numbered: true } : {}) }));
  const embedded = makeEmbedder({
    settings: embedSettings,
    env,
    ledger: todayLedger({ ledger: jsonlLedger({ path: join(options.dataDir, "ledger-embed.jsonl") }), now }),
    now,
    onLedgerError: () => log("lara-server: the embed ledger could not be written"),
    fetch: netFetch,
    ...(options.embedTransport !== undefined ? { transport: options.embedTransport } : {}),
    ...(options.embedSleep !== undefined ? { sleep: options.embedSleep } : {}),
  });
  let meter: Meter | null = null;
  if (embedded.ok && embedSettings !== null) {
    meter = embedded.meter;
    const folder = join(options.dataDir, "search", indexFolder(embedSettings.spec.model, embedSettings.dimensions));
    searcher = await meaningSearcher({
      embedder: embedded.embedder,
      dimensions: embedSettings.dimensions,
      files: nodeIndexFiles(folder),
      state: privateTextFile(join(folder, "state.json")),
      docs: () => sectionsApi.docs(),
      concepts,
      explainers: () => explainerDocs(),
      picture: (key) => stores.sync.blobs.get(key),
      enabled: () => switchFile.get(),
      schedule: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      log,
    });
    log("lara-server: search by meaning set up, " + embedSettings.spec.model + "; " + ((await switchFile.get()) ? "switched on" : "switched off in Settings, so nothing is sent"));
    // The notes written while the server was stopped, or before meaning was on, are indexed now (when switched on).
    searcher.changed();
  } else if (!embedded.ok && embedSettings !== null) log("lara-server: search by meaning off: " + embedded.why);
  const embeddingFacts = async (): Promise<unknown> => {
    const on = await switchFile.get();
    if (!embedded.ok || embedSettings === null || meter === null) return { ready: false, on, why: embedded.ok ? "no embedder is named" : embedded.why };
    const status = searcher.status();
    let spentUsdToday = 0;
    let price: string = "not-known";
    try {
      spentUsdToday = await meter.spentToday();
      price = await meter.price();
    } catch {
      log("lara-server: the embed ledger could not be read");
    }
    return {
      ready: true,
      on,
      model: embedSettings.spec.model,
      via: embedSettings.spec.provider,
      providers: embedSettings.providers,
      dimensions: embedSettings.dimensions,
      limits: { maxUsdPerDay: embedSettings.maxUsdPerDay, spentUsdToday, price },
      indexed: { notes: status.notes, concepts: status.concepts, pictures: status.pictures, updating: status.updating },
    };
  };
  // What was made from a note, cleared once it is deleted for good; the tutor and the explainers are made below.
  const explainerFiles = nodeExplainerFiles(join(options.dataDir, "explainers"));
  let forgetTalks: (pages: ReadonlySet<string>) => Promise<void> = async () => undefined;
  const cleanDerived = derivedCleaner({
    dataDir: options.dataDir,
    log: stores.sync.log,
    search: { folder: embedded.ok && embedSettings !== null ? indexFolder(embedSettings.spec.model, embedSettings.dimensions) : null, forget: (gone) => search.forget(gone) },
    tutor: (gone) => forgetTalks(gone),
    explainers: (gone) => forgetNoteText(explainerFiles, gone),
    say: log,
  });
  const notebook = createNotebook({
    pages,
    purged: () => void cleanDerived(),
    recovery: createRecovery({ log: stores.log, now, newId: () => crypto.randomUUID(), bringBack: (talks, page) => tutor.bringBack(talks, page) }),
    readings,
    reader,
    math,
    style: privateTextFile(join(options.dataDir, "style.json")),
    maxUsdPerDay,
    spentToday: async () => spent(await ledger.entries()),
    embeddings: embeddingFacts,
    log,
  });
  const scheduler = options.scheduler ?? simpleScheduler();
  // The books' figures, read-only from each book's media folder (course-figures.ts).
  const figures = nodeFigureShelf(join(options.dataDir, "course"));
  const course = createCourse({
    built: courseBuilt,
    progressFile: privateTextFile(join(options.dataDir, "course-progress.json")),
    scheduler,
    now,
    math,
    figures,
  });
  let tutorOff: string = TUTOR_OFF;
  let tutorAt: Model | null = options.tutorModel ?? null;
  // The tutor's ledger, today's part: its daily cap, and what an answer or an explainer cost (spend.ts).
  const tutorLedger = todayLedger({ ledger: jsonlLedger({ path: join(options.dataDir, "ledger-tutor.jsonl") }), now });
  let tutorCost: CostMeter | undefined = options.tutorCost;
  // The tutor's model in words, for the notebook's "Sends the text of this section to …" line.
  let tutorWho: string | null = options.tutorModel?.id ? modelWords(options.tutorModel.id) : null;
  // The tutor's model is the saved choice over LARA_TUTOR (live-models.ts); with neither, it is off.
  let tutorCostKind: CostMeter["kind"] = "reported";
  /**
   * A chat choice's model with its ledger and daily call cap. Straight to Anthropic or OpenAI: a listed model
   * (direct-models.ts), its key read at each call, its cost at the list price; refused at once when the key is not set.
   * Else lara-larare's tutorModel, through OpenRouter or Claude Code, from LARA_TUTOR-style variables.
   */
  const chatModel = (c: ChatChoice, ledger: Ledger, maxCalls: number, what: string): Model => {
    const onLedgerError = () => log("lara-server: the " + what + " ledger could not be written");
    if (isDirectRoute(c.route)) {
      if ((env(DIRECT_KEYS[c.route]) ?? "").trim() === "") throw new Error(DIRECT_KEYS[c.route] + " is not set");
      return thinking(c, withLimits(directModel(c.route, c.model, { env, fetch: netFetch }), { ledger, now, maxCalls, allowedModels: [c.model], provider: DIRECT_PROVIDERS[c.route], onLedgerError }));
    }
    const vars: Record<string, string | undefined> = { ...tutorVars(c) };
    for (const k of ENV_KEYS) vars[k] = env(k);
    return thinking(c, tutorModel(vars, { ledger, now, maxCalls, onLedgerError }));
  };
  /** A chat choice in words, for a page's "Sends … to" line. */
  const chatWords = (c: ChatChoice): string | null =>
    isDirectRoute(c.route) ? directWho(c.route, c.model) : tutorWhoWords(c.route === "claude-code" ? { kind: "claude-code", model: c.model } : { kind: "openrouter", model: c.model, providers: c.providers });
  if (options.tutorModel === undefined && models.tutor !== null) {
    try {
      const vars: Record<string, string | undefined> = { ...tutorVars(models.tutor) };
      for (const k of ENV_KEYS) vars[k] = env(k);
      const choice = tutorChoice(vars);
      tutorWho = isDirectRoute(models.tutor.route) ? chatWords(models.tutor) : tutorWhoWords(choice);
      // Claude Code runs on his subscription (safe-mode isolation) and reports a list price; OpenRouter reports its charge.
      tutorCostKind = models.tutor.route === "claude-code" ? "list-price-subscription" : "reported";
      tutorCost = {
        get kind() {
          return tutorCostKind;
        },
        entries: () => tutorLedger.entries(),
        now,
      };
      tutorAt = chatModel(models.tutor, tutorLedger, TUTOR_MAX_CALLS_PER_DAY, "tutor");
    } catch (e) {
      // The learner is told it cannot start; the why, which names settings, is for the log.
      tutorOff = TUTOR_BROKEN;
      log("lara-server: the tutor is off: " + (e as Error).message);
    }
  }
  log("lara-server: tutor " + (tutorAt !== null ? "on" : "off"));
  // A new choice of the tutor's or the explainers' model is used from the next call; on or off is set at the start.
  const tutorOnAtStart = options.tutorModel === undefined && tutorAt !== null;
  const makeTutor = (c: ChatChoice): Model => chatModel(c, tutorLedger, TUTOR_MAX_CALLS_PER_DAY, "tutor");
  const tutorFor = recent((c: ChatChoice): Model | null => {
    try {
      return makeTutor(c);
    } catch (e) {
      log("lara-server: a device's own tutor model is off, so the shared one answers: " + (e as Error).message);
      return null;
    }
  });
  const deviceTutor = (): Model | null => {
    const d = deviceModels();
    return tutorOnAtStart && d?.tutor ? tutorFor(d.tutor) : null;
  };
  const liveTutor = liveModel(tutorAt, deviceTutor);
  let explainerAt: Model | null = tutorAt;
  if (tutorOnAtStart && models.explainer !== "same-as-tutor") {
    try {
      explainerAt = makeTutor(models.explainer);
    } catch (e) {
      log("lara-server: the explainers' own model is off, so they use the tutor's: " + (e as Error).message);
    }
  }
  const liveExplainer = liveModel(explainerAt, () => {
    const d = deviceModels();
    if (!tutorOnAtStart || d === null) return null;
    return d.explainer === "same-as-tutor" ? deviceTutor() : tutorFor(d.explainer);
  });
  // A unit of the course by id, for the tutor and its explainers: its title, concepts and problems.
  const unitById = async (id: string): Promise<UnitPlace | null> => {
    for (const t of (await course.built()).tracks ?? []) for (const u of t.units) if (u.id === id) return { id: u.id, title: u.title, concepts: u.concepts, problems: u.problems };
    return null;
  };
  // A problem set's statement is read from his own copy for the tutor's and the explainers' prompts, never stored (set-text.ts).
  const localGraph = localStatementsGraph();
  const tutorGraph = async () => localGraph(await course.built());
  const tutor = createTutorRoute({
    make: tutorAt === null ? null : larareTutorMaker({ model: liveTutor.model, dataDir: options.dataDir, now }),
    offReason: tutorOff,
    graph: tutorGraph,
    strengths: () => course.strengths(),
    unit: unitById,
    sessionFile: tutorSessionFile(options.dataDir),
    // What was asked about a note deleted for good waits in the note's own safety copy.
    setAside: async (talks) => stores.sync.log.keepLate(await talkEntries(talks, now())),
    // Read at each request, so a new choice is named at once.
    get who() {
      const d = deviceModels()?.tutor;
      return tutorOnAtStart && d ? chatWords(d) : tutorWho;
    },
    log,
    ...(tutorCost !== undefined ? { cost: tutorCost } : {}),
  });
  forgetTalks = (gone) => tutor.forgetNotes(gone);
  // Explainers go through the tutor's own model, so its ledger and its daily cap count them too.
  const explainers = createExplainersRoute({
    files: explainerFiles,
    model: tutorAt === null ? null : liveExplainer.model,
    offReason: tutorOff,
    graph: tutorGraph,
    unit: unitById,
    now,
    newId: () => crypto.randomUUID(),
    changed: () => search.changed(),
    log,
    ...(tutorCost !== undefined ? { cost: tutorCost } : {}),
  });
  explainerDocs = async () => explainerSearchDocs(await explainers.records());
  // The agent on a page: the person's choice for it (Settings › Models, "The agent on the page"), else LARA_AGENT, else
  // the tutor's; its own ledger and daily cap. A new choice is used from the next turn; a device that keeps its own is
  // answered by its own (models-api.ts, "around").
  const agentLedger = todayLedger({ ledger: jsonlLedger({ path: join(options.dataDir, "ledger-agent.jsonl") }), now });
  const makeAgent = (c: ChatChoice): Model => chatModel(c, agentLedger, AGENT_MAX_CALLS_PER_DAY, "agent");
  const agentChoiceOf = (m: Effective): ChatChoice | null => (m.agent === "same-as-tutor" ? m.tutor : m.agent);
  const chatWho = chatWords;
  const AGENT_COULD_NOT_START = "The agent's model on your Mac could not start. Tidy, Line these up and Make this a section still work, by rule.";
  /** The shared agent: its model, its words and what a cost number is; set again when the choice changes. */
  let agentNow: { model: Model | null; who: string | null; kind: "reported" | "list-price-subscription"; off?: string } = { model: null, who: null, kind: "reported" };
  const setAgent = (c: ChatChoice | null): void => {
    if (options.agentModel !== undefined) {
      agentNow = { model: options.agentModel, who: options.agentModel?.id ? modelWords(options.agentModel.id) : null, kind: "reported" };
      return;
    }
    if (c === null) {
      agentNow = { model: null, who: null, kind: "reported" };
      return;
    }
    try {
      agentNow = { model: makeAgent(c), who: chatWho(c), kind: c.route === "claude-code" ? "list-price-subscription" : "reported" };
    } catch (e) {
      agentNow = { model: null, who: null, kind: "reported", off: AGENT_COULD_NOT_START };
      log("lara-server: the agent is off: " + (e as Error).message);
    }
  };
  setAgent(agentChoiceOf(models));
  const agentFor = recent((c: ChatChoice): Model | null => {
    try {
      return makeAgent(c);
    } catch (e) {
      log("lara-server: a device's own agent model is off, so the shared one answers: " + (e as Error).message);
      return null;
    }
  });
  /** The agent for this request: the device's own choice when it keeps one, else the shared one. */
  const agentHere = (): { model: Model | null; who: string | null; kind: "reported" | "list-price-subscription"; off?: string } => {
    const d = deviceModels();
    const c = d === null || options.agentModel !== undefined ? null : agentChoiceOf(d);
    const m = c === null ? null : agentFor(c);
    return c === null || m === null ? agentNow : { model: m, who: chatWho(c), kind: c.route === "claude-code" ? "list-price-subscription" : "reported" };
  };
  log("lara-server: agent " + (agentNow.model !== null ? "on" : "off"));
  // Read at each request (agent-route.ts reads its deps per call), so a new choice answers at once.
  const agent = createAgentRoute({
    log: stores.log,
    get model() {
      return agentHere().model;
    },
    get offReason() {
      return agentHere().off;
    },
    get who() {
      return agentHere().who;
    },
    get costKind() {
      return agentHere().kind;
    },
    today: () => todayCost({ kind: agentHere().kind, entries: () => agentLedger.entries(), now }),
    now,
    newId: () => crypto.randomUUID(),
    note: log,
  });
  // GET and PUT /api/models: a saved choice is used from the next call (search by meaning: from the next start).
  const modelsApi = createModelsApi({
    store: modelsStore,
    start: startModels,
    reach: () => reachOf(env),
    spend: ledgerSpend(options.dataDir, now),
    voice: chosenVoice(options.dataDir),
    speech: speechSettingsOf(options.dataDir, () => stores.log.select((row) => row.kind === KIND_SETTINGS_SET)),
    tutorLive: tutorOnAtStart || options.tutorModel !== undefined,
    // The reader's self-check: a fresh reader for this request's choice, its calls watched (reader-check-route.ts).
    readCheck: () => {
      const r = (deviceModels() ?? models).read;
      return readCheck({ reader: (onCall) => options.reader ?? buildReader(r, onCall), think: () => r.think === true, timeoutMs: options.convertTimeoutMs ?? DEFAULT_CONVERT_TIMEOUT_MS });
    },
    applied: (next) => {
      models = next;
      if (options.reader === undefined) liveRead.set(buildReader(next.read));
      setAgent(agentChoiceOf(next));
      if (!tutorOnAtStart || next.tutor === null) return;
      const t = makeTutor(next.tutor);
      liveTutor.set(t);
      liveExplainer.set(next.explainer === "same-as-tutor" ? t : makeTutor(next.explainer));
      tutorWho = chatWords(next.tutor);
      tutorCostKind = next.tutor.route === "claude-code" ? "list-price-subscription" : "reported";
    },
    log,
  });
  deviceModels = () => modelsApi.device();
  // Projects (pärm): folded from the change log; counted over the pages, the explainers' places and the tutor talks.
  const projects = createProjectsRoute({
    log: stores.log,
    known: async () => {
      const [pageList, records, saved, built] = await Promise.all([pages.list(), explainers.records(), tutorSessionFile(options.dataDir).read(), courseBuilt()]);
      let session: unknown;
      try {
        session = saved === null ? undefined : JSON.parse(saved);
      } catch {
        session = undefined;
      }
      const placeOf = (r: (typeof records)[number]) => (r.for.place !== null && "note" in r.for.place ? r.for.place.note.page : null);
      return knownItems(pageList, records.map((r) => ({ id: r.id, page: placeOf(r) })), tutorTalks(session, built.tracks ?? []));
    },
    now,
    newId: () => crypto.randomUUID(),
  });
  // The Library (library.ts): each page's preview and pin in the change log, the previews' bytes beside the synced blobs.
  const library = createLibraryRoute({ log: stores.log, blobs: stores.sync.blobs, pages, now, newId: () => crypto.randomUUID() });
  // Settings › Storage (storage.ts): the kept ink against "Keep at most", and what notes, pictures, previews and explainers take.
  const blobKeys = async (kind: string, read: (p: Record<string, unknown>) => unknown): Promise<number> => {
    const keys = new Set<string>();
    for (const { entry } of await stores.log.select((row) => row.kind === kind)) {
      const k = typeof entry.payload === "object" && entry.payload !== null ? read(entry.payload as Record<string, unknown>) : undefined;
      if (typeof k === "string") keys.add(k);
    }
    let n = 0;
    for (const k of keys) n += stores.sync.blobs.size(k) ?? 0;
    return n;
  };
  const choice = (q: URLSearchParams | undefined): { original?: InkOriginal; cap?: InkCap } | null => {
    const o = q?.get("original");
    const c = q?.get("cap");
    const cap: unknown = c === null || c === undefined ? undefined : c === "none" ? "none" : Number(c);
    const out = { ...(o !== null && o !== undefined && (INK_ORIGINAL as readonly string[]).includes(o) ? { original: o as InkOriginal } : {}), ...(cap !== undefined && isInkCap(cap) ? { cap } : {}) };
    return Object.keys(out).length === 0 ? null : out;
  };
  const storage = (query?: URLSearchParams): Promise<StorageReport> =>
    storageReport({
      backup: () => logBackup(join(options.dataDir, "log"), [BACKUP_PREFIX, REMOVED_PREFIX], BACKUP_KEEP_MS),
      ...(choice(query) !== null ? { preview: () => canvas.purgePreview(choice(query)!) } : {}),
      keptInk: () => canvas.keptInk(),
      erasedInk: () => erasedInkSize(stores.sync.log.rows()),
      notes: () => ({ bytes: stores.sync.log.bytes(), pages: stores.sync.log.pages() }),
      pictures: () => blobKeys("canvas.region.state", (p) => (p.image as { blob?: unknown } | undefined)?.blob),
      previews: () => blobKeys("library.thumb", (p) => p.blob),
      explainers: () => folderBytes(join(options.dataDir, "explainers"), ".json"),
      titleOf: async (id) => (await pages.list()).find((p) => p.id === id)?.title ?? null,
    });
  // Once a day the Mac removes the kept ink that is due, and gives its bytes back to the disk (storage.ts).
  const sweep = startDailySweep({
    sweep: () => canvas.sweepInk(),
    compact: {
      reclaimable: () => (older ? 0 : stores.sync.log.reclaimable()),
      pending: () => !older && stores.sync.log.purgePending(),
      // The pictures and previews of what was deleted for good: set aside under the time of the log's own copy, and gone with it.
      run: () => stores.sync.log.compactPurged({ setAside: (blobs, at) => stores.sync.blobs.retire(blobs, at) }),
      tidy: async () => {
        if (older) return;
        await stores.sync.log.tidyCopies((o) => stores.sync.blobs.tidy(o));
        await cleanDerived();
      },
    },
    log,
  });
  // A purge the server stopped in the middle of clearing up after is finished now.
  if (!older) void cleanDerived();
  const formats = await openDeviceFormats(privateTextFile(join(options.dataDir, "device-formats.json")));
  const floor = await openReplayFloor({ files: privateTextFile(join(options.dataDir, "replay.json")) });
  const listeners: ReturnType<typeof Bun.serve>[] = [];
  const watchers: FSWatcher[] = [];
  let port = options.port;
  const ctx: Context = {
    options,
    api: {
      store: stores.store,
      notebook,
      study: createStudyApi(
        createStudy({
          graphFile: privateTextFile(join(options.dataDir, "graph.json")),
          masteryFile: privateTextFile(join(options.dataDir, "mastery.json")),
          scheduler,
          now,
        }),
        { math },
      ),
      course: createCourseApi(course, { checkClaim: (text) => checkTypedClaim({ model: reader.ready ? reader.model : null, math, text }), figures }),
      tutor,
      explainers,
      agent,
      models: modelsApi,
      projects,
      library,
      hand: createHandApi({
        store: handStore,
        reader,
        log,
        // "Tell the agent" about a hand: the agent on the page's model (Settings › Models), its cost said after.
        tweak: createHandTweakApi({
          agent: () => {
            const a = agentHere();
            return a.model !== null ? { ready: true, model: a.model, kind: a.kind } : { ready: false, why: a.off ?? "no model is chosen for the agent on the page" };
          },
          log,
        }),
      }),
      sections: sectionsApi,
      canvas: createCanvasApi({ canvas, converter, blobs: stores.sync.blobs, readerReady: () => reader.ready, onTextChanged: () => search.changed(), math, correct: notebook.correctRegion, log }),
      heldInk: (p) => canvas.heldInk(p),
      sectionInk: async (p, region) => {
        const r = await canvas.region(p, region);
        return r === null ? null : stores.store.some(p, new Set(r.strokeIds));
      },
      storage,
      textChanged: () => search.changed(),
      exporter: options.exportEnabled === false ? null : createExporter({ pages, strokes: stores.store, readings, sections, canvas, log }),
      log,
    },
    sync: {
      ...stores.sync,
      devices: deviceRegistryAt(options.dataDir),
      nonces: createNonceMemory(),
      floor,
      now,
      newNonce: () => toBase64url(randomBytes(16)),
      formatOf: (device) => formats.get(device),
      onGaps: (gaps) => {
        for (const g of gaps) log("lara-server: device " + g.device + " is missing seq " + g.missing.map(([a, b]) => (a === b ? a : a + "-" + b)).join(", ") + "; kept going");
      },
    },
    formats,
    staticRoot,
    pairing: createPairRoute({
      devices: deviceRegistryAt(options.dataDir),
      allowHosts: options.allowHosts,
      behindHttps: options.behindHttps ?? false,
      tls: options.tls !== undefined,
      port: () => port,
      randomBytes,
      now,
      lastSeen: replayLastSeen(join(options.dataDir, "replay.json")),
      log,
    }),
    narration: createNarrationRoute({
      dir: join(resolve(options.dataDir), "rost"),
      // A made voice stays with its explainer: its narration is kept in the explainer's own file.
      explainers: explainerVoiceStore(explainerFiles),
      env,
      clock: () => new Date(now()),
      log,
      engine: async () =>
        options.voiceEngine ??
        createVoiceEngine({
          run: bunRunner,
          fetch: bunFetch,
          env,
          clock: () => new Date(now()),
          dir: join(resolve(options.dataDir), "rost"),
          runId: "lara-server-" + new Date(now()).toISOString() + "-" + crypto.randomUUID().slice(0, 8),
          onLedgerFault: (e) => log("lara-server: the voice ledger could not be written: " + e.message),
          macVoices: options.macVoices === true,
        }),
    }),
    bundles: () => bundles,
    applet: () => applet,
    port: () => port,
    speech: createSpeechRoute({
      dataDir: options.dataDir,
      env,
      fetch: netFetch,
      now,
      log,
      cap: options.speechCap ?? {},
      harness: options.speechHarness ?? Bun.which("claude") !== null,
      ...(options.speechFixModel !== undefined ? { fixModel: options.speechFixModel } : {}),
      // "Let it think" for fixing with a chat model (Settings › Models); off unless chosen.
      fixThink: () => models.fixThink === true,
      // Kept settings are shared through the log as a settings.set speech part (CONTRACT.md, "Speech").
      synced: { entries: () => stores.log.select((row) => row.kind === KIND_SETTINGS_SET), append: (s) => canvas.patchSettings({ speech: s as unknown as SpeechPart }) },
    }),
  };

  let tailscaleAddress: string | null = null;
  if (options.tailscale) {
    tailscaleAddress = pickTailscaleAddress((options.interfaces ?? networkInterfaces)() as Record<string, NetIface[]>);
    if (tailscaleAddress === null) throw new Error("--tailscale: no address in 100.64.0.0/10 on this machine; is Tailscale up?");
  }

  const stop = (): void => {
    sweep.stop();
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

/** The server's options from the parsed flags; "up" and the plain server both start from these. */
export function serverOptions(args: ServerArgs, dataDir: string, env?: (name: string) => string | undefined): StartOptions {
  return {
    port: args.port,
    tailscale: args.tailscale,
    allowHosts: args.allowHosts,
    dev: args.dev,
    dataDir,
    log: console.log,
    maxPages: args.maxPages,
    maxBytes: args.maxBytes,
    readerKind: args.reader,
    readModel: args.readModel,
    readFallbackModels: args.readFallbackModels,
    providers: args.providers,
    maxUsdPerDay: args.maxUsdPerDay,
    estimateUsdPerCall: args.estimateUsdPerCall,
    allowRemoteMath: args.allowRemoteMath,
    macVoices: args.macVoices,
    exportEnabled: !args.noExport,
    behindHttps: args.behindHttps,
    embedSettings:
      args.embed === null
        ? null
        : { spec: args.embed, providers: args.embedProviders, dimensions: args.embedDimensions, maxUsdPerDay: args.embedMaxUsdPerDay, usdPerMillionTokens: args.embedUsdPerMillionTokens },
    convertTimeoutMs: args.convertTimeoutMs,
    appletIcon: args.appletIcon,
    speechCap: { ...(args.speechDailySeconds !== null ? { seconds: args.speechDailySeconds } : {}), ...(args.speechDailyUsd !== null ? { usd: args.speechDailyUsd } : {}) },
    ...(env ? { env } : {}),
    ...(args.tlsCert !== null && args.tlsKey !== null ? { tls: { cert: args.tlsCert, key: args.tlsKey } } : {}),
  };
}

function announce(args: ServerArgs, running: RunningServer): void {
  for (const url of running.urls) console.log("lara-server: " + url);
  const scheme = args.tlsCert !== null ? "https://" : "http://";
  for (const h of args.allowHosts) {
    if (args.behindHttps) console.log("lara-server: also as https://" + h + "/ through the HTTPS proxy in front of port " + running.port + " (--allow-host, --behind-https)");
    else console.log("lara-server: also as " + scheme + h + ":" + running.port + "/ (--allow-host)");
  }
  const note = secureContextNote(args);
  if (note !== null) console.log(note);
}

if (import.meta.main) {
  let command;
  const taken = takeExitWithParent(process.argv.slice(2));
  try {
    command = parseCommand(taken.argv);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  // Only a test harness gives the flag; the owner's own runs never do. SIGTERM takes the same stop as always.
  if (taken.on) watchParent({ stdin: Bun.stdin.stream(), ppid: () => process.ppid, onGone: () => process.kill(process.pid, "SIGTERM"), pollMs: 1000 });
  const defaultData = join(import.meta.dir, "..", "data");
  if (command.kind !== "serve" && command.kind !== "up") {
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
  if (command.kind === "up") {
    const edges = nodeLauncherEdges(console.log);
    await runUp({
      noMath: command.noMath,
      startMath: (track) => startMath(edges, { serviceDir: join(import.meta.dir, "..", "..", "..", "services", "fundera"), onChild: track }),
      startServer: async (env) => {
        const running = await startServer(serverOptions(args, args.dataDir ?? defaultData, env));
        announce(args, running);
        return running;
      },
      baseEnv: (name) => process.env[name],
      onSignal: (sig, handler) => process.on(sig, handler),
      onExit: (handler) => process.on("exit", handler),
      exit: (code) => process.exit(code),
      log: console.log,
    });
  } else {
    let running: RunningServer;
    try {
      running = await startServer(serverOptions(args, args.dataDir ?? defaultData));
    } catch (e) {
      console.error("lara-server: " + (e as Error).message);
      process.exit(1);
    }
    announce(args, running);
    for (const sig of ["SIGINT", "SIGTERM"] as const) {
      process.on(sig, () => {
        running.stop();
        process.exit(0);
      });
    }
  }
}
