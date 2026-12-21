/**
 * The page's server on the device, inside Zephium. The routes whose answers are the board (the
 * strokes, the canvas, the settings, the pages, the sections, the hand and the pictures) are
 * answered here from the host's log, folded by lara-delat's reducer exactly as the server folds
 * its own log; a write becomes log.append entries of the kinds /sync/push takes. So writing and
 * reading work with the Mac off, and the pages call the same paths as in Safari.
 *
 * Every other path (converting, readings, search, the course, the tutor, the reader's config...)
 * is the Mac's: answer() gives null and the call goes through appletHost.request. A conversion
 * first runs a sync round, so the section it names is on the Mac before it is asked for.
 *
 * Answers have the server's shapes and refusals (lara-server canvas-api.ts, sections-api.ts,
 * notebook.ts, hand-api.ts); the conversion itself and a correction's teaching of the reader stay
 * on the Mac.
 */
import { type StrokeJson, strokeFromJson, strokeToJson } from "linje";
import {
  canvasOf,
  ContractError,
  DEFAULT_SHOW,
  foldCanvas,
  foldHand,
  foldPagesOf,
  foldSections,
  foldSettings,
  foldStrokes,
  isPageId,
  isRecord,
  isSectionId,
  isSha256Hex,
  type Json,
  type LoggedEntry,
  orderBetween,
  readCanvasId,
  readPortalShape,
  readRegionResult,
  readRegionShape,
  readSettingsPatch,
  readView,
  type RegionResult,
  type Section,
} from "lara-delat";
import { type LogBoard, PayloadError } from "./log-board.ts";
import { ERASED_DAYS, erasedGroups, foldPageListOf, isPagePurged, OlderLaraError, PagePurgedError, PageRemovedError, pageRowsOf, ProjectPurgedError, removeUpto } from "lara-delat";
import { answerProjects, isProjectsRoute } from "./applet-projects.ts";
import { answerLibrary, isLibraryRoute } from "./applet-library.ts";

/** The blob part of appletHost. */
export interface ApiBlobs {
  put(data: Uint8Array): Promise<{ readonly hash: string; readonly size: number }>;
  get(hash: string): Promise<Uint8Array | null>;
}

export interface LocalApiDeps {
  readonly board: LogBoard;
  readonly blobs: ApiBlobs;
  /** A sync round before a call that needs the Mac to hold the board: true when the Mac answered. */
  readonly syncFirst?: () => Promise<boolean>;
  readonly newId?: () => string;
  /**
   * Hands a change kept in the log to the Mac as well, for what only the Mac does with it (a
   * correction with a reason teaches the reader). The body names the log entry's id, so the
   * server keeps one entry when the same change also arrives by sync. Best effort, never awaited.
   */
  readonly forward?: (method: string, path: string, body: string) => void;
}

export interface LocalApi {
  /** The answer from the board, or null when the path is the Mac's. Throws TypeError (as fetch does) when the Mac is needed and does not answer. */
  answer(method: string, path: string, body?: string): Promise<Response | null>;
}

/** linje's reading of a stroke, as the server compares strokes. */
export const readLinje = (outline: Json): StrokeJson => strokeToJson(strokeFromJson(outline));

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

const REGION_ID = /^\/api\/canvas\/region\/([^/]+)$/;
const REGION_ACTION = /^\/api\/canvas\/region\/([^/]+)\/(convert|result|check-steps|check-lean)$/;
const PORTAL_ID = /^\/api\/canvas\/portal\/([^/]+)$/;
const RENAME = /^\/api\/pages\/([^/]+)\/rename$/;
const PAGE_REMOVE = /^\/api\/pages\/([^/]+)\/remove$/;
// Recently deleted and Erased ink (lara-delat page-life.ts), as the server answers them.
const PAGE_RESTORE = /^\/api\/pages\/([^/]+)\/restore$/;
const PAGE_ERASED = /^\/api\/pages\/([^/]+)\/erased$/;
const PAGE_SHOW = /^\/api\/pages\/([^/]+)\/show$/;
/** Delete for good: only the Mac writes it (lara-delat purge.ts), so it goes to the Mac once it holds what this device wrote. */
const PAGE_PURGE = /^\/api\/pages\/([^/]+)\/purge$/;
const PROJECT_PURGE = /^\/api\/projects\/([^/]+)\/purge$/;
const HAND_FORMAT = "handstil.hand";
const TRAINER_FORMAT = "handstil.trainer";
const MAX_HAND_BYTES = 4 * 1024 * 1024;
const MAX_PROGRESS_BYTES = 8 * 1024 * 1024;

function parse(raw: string | undefined): { ok: true; body: unknown } | { ok: false } {
  try {
    return { ok: true, body: JSON.parse(raw ?? "") as unknown };
  } catch {
    return { ok: false };
  }
}

function idFrom(encoded: string): string | null {
  try {
    return readCanvasId(decodeURIComponent(encoded), "id");
  } catch {
    return null;
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The routes this file answers, by method and path (the query left out). */
export function isLocalRoute(method: string, path: string): boolean {
  const p = path.split("?")[0] ?? "";
  const m = method.toUpperCase();
  if (p === "/api/strokes" || p === "/api/canvas" || p === "/api/pages" || p === "/api/sections" || p === "/api/hand") return m === "GET" || ((p === "/api/pages" || p === "/api/sections") && m === "POST") || (p === "/api/hand" && m === "PUT");
  if (p === "/api/settings") return m === "GET" || m === "PUT";
  if (p === "/api/canvas/region" || p === "/api/canvas/portal" || p === "/api/canvas/view") return m === "PUT";
  if (REGION_ID.test(p) || PORTAL_ID.test(p)) return m === "DELETE";
  if (REGION_ACTION.exec(p)?.[2] === "result") return m === "POST";
  if (RENAME.test(p) || PAGE_REMOVE.test(p)) return m === "POST";
  if (PAGE_RESTORE.test(p) || PAGE_SHOW.test(p)) return m === "POST";
  if (PAGE_ERASED.test(p)) return m === "GET";
  if (p.startsWith("/api/sections/")) return m === "POST" || m === "DELETE";
  if (p.startsWith("/api/blob/")) return m === "GET";
  if (isProjectsRoute(m, p)) return true;
  // The Library (applet-library.ts): previews, pins and a page's copy.
  if (isLibraryRoute(m, p)) return true;
  return false;
}

export function createLocalApi(deps: LocalApiDeps): LocalApi {
  const { board } = deps;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const entries = async (): Promise<readonly LoggedEntry[]> => {
    await board.open();
    return board.entries();
  };
  const ofPage = async (page: string): Promise<LoggedEntry[]> => (await entries()).filter(({ entry }) => {
    const p = entry.payload;
    return isRecord(p) && p.page === page;
  });
  const append = (kind: string, payload: Record<string, unknown>): Promise<LoggedEntry> => board.append(kind, { v: 1, ...payload } as Json);
  const canvas = async (page: string) => foldCanvas(await ofPage(page), page);

  /** A refusal of the payload is the server's 400; anything else goes up. */
  const guarded = async (work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof PageRemovedError) return problem(409, "page-removed", e.message);
      if (e instanceof PagePurgedError) return problem(409, "page-purged", e.message);
      if (e instanceof ProjectPurgedError) return problem(409, "project-purged", e.message);
      if (e instanceof OlderLaraError) return problem(409, "older", e.message);
      if (e instanceof PayloadError || e instanceof ContractError) return problem(400, "bad-request", e.message);
      throw e;
    }
  };

  const pageBody = (raw: string | undefined): { body: Record<string, unknown>; page: string } | Response => {
    const parsed = parse(raw);
    if (!parsed.ok || !isRecord(parsed.body)) return problem(400, "bad-request", "send a JSON object");
    if (!isPageId(parsed.body.page)) return problem(400, "bad-request", "page must be a page id");
    return { body: parsed.body, page: parsed.body.page };
  };

  const setResult = async (id: string, path: string, raw: string | undefined): Promise<Response> => {
    const got = pageBody(raw);
    if (got instanceof Response) return got;
    let result: RegionResult = readRegionResult(got.body.result, "result");
    const region = (await canvas(got.page)).regions.find((r) => r.id === id);
    if (region === undefined) return problem(404, "not-found", "the page has no region " + id);
    if (result.kind === "image" && region.image === undefined) return problem(400, "bad-request", "the region has no picture to keep; convert it with want image");
    if (result.steps !== undefined && result.latex !== region.result?.latex) {
      const { steps: _dropped, ...rest } = result;
      result = rest;
    }
    const kept = await append("canvas.region.state", { page: got.page, region: id, state: "converted", result: result as unknown as Json, by: "person" });
    if (got.body.reason !== undefined) deps.forward?.("POST", path, JSON.stringify({ ...got.body, entry: kept.entry.id }));
    const now = (await canvas(got.page)).regions.find((r) => r.id === id);
    return now === undefined ? problem(404, "not-found", "the page has no region " + id) : json(200, { region: now });
  };

  const sectionsOf = async (page: string) => foldSections(await ofPage(page), page, readLinje);

  /** The entry that writes the implicit section down as a real one, before a change to it. */
  const writeImplicit = async (s: Section): Promise<void> => {
    await append("section.add", { page: s.page, section: s.id, order: s.order, kind: "ink", ink: s.ink as unknown as Json, show: s.show as unknown as Json });
  };

  const addSection = async (page: string, input: unknown): Promise<Response> => {
    if (!isRecord(input)) return problem(400, "bad-request", "section must be an object");
    const { id: given, order: givenOrder, show, ...content } = input;
    if (given !== undefined && !isSectionId(given)) return problem(400, "bad-request", "section.id must be 1 to 128 of A-Z, a-z, 0-9, '.', '_' and '-'");
    for (const k of Object.keys(content)) if (k !== "kind" && k !== "ink" && k !== "text" && k !== "explainer") return problem(400, "bad-request", "section has an unknown key " + k);
    const id = (given as string | undefined) ?? newId();
    const before = await sectionsOf(page);
    if (before.used.has(id) || before.sections.some((s) => s.id === id)) return problem(409, "exists", "the page already has a section " + id);
    const order = (givenOrder as string | undefined) ?? orderBetween(before.sections.at(-1)?.order ?? null, null);
    const implicit = before.sections.find((s) => s.implicit);
    if (implicit) await writeImplicit(implicit);
    await append("section.add", { page, section: id, order, ...content, show: (show ?? DEFAULT_SHOW) as Json });
    const found = (await sectionsOf(page)).sections.find((s) => s.id === id);
    return found ? json(200, { section: found }) : problem(500, "server", "the section just written is not on the board");
  };

  const setSection = async (page: string, id: string, patch: unknown): Promise<Response> => {
    if (!isRecord(patch)) return problem(400, "bad-request", "patch must be an object");
    const current = (await sectionsOf(page)).sections.find((s) => s.id === id);
    if (!current) return problem(404, "not-found", "the page has no section " + id);
    const { kind: patchKind, ...fields } = patch;
    const key = (["ink", "text", "explainer"] as const).find((k) => fields[k] !== undefined);
    if ((patchKind !== undefined && patchKind !== current.kind) || (key !== undefined && key !== current.kind)) return problem(400, "bad-request", "a section keeps its kind: this one is " + current.kind);
    if (current.implicit) await writeImplicit(current);
    await append("section.set", { ...fields, page, section: id });
    const now = (await sectionsOf(page)).sections.find((s) => s.id === id);
    return now ? json(200, { section: now }) : problem(404, "not-found", "the page has no section " + id);
  };

  const removeSection = async (page: string, id: string): Promise<Response> => {
    if (!isPageId(page)) return problem(400, "bad-request", "page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
    const current = (await sectionsOf(page)).sections.find((s) => s.id === id);
    if (!current) return problem(404, "not-found", "the page has no section " + id);
    if (current.implicit) await writeImplicit(current);
    await append("section.remove", { page, section: id });
    return json(200, { removed: true });
  };

  /** A title as the server takes it (lara-server pages.ts checkTitle); a string is a refusal. */
  const title = (value: unknown): string | { refused: string } => {
    if (typeof value !== "string") return { refused: "title must be text" };
    const t = value.trim();
    if (t.length > 200) return { refused: "a title is at most 200 characters" };
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (c < 32 || c === 127) return { refused: "a title has no control characters" };
    }
    return t;
  };

  const getHand = async (): Promise<Response> => {
    const save = foldHand(await entries());
    if (save === null) return json(200, { hand: null, progress: null });
    const read = async (hash: string, format: string): Promise<Record<string, unknown> | null | "missing"> => {
      const bytes = await deps.blobs.get(hash);
      if (bytes === null) return "missing";
      const doc = JSON.parse(decoder.decode(bytes)) as unknown;
      return isRecord(doc) && doc.format === format ? doc : null;
    };
    try {
      const hand = await read(save.hand, HAND_FORMAT);
      const progress = save.progress !== undefined ? await read(save.progress, TRAINER_FORMAT) : null;
      // Bytes not here yet and the Mac not reached: the hand cannot be read now.
      if (hand === "missing" || progress === "missing") return problem(503, "not-here", "the saved hand is on the Mac and has not reached this device yet");
      if (hand === null) return problem(500, "store", "the saved hand is not a hand handstil reads");
      const apart = progress === null ? null : Object.fromEntries(Object.entries(progress).filter(([k]) => k !== "hand"));
      return json(200, { hand, progress: apart });
    } catch {
      return problem(500, "store", "the saved hand does not read");
    }
  };

  const putHand = async (raw: string | undefined): Promise<Response> => {
    const parsed = parse(raw);
    if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
    const body = parsed.body;
    if (!isRecord(body) || !("hand" in body)) return problem(400, "bad-request", "send { hand, progress? }");
    if (!isRecord(body.hand) || body.hand.format !== HAND_FORMAT) return problem(422, "bad-hand", "hand must be a hand of the format " + HAND_FORMAT);
    const handBytes = encoder.encode(JSON.stringify(body.hand));
    if (handBytes.length > MAX_HAND_BYTES) return problem(413, "too-large", "the hand is larger than 4 MiB");
    let progressBytes: Uint8Array | null = null;
    if (body.progress !== undefined) {
      if (!isRecord(body.progress)) return problem(422, "bad-hand", "progress must be a JSON object");
      // Kept apart from the hand, as the server keeps it (handstil's splitProgress form).
      const apart = Object.fromEntries(Object.entries(body.progress).filter(([k]) => k !== "hand"));
      progressBytes = encoder.encode(JSON.stringify(apart));
      if (progressBytes.length > MAX_PROGRESS_BYTES) return problem(413, "too-large", "the progress is larger than 8 MiB");
    }
    const h = await deps.blobs.put(handBytes);
    const p = progressBytes === null ? null : await deps.blobs.put(progressBytes);
    await append("hand.save", { hand: h.hash, handBytes: h.size, ...(p !== null ? { progress: p.hash, progressBytes: p.size } : {}) });
    return json(200, { ok: true });
  };

  const blob = async (path: string): Promise<Response> => {
    let key: string;
    try {
      key = decodeURIComponent(path.slice("/api/blob/".length));
    } catch {
      return problem(404, "not-found", "no picture has this key");
    }
    if (!isSha256Hex(key)) return problem(404, "not-found", "no picture has this key");
    const bytes = await deps.blobs.get(key);
    if (bytes === null) return problem(404, "not-found", "no picture has this key");
    return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  };

  return {
    async answer(methodIn, fullPath, raw) {
      const method = methodIn.toUpperCase();
      const [path = "", search = ""] = fullPath.split("?", 2);
      const query = new URLSearchParams(search);
      const action = REGION_ACTION.exec(path);
      if (action !== null && action[2] !== "result" && method === "POST") {
        // The Mac converts and checks: it must hold the section first.
        if (deps.syncFirst !== undefined && !(await deps.syncFirst())) throw new TypeError("the applet's server cannot be reached; check that Tailscale is on");
        return null;
      }
      if ((PAGE_PURGE.test(path) || PROJECT_PURGE.test(path)) && method === "POST") {
        // Only the Mac deletes for good, and only what it holds as deleted: this device's delete goes there first.
        if (deps.syncFirst !== undefined && !(await deps.syncFirst())) throw new TypeError("the applet's server cannot be reached; check that Tailscale is on");
        return null;
      }
      if (!isLocalRoute(method, path)) return null;
      return guarded(async () => {
        // Projects (pärm): folded from the host log, written as pärm entries (applet-projects.ts).
        const projects = await answerProjects({ entries, append: (kind, payload) => board.append(kind, payload), cursor: () => "local." + board.cursor }, method, path, raw);
        if (projects !== null) return projects;
        // The Library (applet-library.ts): previews and pins from the host log and blobs, and a page's copy.
        const library = await answerLibrary({ entries, append: (kind, payload) => board.append(kind, payload), blobs: deps.blobs, newId }, method, path, raw);
        if (library !== null) return library;
        if (method === "GET") {
          if (path.startsWith("/api/blob/")) return blob(path);
          if (path === "/api/settings") return json(200, foldSettings(await entries()));
          if (path === "/api/pages") return json(200, foldPageListOf(await entries()));
          const erased = PAGE_ERASED.exec(path);
          if (erased) {
            const id = erased[1]!;
            if (!isPageId(id)) return problem(404, "not-found", "no page has this id");
            return json(200, { page: id, erased: erasedGroups(pageRowsOf(await entries()), id, Date.now() - ERASED_DAYS * 24 * 60 * 60 * 1000) });
          }
          if (path === "/api/hand") return getHand();
          const page = query.get("page") ?? "";
          if (!isPageId(page)) return problem(400, "bad-request", "page must be a page id");
          if (path === "/api/canvas") return json(200, canvasOf(await canvas(page)));
          if (path === "/api/sections") return json(200, { page, sections: (await sectionsOf(page)).sections });
          // /api/strokes: the whole page every time; the cursor names how far this device's log was read.
          const f = foldStrokes(await ofPage(page), page, readLinje);
          return json(200, { page, strokes: f.strokes, hidden: f.hidden, cursor: "local." + board.cursor });
        }
        if (method === "PUT") {
          if (path === "/api/hand") return putHand(raw);
          if (path === "/api/settings") {
            const parsed = parse(raw);
            if (!parsed.ok || !isRecord(parsed.body) || !("patch" in parsed.body)) return problem(400, "bad-request", "send { patch }");
            const patch = readSettingsPatch(parsed.body.patch, "patch");
            await append("settings.set", { patch: patch as unknown as Json });
            return json(200, foldSettings(await entries()));
          }
          const got = pageBody(raw);
          if (got instanceof Response) return got;
          const { body, page } = got;
          if (path === "/api/canvas/region") {
            const shape = readRegionShape(body.region, "region");
            const before = await canvas(page);
            if (before.usedRegions.has(shape.id) && !before.regions.some((r) => r.id === shape.id)) return problem(409, "removed", "the region " + shape.id + " was removed; a removed id is not used again");
            await append("canvas.region.set", { page, region: shape as unknown as Json });
            return json(200, { region: (await canvas(page)).regions.find((r) => r.id === shape.id) });
          }
          if (path === "/api/canvas/portal") {
            const shape = readPortalShape(body.portal, "portal");
            const before = await canvas(page);
            if (before.usedPortals.has(shape.id) && !before.portals.some((p) => p.id === shape.id)) return problem(409, "removed", "the portal " + shape.id + " was removed; a removed id is not used again");
            await append("canvas.portal.set", { page, portal: shape as unknown as Json });
            return json(200, { portal: (await canvas(page)).portals.find((p) => p.id === shape.id) });
          }
          await append("canvas.view.set", { page, view: readView(body.view, "view") as unknown as Json });
          return json(200, { ok: true });
        }
        if (method === "DELETE") {
          if (path.startsWith("/api/sections/")) {
            const id = decodeURIComponent(path.slice("/api/sections/".length));
            if (!isSectionId(id)) return problem(404, "not-found", "no section has this id");
            return removeSection(query.get("page") ?? "", id);
          }
          const r = REGION_ID.exec(path);
          const p = PORTAL_ID.exec(path);
          const id = idFrom((r ?? p)![1]!);
          const page = query.get("page") ?? "";
          if (!isPageId(page)) return problem(400, "bad-request", "page must be a page id");
          if (id === null) return problem(404, "not-found", "no such id");
          const c = await canvas(page);
          const live = r !== null ? c.regions.some((x) => x.id === id) : c.portals.some((x) => x.id === id);
          if (!live) return problem(404, "not-found", "the page has no " + (r !== null ? "region " : "portal ") + id);
          if (r !== null) await append("canvas.region.remove", { page, region: id });
          else await append("canvas.portal.remove", { page, portal: id });
          return json(200, { ok: true });
        }
        // POST
        if (action !== null) {
          const id = idFrom(action[1]!);
          return id === null ? problem(404, "not-found", "no region has this id") : setResult(id, path, raw);
        }
        const parsed = parse(raw);
        // Remove and restore read no body: one sent without a body is answered as the Mac's server answers it.
        if (!parsed.ok && !PAGE_REMOVE.test(path) && !PAGE_RESTORE.test(path)) return problem(400, "bad-request", "the body is not JSON");
        const body = parsed.ok ? parsed.body : undefined;
        if (path === "/api/pages") {
          if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
          const t = body.title === undefined ? "Untitled" : title(body.title);
          if (typeof t !== "string") return problem(400, "bad-request", t.refused);
          const id = newId().toLowerCase();
          await append("page.create", { page: id, title: t || "Untitled" });
          return json(200, { page: foldPagesOf(await entries()).find((x) => x.id === id) });
        }
        const removed = PAGE_REMOVE.exec(path);
        if (removed) {
          const id = removed[1]!;
          if (!isPageId(id) || !foldPagesOf(await entries()).some((x) => x.id === id)) return problem(404, "not-found", "no page has this id");
          // upto: the writes on the page this device has seen; another device's write it has not seen keeps the page.
          await append("page.remove", { page: id, upto: removeUpto(pageRowsOf(await entries()), id) });
          return json(200, { ok: true });
        }
        const restored = PAGE_RESTORE.exec(path);
        if (restored) {
          const id = restored[1]!;
          if (isPageId(id) && isPagePurged(pageRowsOf(await entries()), id)) throw new PagePurgedError(id);
          if (!isPageId(id) || !foldPageListOf(await entries()).removed.some((x) => x.id === id)) return problem(404, "not-found", "no deleted page has this id");
          await append("page.restore", { page: id });
          return json(200, { ok: true });
        }
        const shown = PAGE_SHOW.exec(path);
        if (shown) {
          const id = shown[1]!;
          if (!isPageId(id)) return problem(404, "not-found", "no page has this id");
          const ids = isRecord(body) ? body.ids : undefined;
          if (!Array.isArray(ids) || ids.length === 0 || ids.length > 10_000 || !ids.every((x) => typeof x === "string" && x.length >= 1 && x.length <= 128)) return problem(400, "bad-request", "ids must be 1 to 10000 stroke ids");
          await append("stroke.show", { page: id, ids: ids as string[] });
          return json(200, { shown: ids.length });
        }
        const rename = RENAME.exec(path);
        if (rename) {
          if (!isRecord(body)) return problem(400, "bad-request", "send a JSON object");
          const id = rename[1]!;
          if (!isPageId(id)) return problem(404, "not-found", "no page has this id");
          const t = title(body.title);
          if (typeof t !== "string") return problem(400, "bad-request", t.refused);
          if (t === "") return problem(400, "bad-request", "a title is at least one character");
          if (!foldPagesOf(await entries()).some((x) => x.id === id)) return problem(404, "not-found", "no page has this id");
          await append("page.rename", { page: id, title: t });
          return json(200, { page: foldPagesOf(await entries()).find((x) => x.id === id) });
        }
        if (path === "/api/sections") {
          if (!isRecord(body) || !("section" in body)) return problem(400, "bad-request", "send { page, section }");
          if (!isPageId(body.page)) return problem(400, "bad-request", "page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
          return addSection(body.page, body.section);
        }
        const id = decodeURIComponent(path.slice("/api/sections/".length));
        if (!isSectionId(id)) return problem(404, "not-found", "no section has this id");
        if (!isRecord(body) || !("patch" in body)) return problem(400, "bad-request", "send { page, patch }");
        if (!isPageId(body.page)) return problem(400, "bad-request", "page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
        return setSection(body.page, id, body.patch);
      });
    },
  };
}
