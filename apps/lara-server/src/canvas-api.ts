/**
 * The canvas endpoints of the page: a page's regions, portals and view (canvas.ts), converting a
 * region from the PNG the page sends (convert.ts), the pictures kept for it, and the person's
 * settings. Request handling only; the server has checked Host, Origin and the content type
 * before a write reaches here. Errors are JSON { error, message }; a message never quotes model
 * output.
 */
import { ContractError, isConvertWant, isPageId, isRecord, isSha256Hex, readCanvasId, readPortalShape, readRegionResult, readRegionShape, readSettingsPatch, readView, sha256Hex } from "lara-delat";
import type { BlobStore } from "./blobs.ts";
import { CanvasInputError, CanvasRemovedError, type CanvasStore } from "./canvas.ts";
import type { Converter } from "./convert.ts";
import { checkPngBase64, checkPngBytes, MAX_PNG_BASE64 } from "./png.ts";

export const API_CANVAS = "/api/canvas";
export const API_CANVAS_REGION = "/api/canvas/region";
export const API_CANVAS_PORTAL = "/api/canvas/portal";
export const API_CANVAS_VIEW = "/api/canvas/view";
export const API_BLOB = "/api/blob/";
export const API_SETTINGS = "/api/settings";
/** A convert body: the PNG's base64 and a little JSON around it. */
export const MAX_CONVERT_BODY = MAX_PNG_BASE64 + 64 * 1024;

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

export const isCanvasPath = (path: string): boolean =>
  path === API_CANVAS || path.startsWith(API_CANVAS + "/") || path.startsWith(API_BLOB) || path === API_SETTINGS;

const REGION_ID = /^\/api\/canvas\/region\/([^/]+)$/;
const REGION_ACTION = /^\/api\/canvas\/region\/([^/]+)\/(convert|result)$/;
const PORTAL_ID = /^\/api\/canvas\/portal\/([^/]+)$/;

export const isConvertPath = (path: string): boolean => REGION_ACTION.exec(path)?.[2] === "convert";

/** The methods a canvas path takes; a path it does not know takes any, and answers 404. */
export function canvasMethods(path: string): readonly string[] {
  if (path === API_CANVAS) return ["GET"];
  if (path === API_CANVAS_REGION || path === API_CANVAS_PORTAL || path === API_CANVAS_VIEW) return ["PUT"];
  if (REGION_ID.test(path) || PORTAL_ID.test(path)) return ["DELETE"];
  if (REGION_ACTION.test(path)) return ["POST"];
  if (path.startsWith(API_BLOB)) return ["GET"];
  if (path === API_SETTINGS) return ["GET", "PUT"];
  return ["GET", "POST", "PUT", "DELETE"];
}

export interface CanvasApi {
  get(path: string, query: URLSearchParams): Promise<Response | null>;
  put(path: string, raw: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
  delete(path: string, query: URLSearchParams): Promise<Response | null>;
  /** false when the settings say ink is never stored ("never-store"). */
  inkStored(): Promise<boolean>;
}

export interface CanvasApiDeps {
  readonly canvas: CanvasStore;
  readonly converter: Converter;
  readonly blobs: Pick<BlobStore, "put" | "get">;
  /** Whether a reader model is set up; read at each conversion. */
  readonly readerReady: () => boolean;
  /** Told when a result the person set changes the searchable text. */
  readonly onTextChanged?: () => void;
  readonly log: (line: string) => void;
}

function parse(raw: string): { ok: true; body: unknown } | { ok: false } {
  try {
    return { ok: true, body: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

/** An id from the path, or null when it does not decode or is not a canvas id. */
function idFrom(encoded: string): string | null {
  try {
    return readCanvasId(decodeURIComponent(encoded), "id");
  } catch {
    return null;
  }
}

const BLOB_HEADERS = {
  "Content-Type": "image/png",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Content-Disposition": "inline",
};

export function createCanvasApi(deps: CanvasApiDeps): CanvasApi {
  const { canvas } = deps;

  const guarded = async (work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof CanvasInputError || e instanceof ContractError) return problem(400, "bad-request", e.message);
      if (e instanceof CanvasRemovedError) return problem(409, "removed", e.message);
      throw e;
    }
  };

  /** The body as an object with a page id; a Response when it is not one. */
  const pageBody = (raw: string): { body: Record<string, unknown>; page: string } | Response => {
    const parsed = parse(raw);
    if (!parsed.ok || !isRecord(parsed.body)) return problem(400, "bad-request", "send a JSON object");
    if (!isPageId(parsed.body.page)) return problem(400, "bad-request", "page must be a page id");
    return { body: parsed.body, page: parsed.body.page };
  };

  const convert = async (id: string, raw: string): Promise<Response> => {
    const got = pageBody(raw);
    if (got instanceof Response) return got;
    const { body, page } = got;
    if (!isConvertWant(body.want)) return problem(400, "bad-request", "want must be text, latex, lean, graph, image or auto");
    const want = body.want;
    const region = await canvas.region(page, id);
    if (region === null) return problem(404, "not-found", "the page has no region " + id);
    if (want !== "image" && !deps.readerReady()) return problem(503, "no-reader", "no reader is set up on the server, so only want image can convert");
    const png = checkPngBase64(body.png, body.width, body.height);
    if (!png.ok) return problem(png.status, png.status === 413 ? "too-large" : "bad-request", png.message);
    if (!deps.converter.claim(page, id)) return problem(409, "busy", "this region is converting now; wait for it to finish");
    let started = false;
    try {
      const key = await sha256Hex(png.bytes);
      await deps.blobs.put(key, png.bytes);
      const now = await canvas.setState(page, id, { state: "converting", want, image: { blob: key, width: png.width, height: png.height } });
      if (now === null) return problem(404, "not-found", "the page has no region " + id);
      started = true;
      void deps.converter.run({ page, id, want, base64: body.png as string });
      return json(202, { region: now });
    } finally {
      if (!started) deps.converter.release(page, id);
    }
  };

  const setResult = async (id: string, raw: string): Promise<Response> => {
    const got = pageBody(raw);
    if (got instanceof Response) return got;
    const result = readRegionResult(got.body.result, "result");
    const region = await canvas.region(got.page, id);
    if (region === null) return problem(404, "not-found", "the page has no region " + id);
    if (result.kind === "image" && region.image === undefined) return problem(400, "bad-request", "the region has no picture to keep; convert it with want image");
    const settings = await canvas.settings();
    const now = await canvas.setState(got.page, id, { state: "converted", result, by: "person" }, { hideStrokes: settings.ink.keep === "drop-after-convert" });
    if (now === null) return problem(404, "not-found", "the page has no region " + id);
    deps.onTextChanged?.();
    return json(200, { region: now });
  };

  const blob = async (path: string): Promise<Response> => {
    let key: string;
    try {
      key = decodeURIComponent(path.slice(API_BLOB.length));
    } catch {
      return problem(404, "not-found", "no picture has this key");
    }
    if (!isSha256Hex(key) || !(await canvas.hasBlob(key))) return problem(404, "not-found", "no picture has this key");
    const bytes = await deps.blobs.get(key);
    // Served only as what it was checked to be when it was stored.
    if (bytes === null || !checkPngBytes(bytes).ok) return problem(404, "not-found", "no picture has this key");
    return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: BLOB_HEADERS });
  };

  return {
    async inkStored() {
      return (await canvas.settings()).ink.keep !== "never-store";
    },
    async get(path, query) {
      if (path === API_SETTINGS) return json(200, await canvas.settings());
      if (path.startsWith(API_BLOB)) return blob(path);
      if (path !== API_CANVAS) return null;
      const page = query.get("page") ?? "";
      if (!isPageId(page)) return problem(400, "bad-request", "page must be a page id");
      return json(200, await canvas.get(page));
    },
    async put(path, raw) {
      if (path === API_SETTINGS) {
        const parsed = parse(raw);
        if (!parsed.ok || !isRecord(parsed.body) || !("patch" in parsed.body)) return problem(400, "bad-request", "send { patch }");
        const patch = parsed.body.patch;
        return guarded(async () => json(200, await canvas.patchSettings(readSettingsPatch(patch, "patch"))));
      }
      if (path !== API_CANVAS_REGION && path !== API_CANVAS_PORTAL && path !== API_CANVAS_VIEW) return null;
      const got = pageBody(raw);
      if (got instanceof Response) return got;
      const { body, page } = got;
      return guarded(async () => {
        if (path === API_CANVAS_REGION) return json(200, { region: await canvas.setRegion(page, readRegionShape(body.region, "region")) });
        if (path === API_CANVAS_PORTAL) return json(200, { portal: await canvas.setPortal(page, readPortalShape(body.portal, "portal")) });
        await canvas.setView(page, readView(body.view, "view"));
        return json(200, { ok: true });
      });
    },
    async post(path, raw) {
      const m = REGION_ACTION.exec(path);
      if (m === null) return null;
      const id = idFrom(m[1]!);
      if (id === null) return problem(404, "not-found", "no region has this id");
      return guarded(() => (m[2] === "convert" ? convert(id, raw) : setResult(id, raw)));
    },
    async delete(path, query) {
      const r = REGION_ID.exec(path);
      const p = PORTAL_ID.exec(path);
      if (r === null && p === null) return null;
      const id = idFrom((r ?? p)![1]!);
      const page = query.get("page") ?? "";
      if (!isPageId(page)) return problem(400, "bad-request", "page must be a page id");
      if (id === null) return problem(404, "not-found", "no such id");
      return guarded(async () => {
        const removed = r !== null ? await canvas.removeRegion(page, id) : await canvas.removePortal(page, id);
        if (removed && r !== null) deps.onTextChanged?.();
        return removed ? json(200, { ok: true }) : problem(404, "not-found", "the page has no " + (r !== null ? "region " : "portal ") + id);
      });
    },
  };
}
