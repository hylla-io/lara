/**
 * The section and search endpoints of the page: a page's sections (sections.ts) and a search over
 * every page's text (search.ts). Request handling only; the server has checked Host, Origin and
 * the content type before a write reaches here. Errors are JSON { error, message }.
 */
import { isPageId, isRecord, isSectionId } from "lara-delat";
import { foldCanvas } from "./canvas.ts";
import type { ChangeLog } from "./changelog.ts";
import { type ConceptDoc, isSearchMode, type MeaningSwitch, type Searcher, type SearchMode, wordSearcher } from "./meaning.ts";
import type { PageStore } from "./pages.ts";
import { foldReadings } from "./readings.ts";
import { type ExplainerSearchDoc, explainerSearch, MAX_HITS, MAX_QUERY, pageDocs, queryWords, regionDocs, type Search, type SearchDoc } from "./search.ts";
import { foldSections, SectionExistsError, SectionInputError, type SectionStore } from "./sections.ts";

export const API_SECTIONS = "/api/sections";
export const API_SEARCH = "/api/search";
/** The person's switch for search by meaning: PUT { on } (CONTRACT.md, "Search"). */
export const API_SEARCH_MEANING = "/api/search/meaning";

const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const problem = (status: number, error: string, message: string): Response => json(status, { error, message });

export const isSectionsPath = (path: string): boolean => path === API_SECTIONS || path.startsWith(API_SECTIONS + "/") || path === API_SEARCH || path === API_SEARCH_MEANING;

/** The methods a path takes: a section by id is changed (POST) or removed (DELETE). */
export function sectionMethods(path: string): readonly string[] {
  if (path === API_SEARCH) return ["GET"];
  if (path === API_SEARCH_MEANING) return ["PUT"];
  if (path === API_SECTIONS) return ["GET", "POST"];
  return ["POST", "DELETE"];
}

export interface SectionsApi {
  get(path: string, query: URLSearchParams): Promise<Response | null>;
  post(path: string, raw: string): Promise<Response | null>;
  /** PUT /api/search/meaning; null for any other path. */
  put(path: string, raw: string): Promise<Response | null>;
  delete(path: string, query: URLSearchParams): Promise<Response | null>;
  /** Every page's search documents, newest page first. */
  docs(): Promise<SearchDoc[]>;
}

export interface SectionsApiDeps {
  readonly sections: SectionStore;
  readonly log: Pick<ChangeLog, "entriesOfPage">;
  readonly pages: Pick<PageStore, "list">;
  /** A word search in place of textSearch, for a server with no searcher. */
  readonly search?: Search;
  /** The search: words, and meaning when an embedder is set up (meaning.ts). Word search only by default. */
  readonly searcher?: Searcher;
  /** The course's concepts, searched beside the notes; none when absent. */
  readonly concepts?: () => Promise<ConceptDoc[]>;
  /** The person's switch for search by meaning; off when absent (and PUT answers 404). */
  readonly meaningSwitch?: MeaningSwitch;
  /** The kept explainers, searched by their words beside the notes; the answer has no explainers when absent. */
  readonly explainers?: () => Promise<ExplainerSearchDoc[]>;
}

function parse(raw: string): { ok: true; body: unknown } | { ok: false } {
  try {
    return { ok: true, body: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

/** The section id in /api/sections/<id>, or null when the path has none or a bad one. */
function idOf(path: string): string | null {
  if (!path.startsWith(API_SECTIONS + "/")) return null;
  let id: string;
  try {
    id = decodeURIComponent(path.slice(API_SECTIONS.length + 1));
  } catch {
    return null;
  }
  return isSectionId(id) ? id : null;
}

export function createSectionsApi(deps: SectionsApiDeps): SectionsApi {
  const plain = deps.search;
  const searcher: Searcher =
    deps.searcher ??
    (plain !== undefined
      ? { ...wordSearcher(), search: async ({ docs, query, limit }) => ({ hits: plain(docs, query, limit).map((h) => ({ ...h, by: "words" as const })), concepts: [], meaning: "off", fallback: null }) }
      : wordSearcher());

  const guarded = async (work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (e) {
      if (e instanceof SectionInputError) return problem(400, "bad-request", e.message);
      if (e instanceof SectionExistsError) return problem(409, "exists", e.message);
      throw e;
    }
  };

  const docs = async (): Promise<SearchDoc[]> => {
    const out: SearchDoc[] = [];
    for (const p of await deps.pages.list()) {
      const entries = await deps.log.entriesOfPage(p.id);
      out.push(...pageDocs(p.id, foldSections(entries, p.id).sections, foldReadings(entries)), ...regionDocs(p.id, foldCanvas(entries, p.id).regions));
    }
    return out;
  };

  return {
    docs,
    async get(path, query) {
      if (path === API_SEARCH) {
        const q = query.get("q") ?? "";
        if (q.length > MAX_QUERY || queryWords(q).length === 0) return problem(400, "bad-request", "q must be 1 to " + MAX_QUERY + " characters with at least one word");
        const asked = query.get("mode") ?? "both";
        if (!isSearchMode(asked)) return problem(400, "bad-request", "mode must be words, meaning or both");
        const mode: SearchMode = asked;
        const concepts = await (deps.concepts?.() ?? Promise.resolve([])).catch(() => []);
        // The kept explainers are a group of their own: by words, and by meaning when it is on.
        const explainerDocs = deps.explainers === undefined ? undefined : await deps.explainers().catch(() => []);
        const answer = await searcher.search({ docs: await docs(), concepts, ...(explainerDocs !== undefined ? { explainers: explainerDocs } : {}), query: q, mode, limit: MAX_HITS });
        // Switched on with no embedder set up: words answer, and the answer says meaning is not ready.
        const notReady = answer.fallback === null && searcher.meaning === "off" && mode !== "words" && (await deps.meaningSwitch?.get()) === true;
        const explainers = explainerDocs === undefined ? undefined : (answer.explainers ?? explainerSearch(explainerDocs, q));
        return json(200, { ...answer, ...(notReady ? { fallback: "not-ready" } : {}), ...(explainers !== undefined ? { explainers } : {}) });
      }
      if (path !== API_SECTIONS) return null;
      const page = query.get("page") ?? "";
      if (!isPageId(page)) return problem(400, "bad-request", "page must be a page id");
      return guarded(async () => json(200, { page, sections: await deps.sections.list(page) }));
    },
    async post(path, raw) {
      if (path !== API_SECTIONS && !path.startsWith(API_SECTIONS + "/")) return null;
      const parsed = parse(raw);
      if (!parsed.ok) return problem(400, "bad-request", "the body is not JSON");
      const body = parsed.body;
      if (path === API_SECTIONS) {
        if (!isRecord(body) || !("section" in body)) return problem(400, "bad-request", "send { page, section }");
        return guarded(async () => json(200, { section: await deps.sections.add(body.page as string, body.section) }));
      }
      const id = idOf(path);
      if (id === null) return problem(404, "not-found", "no section has this id");
      if (!isRecord(body) || !("patch" in body)) return problem(400, "bad-request", "send { page, patch }");
      return guarded(async () => {
        const section = await deps.sections.set(body.page as string, id, body.patch);
        return section === null ? problem(404, "not-found", "the page has no section " + id) : json(200, { section });
      });
    },
    async put(path, raw) {
      if (path !== API_SEARCH_MEANING) return null;
      if (deps.meaningSwitch === undefined) return problem(404, "not-found", "search by meaning has no switch on this server");
      const parsed = parse(raw);
      if (!parsed.ok || !isRecord(parsed.body) || typeof parsed.body.on !== "boolean" || Object.keys(parsed.body).length !== 1) return problem(400, "bad-request", "send { on: true } or { on: false }");
      const on = await deps.meaningSwitch.set(parsed.body.on);
      searcher.switched(on);
      return json(200, { on });
    },
    async delete(path, query) {
      if (!path.startsWith(API_SECTIONS + "/")) return null;
      const id = idOf(path);
      if (id === null) return problem(404, "not-found", "no section has this id");
      return guarded(async () => ((await deps.sections.remove(query.get("page") ?? "", id)) ? json(200, { removed: true }) : problem(404, "not-found", "the page has no section " + id)));
    },
  };
}
