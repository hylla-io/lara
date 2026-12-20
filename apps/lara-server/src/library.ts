/**
 * The Library's routes (CONTRACT.md, "Library"): what the home of Lära needs beside the pages and
 * the projects. Each page's preview picture and its pin are entries of the change log
 * (lara-delat library.ts), so they sync to every device as any entry does; a preview's bytes are a
 * blob beside the log, synced as blobs are.
 *
 * - GET /api/library: { v: 1, thumbs: { <page>: { blob, bytes, width, height, paper, time } }, pins: [page] }
 * - PUT /api/library/thumb { of, png, paper, strokes }: a PNG of at most 64 KB as base64; kept as a blob and
 *   named by one library.thumb entry; the same picture again writes nothing.
 * - GET /api/library/thumb/<sha256>: the bytes of a preview some entry names (content-addressed, so
 *   cached for good).
 * - POST /api/library/pin { of, pinned }.
 * - POST /api/pages/<id>/duplicate { title? }: a new page holding a copy of the page (lara-delat duplicatePlan).
 */
import { cursorAt, duplicatePlan, type Entry, foldLibrary, isLibraryKind, isPageId, type Json, KIND_LIBRARY_PIN, KIND_LIBRARY_THUMB, libraryReply, MAX_THUMB_BYTES, MAX_THUMB_SIDE, sha256Hex } from "lara-delat";
import type { BlobStore } from "./blobs.ts";
import type { ChangeLog } from "./changelog.ts";
import { checkTitle, PageInputError, type PageStore } from "./pages.ts";
import { checkPngBytes } from "./png.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export const API_LIBRARY = "/api/library";
export const API_LIBRARY_THUMB = "/api/library/thumb";
export const API_LIBRARY_PIN = "/api/library/pin";
const THUMB_BYTES = /^\/api\/library\/thumb\/([0-9a-f]{64})$/;
const DUPLICATE = /^\/api\/pages\/([^/]+)\/duplicate$/;
/** A body: a 64 KB picture as base64 and a few words. */
export const MAX_LIBRARY_BODY = 128 * 1024;

export const isLibraryPath = (path: string): boolean => path === API_LIBRARY || path.startsWith(API_LIBRARY + "/");
export const isDuplicatePath = (path: string): boolean => DUPLICATE.test(path);
export function libraryMethods(path: string): readonly string[] {
  if (path === API_LIBRARY_THUMB) return ["PUT"];
  if (path === API_LIBRARY_PIN) return ["POST"];
  return ["GET"];
}

export interface LibraryDeps {
  readonly log: Pick<ChangeLog, "select" | "appendLocal" | "entriesOfPage">;
  readonly blobs: Pick<BlobStore, "put" | "get">;
  readonly pages: Pick<PageStore, "list">;
  readonly now: () => number;
  readonly newId: () => string;
}

export interface LibraryRoute {
  get(path: string): Promise<Response | null>;
  put(path: string, raw: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const PAPER = /^(auto|#[0-9a-f]{6})$/;
const PICTURE_HEADERS = {
  "Content-Type": "image/png",
  // Named by its own hash: the same address never holds other bytes.
  "Cache-Control": "private, max-age=31536000, immutable",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Content-Disposition": "inline",
};

function readBody(raw: string): Record<string, unknown> | Response {
  try {
    const body = JSON.parse(raw) as unknown;
    return isRecord(body) ? body : refuse(400, "bad-request", "send a JSON object");
  } catch {
    return refuse(400, "bad-request", "the body is not JSON");
  }
}

export function createLibraryRoute(deps: LibraryDeps): LibraryRoute {
  const view = async () => foldLibrary(await deps.log.select((row) => isLibraryKind(row.kind)));
  const append = (kind: string, payload: Record<string, Json>) =>
    deps.log.appendLocal((turn) => [{ id: deps.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: deps.now(), kind, payload: { v: 1, ...payload, meta: { seen: cursorAt(turn.head) } } } as Entry]);
  const known = async (page: string): Promise<boolean> => (await deps.pages.list()).some((p) => p.id === page);

  const putThumb = async (raw: string): Promise<Response> => {
    const body = readBody(raw);
    if (body instanceof Response) return body;
    for (const k of Object.keys(body)) if (!["of", "png", "paper", "strokes"].includes(k)) return refuse(400, "bad-request", "unknown field " + k);
    if (!isPageId(body.of)) return refuse(400, "bad-request", "of must be a page id");
    if (typeof body.paper !== "string" || !PAPER.test(body.paper)) return refuse(400, "bad-request", 'paper must be "auto" or a colour as #rrggbb');
    if (typeof body.strokes !== "number" || !Number.isInteger(body.strokes) || body.strokes < 0 || body.strokes > 10_000_000) return refuse(400, "bad-request", "strokes must be the page's count of strokes");
    if (typeof body.png !== "string" || body.png.length % 4 !== 0 || !BASE64.test(body.png)) return refuse(400, "bad-request", "png must be a PNG as base64");
    const bytes = new Uint8Array(Buffer.from(body.png, "base64"));
    if (bytes.length > MAX_THUMB_BYTES) return refuse(413, "too-large", "a preview is at most " + MAX_THUMB_BYTES + " bytes");
    const png = checkPngBytes(bytes);
    if (!png.ok) return refuse(400, "bad-request", png.message);
    if (png.width > MAX_THUMB_SIDE || png.height > MAX_THUMB_SIDE) return refuse(400, "bad-request", "a preview is at most " + MAX_THUMB_SIDE + " pixels a side");
    if (!(await known(body.of))) return refuse(404, "not-found", "no page has this id");
    const blob = await sha256Hex(bytes);
    const before = (await view()).thumbs.get(body.of);
    if (before?.blob !== blob || before.paper !== body.paper || before.strokes !== body.strokes) {
      await deps.blobs.put(blob, bytes);
      await append(KIND_LIBRARY_THUMB, { of: body.of, blob, bytes: bytes.length, width: png.width, height: png.height, paper: body.paper, strokes: body.strokes });
    }
    return json(200, { thumb: (await view()).thumbs.get(body.of) ?? null });
  };

  const pin = async (raw: string): Promise<Response> => {
    const body = readBody(raw);
    if (body instanceof Response) return body;
    for (const k of Object.keys(body)) if (!["of", "pinned"].includes(k)) return refuse(400, "bad-request", "unknown field " + k);
    if (!isPageId(body.of)) return refuse(400, "bad-request", "of must be a page id");
    if (typeof body.pinned !== "boolean") return refuse(400, "bad-request", "pinned must be true or false");
    if (!(await known(body.of))) return refuse(404, "not-found", "no page has this id");
    await append(KIND_LIBRARY_PIN, { of: body.of, pinned: body.pinned });
    return json(200, libraryReply(await view()));
  };

  const duplicate = async (id: string, raw: string): Promise<Response> => {
    const body = readBody(raw === "" ? "{}" : raw);
    if (body instanceof Response) return body;
    const source = isPageId(id) ? (await deps.pages.list()).find((p) => p.id === id) : undefined;
    if (source === undefined) return refuse(404, "not-found", "no page has this id");
    let title: string;
    try {
      title = body.title === undefined ? (source.title + " copy").slice(0, 200) : checkTitle(body.title);
    } catch (e) {
      if (e instanceof PageInputError) return refuse(400, "bad-request", e.message);
      throw e;
    }
    const to = deps.newId().toLowerCase();
    const plan = duplicatePlan(await deps.log.entriesOfPage(id), id, to, title || source.title, deps.newId);
    const time = deps.now();
    await deps.log.appendLocal((turn) =>
      plan.map((p) => ({ id: deps.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time, kind: p.kind, payload: { ...(p.payload as Record<string, Json>), meta: { seen: cursorAt(turn.head) } } }) as Entry),
    );
    const made = (await deps.pages.list()).find((p) => p.id === to);
    return made === undefined ? refuse(500, "server", "the copy is not in the list") : json(200, { page: made });
  };

  return {
    async get(path) {
      if (path === API_LIBRARY) return json(200, libraryReply(await view()));
      const m = THUMB_BYTES.exec(path);
      if (m === null) return isLibraryPath(path) ? refuse(404, "not-found", "not found") : null;
      const key = m[1]!;
      const named = [...(await view()).thumbs.values()].some((t) => t.blob === key) || (await deps.log.select((row) => row.kind === KIND_LIBRARY_THUMB)).some((e) => (e.entry.payload as { blob?: unknown }).blob === key);
      const bytes = named ? await deps.blobs.get(key) : null;
      if (bytes === null || !checkPngBytes(bytes).ok) return refuse(404, "not-found", "no preview has this key");
      return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: PICTURE_HEADERS });
    },
    async put(path, raw) {
      if (path !== API_LIBRARY_THUMB) return null;
      return putThumb(raw);
    },
    async post(path, raw) {
      if (path === API_LIBRARY_PIN) return pin(raw);
      const d = DUPLICATE.exec(path);
      if (d !== null) return duplicate(decodeURIComponent(d[1]!), raw);
      return null;
    },
  };
}
