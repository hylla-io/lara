/**
 * The Library inside ro (an applet page): GET /api/library, PUT /api/library/thumb, GET
 * /api/library/thumb/<sha256>, POST /api/library/pin and POST /api/pages/<id>/duplicate answered
 * from the host's log and blobs, as lara-server's library.ts answers them from its own. A write is
 * log.append of a library kind (or of the copy's entries) and reaches the Mac by the usual sync; a
 * preview's bytes are a host blob, synced as blobs are. So the Library works with the Mac off.
 */
import { duplicatePlan, foldLibrary, foldPagesOf, isLibraryKind, isPageId, type Json, KIND_LIBRARY_PIN, KIND_LIBRARY_THUMB, libraryReply, type LoggedEntry, MAX_THUMB_BYTES, MAX_THUMB_SIDE } from "lara-delat";

export const API_LIBRARY = "/api/library";
export const API_LIBRARY_THUMB = "/api/library/thumb";
export const API_LIBRARY_PIN = "/api/library/pin";
const THUMB_BYTES = /^\/api\/library\/thumb\/([0-9a-f]{64})$/;
const DUPLICATE = /^\/api\/pages\/([^/]+)\/duplicate$/;
const PAPER = /^(auto|#[0-9a-f]{6})$/;
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isLibraryRoute(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (path === API_LIBRARY) return m === "GET";
  if (path === API_LIBRARY_THUMB) return m === "PUT";
  if (path === API_LIBRARY_PIN) return m === "POST";
  if (THUMB_BYTES.test(path)) return m === "GET";
  return DUPLICATE.test(path) && m === "POST";
}

export interface AppletLibraryDeps {
  readonly entries: () => Promise<readonly LoggedEntry[]>;
  readonly append: (kind: string, payload: Json) => Promise<LoggedEntry>;
  readonly blobs: { put(data: Uint8Array): Promise<{ readonly hash: string; readonly size: number }>; get(hash: string): Promise<Uint8Array | null> };
  readonly newId: () => string;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A PNG's size from its header; null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 33 || !SIGNATURE.every((v, i) => bytes[i] === v)) return null;
  const tag = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (tag !== "IHDR") return null;
  const be = (at: number): number => ((bytes[at]! << 24) >>> 0) + (bytes[at + 1]! << 16) + (bytes[at + 2]! << 8) + bytes[at + 3]!;
  return { width: be(16), height: be(20) };
}

function fromBase64(text: string): Uint8Array | null {
  try {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function body(raw: string | undefined): Record<string, unknown> | Response {
  try {
    const b = JSON.parse(raw === undefined || raw === "" ? "{}" : raw) as unknown;
    return isRecord(b) ? b : refuse(400, "bad-request", "send a JSON object");
  } catch {
    return refuse(400, "bad-request", "the body is not JSON");
  }
}

export async function answerLibrary(deps: AppletLibraryDeps, method: string, path: string, raw: string | undefined): Promise<Response | null> {
  if (!isLibraryRoute(method, path)) return null;
  const view = async () => foldLibrary((await deps.entries()).filter((e) => isLibraryKind(e.entry.kind)));
  const known = async (page: string): Promise<boolean> => foldPagesOf(await deps.entries()).some((p) => p.id === page);
  if (path === API_LIBRARY) return json(200, libraryReply(await view()));
  const thumb = THUMB_BYTES.exec(path);
  if (thumb !== null) {
    const bytes = await deps.blobs.get(thumb[1]!).catch(() => null);
    if (bytes === null || pngSize(bytes) === null) return refuse(404, "not-found", "no preview has this key");
    return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  }
  const b = body(raw);
  if (b instanceof Response) return b;
  if (path === API_LIBRARY_THUMB) {
    if (!isPageId(b.of)) return refuse(400, "bad-request", "of must be a page id");
    if (typeof b.paper !== "string" || !PAPER.test(b.paper)) return refuse(400, "bad-request", 'paper must be "auto" or a colour as #rrggbb');
    const bytes = typeof b.png === "string" ? fromBase64(b.png) : null;
    if (bytes === null) return refuse(400, "bad-request", "png must be a PNG as base64");
    if (bytes.length > MAX_THUMB_BYTES) return refuse(413, "too-large", "a preview is at most " + MAX_THUMB_BYTES + " bytes");
    const size = pngSize(bytes);
    if (size === null) return refuse(400, "bad-request", "the picture is not a PNG");
    if (size.width < 1 || size.height < 1 || size.width > MAX_THUMB_SIDE || size.height > MAX_THUMB_SIDE) return refuse(400, "bad-request", "a preview is at most " + MAX_THUMB_SIDE + " pixels a side");
    if (typeof b.strokes !== "number" || !Number.isInteger(b.strokes) || b.strokes < 0 || b.strokes > 10_000_000) return refuse(400, "bad-request", "strokes must be the page's count of strokes");
    if (!(await known(b.of))) return refuse(404, "not-found", "no page has this id");
    const before = (await view()).thumbs.get(b.of);
    const kept = await deps.blobs.put(bytes);
    if (before?.blob !== kept.hash || before.paper !== b.paper || before.strokes !== b.strokes) {
      await deps.append(KIND_LIBRARY_THUMB, { v: 1, of: b.of, blob: kept.hash, bytes: bytes.length, width: size.width, height: size.height, paper: b.paper, strokes: b.strokes });
    }
    return json(200, { thumb: (await view()).thumbs.get(b.of) ?? null });
  }
  if (path === API_LIBRARY_PIN) {
    if (!isPageId(b.of)) return refuse(400, "bad-request", "of must be a page id");
    if (typeof b.pinned !== "boolean") return refuse(400, "bad-request", "pinned must be true or false");
    if (!(await known(b.of))) return refuse(404, "not-found", "no page has this id");
    await deps.append(KIND_LIBRARY_PIN, { v: 1, of: b.of, pinned: b.pinned });
    return json(200, libraryReply(await view()));
  }
  // POST /api/pages/<id>/duplicate
  const id = decodeURIComponent(DUPLICATE.exec(path)![1]!);
  const all = await deps.entries();
  const source = isPageId(id) ? foldPagesOf(all).find((p) => p.id === id) : undefined;
  if (source === undefined) return refuse(404, "not-found", "no page has this id");
  if (b.title !== undefined && (typeof b.title !== "string" || b.title.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(b.title))) return refuse(400, "bad-request", "title must be one line of at most 200 characters");
  const title = typeof b.title === "string" && b.title.trim() !== "" ? b.title.trim() : (source.title + " copy").slice(0, 200);
  const to = deps.newId().toLowerCase();
  const ofPage = all.filter(({ entry }) => isRecord(entry.payload) && entry.payload.page === id);
  for (const p of duplicatePlan(ofPage, id, to, title, deps.newId)) await deps.append(p.kind, p.payload);
  const made = foldPagesOf(await deps.entries()).find((p) => p.id === to);
  return made === undefined ? refuse(500, "server", "the copy is not in the list") : json(200, { page: made });
}
