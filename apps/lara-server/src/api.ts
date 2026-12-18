/**
 * The /api/ requests of the page: the stroke endpoints, the notebook endpoints and the export.
 * The server has checked Host before a request reaches here; here every write must come from the
 * page's own origin and be JSON, and every body is capped. CONTRACT.md lists every answer.
 *
 * The stroke endpoints answer a refusal as one line of text, which the page shows as the reason
 * a change was not saved; every other endpoint answers JSON { error, message }.
 */
import { API_HIDE, API_SHOW, API_STROKES } from "lara-sida";
import { API_EXPORT, type Exporter } from "./export.ts";
import { isNotebookPath, type Notebook } from "./notebook.ts";
import { originAllowed } from "./rules.ts";
import { StoreInputError, type StrokeStore } from "./store.ts";

/** A stroke of 100,000 samples is about 3 MB as JSON; a picture to read is at most about 6 MB. */
export const MAX_BODY = 8 * 1024 * 1024;

export interface ApiDeps {
  readonly store: StrokeStore;
  readonly notebook: Notebook;
  readonly exporter: Exporter;
  readonly log: (line: string) => void;
}

const isStrokePath = (path: string): boolean => path === API_STROKES || path.startsWith(API_STROKES + "/");

export function isApiPath(path: string): boolean {
  return isStrokePath(path) || isNotebookPath(path) || path === API_EXPORT;
}

const HEADERS = { "Cache-Control": "no-store" };
const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { ...HEADERS, "Content-Type": "application/json" } });

/** A refusal in the form the path's caller reads: text for the stroke endpoints, else JSON. */
function refuse(path: string, status: number, error: string, message: string): Response {
  if (isStrokePath(path)) return new Response(message + "\n", { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
  return json(status, { error, message });
}

export async function handleApi(deps: ApiDeps, request: Request, options: { path: string; host: string; secure: boolean }): Promise<Response> {
  const { path, host, secure } = options;
  const query = new URL(request.url).searchParams;
  const page = query.get("page") ?? "";
  try {
    if (request.method === "GET") {
      if (path === API_STROKES) {
        const { strokes, skipped } = await deps.store.list(page);
        if (skipped > 0) deps.log("lara-server: page " + page + ": " + skipped + " unreadable entries skipped");
        return json(200, { page, strokes });
      }
      if (path === API_EXPORT) return await deps.exporter.get(query);
      return (await deps.notebook.get(path, query)) ?? refuse(path, 404, "not-found", "not found");
    }
    if (request.method !== "POST" || path === API_EXPORT) return refuse(path, 405, "method", path === API_EXPORT ? "GET only" : "GET or POST only");
    if (!originAllowed({ origin: request.headers.get("origin"), host, secure })) return refuse(path, 403, "origin", "this Origin may not write");
    // A JSON content type makes a cross-site browser ask first, and this server never says yes.
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return refuse(path, 415, "content-type", "send application/json");
    }
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_BODY) return refuse(path, 413, "too-large", "the request is larger than " + MAX_BODY + " bytes");
    const body = await request.text();
    if (body.length > MAX_BODY) return refuse(path, 413, "too-large", "the request is larger than " + MAX_BODY + " bytes");
    if (path === API_STROKES) return json(200, await deps.store.add(page, body));
    if (path === API_HIDE) return json(200, { hidden: await deps.store.hide(page, body) });
    if (path === API_SHOW) return json(200, { shown: await deps.store.show(page, body) });
    return (await deps.notebook.post(path, body)) ?? refuse(path, 404, "not-found", "not found");
  } catch (e) {
    if (e instanceof StoreInputError) return refuse(path, 400, "bad-request", e.message);
    if ((e as Error).name === "CapError") return refuse(path, 507, "full", (e as Error).message);
    throw e;
  }
}
