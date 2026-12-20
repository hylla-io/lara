/**
 * Projects inside Zephium: GET /api/projects and POST /api/projects/entry answered from the host's
 * log, as lara-server's projects.ts answers them from the change log. A write is one log.append of a
 * pärm kind (checked by pärm, then by LogBoard as the server's /sync/push checks it), and reaches the
 * Mac by the usual sync. The device knows its pages; the explainers and tutor talks live on the Mac,
 * so here they are not counted.
 */
import { foldPagesOf, foldProjects, type Json, type LoggedEntry, projectsReply } from "lara-delat";
import { admit, type ParmChange, ParmError, readParm } from "parm";

export const API_PROJECTS = "/api/projects";
export const API_PROJECTS_ENTRY = "/api/projects/entry";

export const isProjectsRoute = (method: string, path: string): boolean =>
  (path === API_PROJECTS && method === "GET") || (path === API_PROJECTS_ENTRY && method === "POST");

export interface AppletProjectsDeps {
  readonly entries: () => Promise<readonly LoggedEntry[]>;
  /** One log.append; resolves the entry kept. */
  readonly append: (kind: string, payload: Json) => Promise<LoggedEntry>;
  readonly cursor: () => string;
}

const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function answerProjects(deps: AppletProjectsDeps, method: string, path: string, raw: string | undefined): Promise<Response | null> {
  if (!isProjectsRoute(method, path)) return null;
  const reply = async (): Promise<Record<string, unknown>> => {
    const all = await deps.entries();
    return projectsReply(foldProjects(all), foldPagesOf(all).map((p) => ({ kind: "page" as const, id: p.id })), deps.cursor());
  };
  if (method === "GET") return json(200, await reply());
  let body: unknown;
  try {
    body = JSON.parse(raw ?? "");
  } catch {
    return json(400, { error: "bad-request", message: "the body is not JSON" });
  }
  if (!isRecord(body) || body.v !== 1 || typeof body.kind !== "string" || !("payload" in body)) return json(400, { error: "bad-request", message: "send { v: 1, kind, payload }" });
  let change: ParmChange;
  try {
    change = readParm(body.kind, body.payload);
  } catch (e) {
    if (e instanceof ParmError) return json(400, { error: "bad-entry", message: e.message });
    throw e;
  }
  const why = admit(foldProjects(await deps.entries()), change);
  if (why !== null) return json(409, { error: "refused", message: why });
  // LogBoard adds meta.seen, the cursor this device has read to.
  const { kind, meta: _meta, ...payload } = change;
  const kept = await deps.append(kind, payload as unknown as Json);
  return json(200, { v: 1, id: kept.entry.id, view: await reply() });
}
