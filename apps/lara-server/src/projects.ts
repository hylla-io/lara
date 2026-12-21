/**
 * Projects (pärm) over HTTP, as pärm's docs/api.md proposes and CONTRACT.md ("Projects") lists:
 *
 * - GET /api/projects: the whole log folded by pärm, with every known item's project and each
 *   project's counts. The counts are what the page cannot fold alone: the server knows every page
 *   (the change log), every kept explainer and the place it was made at, and every tutor talk.
 * - POST /api/projects/entry: one { v: 1, kind, payload }, checked by readParm and admit, appended
 *   to the change log as device mac-page with meta.seen set to the cursor the view was folded at.
 *
 * pärm entries are ordinary entries of the change log: a device inside Zephium appends the same
 * entries to its host log and they arrive by sync (sync.ts checks them with pärm's reader).
 */
import { admit, isParmKind, type ParmChange, ParmError, readParm } from "parm";
import { cursorAt, type Json, KIND_PROJECT_PURGE, type PageSummary, type ProjectItem, projectOwner, projectsReply } from "lara-delat";
import { foldProjects } from "lara-delat";
import { parseTutorState, placeKey, type Where } from "lara-larare";
import type { ChangeLog } from "./changelog.ts";
import { formatMark } from "./format-mark.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export const API_PROJECTS = "/api/projects";
export const API_PROJECTS_ENTRY = "/api/projects/entry";
/** One pärm entry is far under 4 KB; the body may be at most this. */
export const MAX_PROJECT_BODY = 16 * 1024;
/** The longest item id pärm takes (MAX_ITEM_ID): a tutor talk named by a longer place is not counted. */
const MAX_ITEM_ID = 128;
/** A tutor talk asked nowhere in particular. */
export const TALK_ANYWHERE = "anywhere";

/** POST /api/projects/<id>/purge: a removed project deleted for good (lara-delat purge.ts); only the Mac writes it. */
const PROJECT_PURGE = /^\/api\/projects\/([^/]+)\/purge$/;
export const isProjectsPath = (path: string): boolean => path === API_PROJECTS || path === API_PROJECTS_ENTRY || PROJECT_PURGE.test(path);
export const projectsMethods = (path: string): readonly string[] => (path === API_PROJECTS ? ["GET"] : ["POST"]);

/** A course track as far as projects need it: which units, concepts and problems it holds. */
export interface TrackOutline {
  readonly id: string;
  readonly units: readonly { readonly id: string; readonly concepts: readonly string[]; readonly problems: readonly string[] }[];
}

/** The track a place of the course is in: the first track holding it; null for a note or nowhere. */
export function trackOf(where: Where | undefined, tracks: readonly TrackOutline[]): string | null {
  if (where === undefined) return null;
  for (const t of tracks) {
    for (const u of t.units) {
      if (where.kind === "concept" && u.concepts.includes(where.conceptId)) return t.id;
      if (where.kind === "problem" && u.problems.includes(where.problemId)) return t.id;
      if (where.kind === "unit" && u.id === where.unitId) return t.id;
    }
  }
  return null;
}

/** The tutor talks of a saved session: one per place a question was asked at, named by the place's key. */
export function tutorTalks(saved: unknown, tracks: readonly TrackOutline[]): ProjectItem[] {
  const read = parseTutorState(saved, "me");
  if (!read.ok) return [];
  const out = new Map<string, ProjectItem>();
  for (const turn of read.state.turns) {
    const key = placeKey(turn.where);
    const id = key === "" ? TALK_ANYWHERE : key;
    if (out.has(id) || id.length > MAX_ITEM_ID) continue;
    const w = turn.where;
    if (w?.kind === "note") out.set(id, { kind: "tutor-talk", id, from: w.page });
    else {
      const track = trackOf(w, tracks);
      out.set(id, track === null ? { kind: "tutor-talk", id } : { kind: "tutor-talk", id, track });
    }
  }
  return [...out.values()];
}

/** An explainer and the page it was made from, when it was made at a note. */
export interface ExplainerPlace {
  readonly id: string;
  readonly page: string | null;
}

/** Everything a project can count: the pages, the explainers (following their page) and the tutor talks. */
export function knownItems(pages: readonly PageSummary[], explainers: readonly ExplainerPlace[], talks: readonly ProjectItem[]): ProjectItem[] {
  return [
    ...pages.map((p): ProjectItem => ({ kind: "page", id: p.id })),
    ...explainers.filter((x) => x.id.length <= MAX_ITEM_ID).map((x): ProjectItem => (x.page === null ? { kind: "explainer", id: x.id } : { kind: "explainer", id: x.id, from: x.page })),
    ...talks,
  ];
}

export interface ProjectsDeps {
  readonly log: Pick<ChangeLog, "select" | "appendLocal" | "head" | "rows">;
  /** The items to count, read for each answer. */
  readonly known: () => Promise<ProjectItem[]>;
  readonly now: () => number;
  readonly newId: () => string;
}

export interface ProjectsRoute {
  get(path: string): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" } });
const refuse = (status: number, error: string, message: string): Response => json(status, { error, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function createProjectsRoute(deps: ProjectsDeps): ProjectsRoute {
  const isParmRow = (row: { kind: string }): boolean => isParmKind(row.kind);
  /** The view and the cursor it was folded at (taken first: an entry that lands meanwhile is not claimed as seen). */
  const folded = async () => {
    const head = deps.log.head();
    return { view: foldProjects(await deps.log.select(isParmRow)), cursor: cursorAt(head) };
  };
  const reply = async (): Promise<Record<string, unknown>> => {
    const [{ view, cursor }, known] = await Promise.all([folded(), deps.known()]);
    return projectsReply(view, known, cursor);
  };
  return {
    async get(path) {
      if (path !== API_PROJECTS) return null;
      return json(200, await reply());
    },
    async post(path, raw) {
      const purge = PROJECT_PURGE.exec(path);
      if (purge !== null) {
        const id = decodeURIComponent(purge[1]!);
        for (;;) {
          // Decided on entries read before, used only when no pärm entry landed since (checked in the write turn): a
          // restore that lands just before it wins, and the project is not deleted for good.
          const entries = await deps.log.select(isParmRow);
          const last = entries.at(-1)?.at ?? 0;
          const view = foldProjects(entries);
          let done = null as "purged" | "live" | "unknown" | null;
          await deps.log.appendLocal((turn) => {
            if (deps.log.rows().some((r) => r.at > last && isParmRow(r))) return [];
            if (view.byId.has(id)) return (done = "live"), [];
            if (turn.ownerPurged(projectOwner(id)) || !view.removed.some((p) => p.id === id)) return (done = "unknown"), [];
            done = "purged";
            // The project's own entries read as stubs from now on; its notes show in Notes, as while it was removed.
            return [...formatMark(turn, deps), { id: deps.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: deps.now(), kind: KIND_PROJECT_PURGE, payload: { v: 1, project: id, meta: { seen: cursorAt(turn.head) } } as Json }];
          });
          if (done === "live") return refuse(409, "project-live", "Only a deleted project can be deleted for good. Delete it first.");
          if (done === "unknown") return refuse(404, "not-found", "no deleted project has this id");
          if (done !== null) return json(200, { v: 1, view: await reply() });
        }
      }
      if (path !== API_PROJECTS_ENTRY) return null;
      if (raw.length > MAX_PROJECT_BODY) return refuse(413, "too-large", "a project entry is at most " + MAX_PROJECT_BODY + " bytes");
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return refuse(400, "bad-request", "the body is not JSON");
      }
      if (!isRecord(body) || body.v !== 1 || typeof body.kind !== "string" || !("payload" in body)) return refuse(400, "bad-request", "send { v: 1, kind, payload }");
      for (const k of Object.keys(body)) if (!["v", "kind", "payload"].includes(k)) return refuse(400, "bad-request", "unknown field " + k);
      let change: ParmChange;
      try {
        change = readParm(body.kind, body.payload);
      } catch (e) {
        if (e instanceof ParmError) return refuse(400, "bad-entry", e.message);
        throw e;
      }
      const { view, cursor } = await folded();
      const why = admit(view, change);
      if (why !== null) return refuse(409, "refused", why);
      const { kind: _kind, meta: _meta, ...rest } = change;
      const id = deps.newId();
      await deps.log.appendLocal((turn) => [
        { id, device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: deps.now(), kind: change.kind, payload: { ...rest, meta: { seen: cursor } } as unknown as Json },
      ]);
      return json(200, { v: 1, id, view: await reply() });
    },
  };
}
