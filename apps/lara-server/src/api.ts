/**
 * The /api/ requests of the page: the stroke endpoints, the notebook endpoints, the study
 * endpoints, the sections and search, and the export. The server has checked Host before a request reaches here; here
 * every write must come from the page's own origin and be JSON, and every body is capped.
 * CONTRACT.md lists every answer. Every refusal is JSON { error, message }.
 */
import { API_HIDE, API_SHOW, API_STROKES, isPageId } from "lara-sida";
import { OLD_CLIENT_WORDS, OlderLaraError } from "lara-delat";
import type { StrokeJson } from "linje";
import { type CanvasApi, canvasMethods, isCanvasPath, isConvertPath, MAX_CONVERT_BODY } from "./canvas-api.ts";
import { API_EXPORT, type Exporter } from "./export.ts";
import { API_HAND, API_HAND_ADVISE, API_HAND_TWEAK, type HandApi, isHandPath, MAX_HAND_BODY } from "./hand-api.ts";
import { isNotebookPath, type Notebook } from "./notebook.ts";
import { API_SEARCH_MEANING, isSectionsPath, sectionMethods, type SectionsApi } from "./sections-api.ts";
import { originAllowed } from "./rules.ts";
import { MAX_OPS, StoreInputError, type StrokeStore } from "./store.ts";
import { API_GRAPH, isStudyPath, type StudyApi } from "./study-api.ts";
import { type CourseApi, courseMethods, isCoursePath } from "./course.ts";
import { isTutorPath, tutorMethods, type TutorRoute } from "./tutor-route.ts";
import { type ExplainersRoute, explainersMethods, isExplainersPath } from "./explainers.ts";
import { agentMethods, type AgentRoute, isAgentPath } from "./agent-route.ts";
import { isModelsPath, type ModelsApi, modelsMethods } from "./models-api.ts";
import { API_PROJECTS_ENTRY, isProjectsPath, MAX_PROJECT_BODY, projectsMethods, type ProjectsRoute } from "./projects.ts";
import { isLibraryPath, libraryMethods, type LibraryRoute, MAX_LIBRARY_BODY } from "./library.ts";

/** A stroke of 100,000 samples is about 3 MB as JSON; a picture to read is at most about 6 MB. */
export const MAX_BODY = 8 * 1024 * 1024;
/** The page's batch of stroke ops, sent in the background while the person writes on. */
export const API_OPS = "/api/ops";
/** A batch of ops is at most 200 ops and 4 MiB: small enough to answer at once. */
export const MAX_OPS_BODY = 4 * 1024 * 1024;

export interface ApiDeps {
  readonly store: StrokeStore;
  readonly notebook: Notebook;
  readonly study: StudyApi;
  readonly hand: HandApi;
  readonly sections: SectionsApi;
  /** null when the export is turned off (--no-export). */
  readonly exporter: Exporter | null;
  /** The canvas, its pictures and the settings; absent in a server built before them. */
  readonly canvas?: CanvasApi;
  /** The course and the tutor (CONTRACT.md, "Course and tutor"); absent in a server built before them. */
  readonly course?: CourseApi;
  readonly tutor?: TutorRoute;
  /** The tutor's explainers (CONTRACT.md, "Explainers"); absent in a server built before them. */
  readonly explainers?: ExplainersRoute;
  /** The agent on a page (CONTRACT.md, "Agent on a page"); absent in a server built before it. */
  readonly agent?: AgentRoute;
  /** The person's model choices (CONTRACT.md, "Models"); absent in a server built before them. */
  readonly models?: ModelsApi;
  /** Projects (CONTRACT.md, "Projects"); absent in a server built before them. */
  readonly projects?: ProjectsRoute;
  /** The Library (CONTRACT.md, "Library"): previews, pins and a page's copy; absent in a server built before it. */
  readonly library?: LibraryRoute;
  /** The strokes converted sections keep out of sight on a page, by stroke id: their section (canvas.ts heldInk). */
  readonly heldInk?: (page: string) => Promise<ReadonlyMap<string, string>>;
  /** One section's ink, for "Show my ink": its visible strokes; null when the page has no such section. */
  readonly sectionInk?: (page: string, region: string) => Promise<readonly StrokeJson[] | null>;
  /** Settings › Storage: what is kept and how much (storage.ts); ?original=&cap= adds what those choices would remove. */
  readonly storage?: (query: URLSearchParams) => Promise<unknown>;
  /** Told after a write that changed searchable text (sections, readings), so search can index it. */
  readonly textChanged?: () => void;
  readonly log: (line: string) => void;
}

const isStrokePath = (path: string): boolean => path === API_STROKES || path.startsWith(API_STROKES + "/");

/** One section's ink, fetched when "Show my ink" asks for it: GET ?page=&region=. */
export const API_SECTION_INK = API_STROKES + "/section";
/** Settings › Storage: GET. */
export const API_STORAGE = "/api/storage";

export function isApiPath(path: string): boolean {
  return path === API_STORAGE || isStrokePath(path) || path === API_OPS || isNotebookPath(path) || isStudyPath(path) || isHandPath(path) || isSectionsPath(path) || isCanvasPath(path) || path === API_EXPORT || isCoursePath(path) || isTutorPath(path) || isExplainersPath(path) || isAgentPath(path) || isProjectsPath(path) || isModelsPath(path) || isLibraryPath(path);
}

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });

/** The largest body a write to this path may have: a hand with its progress is larger than the rest. */
export function bodyLimit(path: string): number {
  if (isConvertPath(path)) return MAX_CONVERT_BODY;
  if (path === API_OPS) return MAX_OPS_BODY;
  if (path === API_PROJECTS_ENTRY) return MAX_PROJECT_BODY;
  if (isLibraryPath(path)) return MAX_LIBRARY_BODY;
  return path === API_HAND || path === API_HAND_ADVISE || path === API_HAND_TWEAK ? MAX_HAND_BODY : MAX_BODY;
}

/** Writes after which the searchable text may have changed. */
const changesText = (path: string): boolean =>
  (isSectionsPath(path) && path !== API_SEARCH_MEANING) || path === "/api/read" || path.startsWith("/api/readings/") || /^\/api\/pages\/[^/]+\/purge$/.test(path);

const tooLarge = (limit: number): Response => refuse(413, "too-large", "the request is larger than " + limit + " bytes");

/** The methods a path takes. */
function methodsOf(path: string): readonly string[] {
  if (isModelsPath(path)) return modelsMethods(path);
  if (path === API_EXPORT || path === API_STORAGE || path === API_SECTION_INK) return ["GET"];
  if (path === API_OPS) return ["POST"];
  if (isTutorPath(path)) return tutorMethods(path);
  if (isAgentPath(path)) return agentMethods(path);
  if (isExplainersPath(path)) return explainersMethods(path);
  if (isProjectsPath(path)) return projectsMethods(path);
  if (isLibraryPath(path)) return libraryMethods(path);
  if (isCoursePath(path)) return courseMethods(path);
  if (isSectionsPath(path)) return sectionMethods(path);
  if (isCanvasPath(path)) return canvasMethods(path);
  if (path === API_GRAPH || path === API_HAND) return ["GET", "PUT"];
  return ["GET", "POST"];
}

/** oldClient: the request says no format number (lara-delat format.ts), so it comes from a Lära that knows no delete for good. */
export async function handleApi(deps: ApiDeps, request: Request, options: { path: string; host: string; secure: boolean; oldClient?: boolean }): Promise<Response> {
  const { path, host, secure } = options;
  const query = new URL(request.url).searchParams;
  const page = query.get("page") ?? "";
  const methods = methodsOf(path);
  try {
    if (!methods.includes(request.method)) return refuse(405, "method", methods.join(" or ") + " only");
    if (request.method === "GET") {
      if (path === API_STROKES) {
        // Read from the index, and only the stroke entries the answer holds: a page that comes
        // back asks with since and gets only what is new.
        // held=count (a page that loads only the ink that shows): a converted section's kept ink is counted, not sent.
        const held = query.get("held") === "count" && deps.heldInk !== undefined && isPageId(page) ? await deps.heldInk(page) : undefined;
        const { strokes, hidden, cursor, skipped, held: counts } = await deps.store.changes(page, query.get("since"), held);
        if (skipped > 0) deps.log("lara-server: page " + page + ": " + skipped + " unreadable entries skipped");
        return json(200, { page, strokes, hidden, cursor, ...(counts !== undefined ? { held: counts } : {}) });
      }
      if (path === API_SECTION_INK) {
        if (deps.sectionInk === undefined) return refuse(404, "not-found", "not found");
        const region = query.get("region") ?? "";
        if (!isPageId(page) || !/^[A-Za-z0-9._-]{1,128}$/.test(region)) return refuse(400, "bad-request", "page and region must be ids");
        const strokes = await deps.sectionInk(page, region);
        if (strokes === null) return refuse(404, "not-found", "this page has no section " + region);
        return json(200, { page, region, strokes });
      }
      if (path === API_STORAGE) {
        if (deps.storage === undefined) return refuse(404, "not-found", "not found");
        return json(200, await deps.storage(query));
      }
      if (path === API_EXPORT) {
        if (deps.exporter === null) return refuse(403, "export-off", "the export is turned off on this server (--no-export)");
        return await deps.exporter.get(query);
      }
      return (
        (await deps.models?.get(path)) ??
        (await deps.course?.get(path)) ??
        (await deps.tutor?.get(path, query)) ??
        (await deps.agent?.get(path, query)) ??
        (await deps.explainers?.get(path, query)) ??
        (await deps.projects?.get(path)) ??
        (await deps.library?.get(path)) ??
        (await deps.study.get(path)) ??
        (await deps.hand.get(path)) ??
        (await deps.sections.get(path, query)) ??
        (await deps.canvas?.get(path, query)) ??
        (await deps.notebook.get(path, query)) ??
        refuse(404, "not-found", "not found")
      );
    }
    const response = await answerWrite();
    if (response.status < 300 && changesText(path)) deps.textChanged?.();
    return response;
  } catch (e) {
    if (e instanceof StoreInputError) return refuse(400, "bad-request", e.message);
    if ((e as Error).name === "CapError") return refuse(507, "full", (e as Error).message);
    // A write on a removed page (page-guard.ts): refused in plain words.
    if ((e as Error).name === "PageRemovedError") return refuse(409, "page-removed", (e as Error).message);
    // Anything for a page or project deleted for good (page-guard.ts): refused, and it never comes back.
    if ((e as Error).name === "PagePurgedError") return options.oldClient === true ? refuse(409, "older", OLD_CLIENT_WORDS) : refuse(409, "page-purged", (e as Error).message);
    if ((e as Error).name === "ProjectPurgedError") return refuse(409, "project-purged", (e as Error).message);
    if (e instanceof OlderLaraError) return refuse(409, "older", e.message);
    throw e;
  }

  /** POST /api/ops: check, append once, answer; nothing else is read or called. */
  async function ops(raw: string): Promise<Response> {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return refuse(400, "bad-request", "the body is not JSON");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) return refuse(400, "bad-request", "send { page, ops }");
    const { page: opsPage, ops: list } = body as Record<string, unknown>;
    if (typeof opsPage !== "string") return refuse(400, "bad-request", "page must be a page id");
    if (!Array.isArray(list)) return refuse(400, "bad-request", "ops must be a list");
    if (list.length > MAX_OPS) return refuse(413, "too-large", "a batch is at most " + MAX_OPS + " ops; send the rest in the next");
    const adds = list.some((op) => typeof op === "object" && op !== null && (op as { op?: unknown }).op === "add");
    const inkStored = !adds || deps.canvas === undefined || (await deps.canvas.inkStored());
    return json(200, { results: await deps.store.applyOps(opsPage, list, { inkStored }) });
  }

  async function answerWrite(): Promise<Response> {
    if (!originAllowed({ origin: request.headers.get("origin"), host, secure })) return refuse(403, "origin", "this Origin may not write");
    // A DELETE has no body; as a method a cross-site browser must ask about first, it needs no JSON type.
    if (request.method === "DELETE") return (await deps.explainers?.delete(path)) ?? (await deps.sections.delete(path, query)) ?? (await deps.canvas?.delete(path, query)) ?? refuse(404, "not-found", "not found");
    // A JSON content type makes a cross-site browser ask first, and this server never says yes.
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return refuse(415, "content-type", "send application/json");
    }
    const limit = bodyLimit(path);
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > limit) return tooLarge(limit);
    const body = await request.text();
    if (body.length > limit) return tooLarge(limit);
    if (request.method === "PUT") return (await deps.library?.put(path, body)) ?? (await deps.models?.put(path, body)) ?? (await deps.study.put(path, body)) ?? (await deps.hand.put(path, body)) ?? (await deps.sections.put(path, body)) ?? (await deps.canvas?.put(path, body)) ?? refuse(404, "not-found", "not found");
    if (path === API_STROKES) {
      // With "never-store" the page keeps its ink in memory only; the server keeps none.
      if (deps.canvas !== undefined && !(await deps.canvas.inkStored())) return refuse(409, "ink-not-stored", "the settings say ink is never stored on the server");
      return json(200, await deps.store.add(page, body));
    }
    if (path === API_OPS) return await ops(body);
    if (path === API_HIDE) return json(200, { hidden: await deps.store.hide(page, body) });
    if (path === API_SHOW) return json(200, { shown: await deps.store.show(page, body) });
    return (
      (await deps.models?.post(path, body)) ??
      (await deps.course?.post(path, body)) ??
      (await deps.tutor?.post(path, body)) ??
      (await deps.agent?.post(path, body)) ??
      (await deps.explainers?.post(path, body)) ??
      (await deps.projects?.post(path, body)) ??
      (await deps.library?.post(path, body)) ??
      (await deps.study.post(path, body)) ??
      (await deps.hand.post(path, body)) ??
      (await deps.sections.post(path, body)) ??
      (await deps.canvas?.post(path, body)) ??
      (await deps.notebook.post(path, body)) ??
      refuse(404, "not-found", "not found")
    );
  }
}
