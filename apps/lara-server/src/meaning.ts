/**
 * Search by meaning: karta's vector index over the notebook's search documents (sections,
 * readings and converted canvas regions), joined with the word search by karta's docSearch.
 *
 * An embedder is set up only by a flag (--embed openai:<model> or --embed openrouter:<model>);
 * its key is read from the environment at each call (uttag's fromEnv), and every call goes
 * through uttag's withEmbedLimits with its own daily cap. Without one, meaning is "off" and the
 * word search works as before. The index lives in two files under the data folder and is
 * brought up to date after the text changes: debounced on an injected clock, one update at a
 * time, never inside a request. Only new or changed texts are embedded.
 */
import {
  decodeIndex,
  docItems,
  type DocLike,
  docSearch,
  encodeIndex,
  type IndexHit,
  searchText,
  searchVectors,
  type TextEmbedder,
  updateIndex,
  type VectorIndex,
} from "karta";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256Hex } from "lara-delat";
import { type Embedder, fromEnv, type Ledger, withEmbedLimits } from "uttag";
import type { EmbedSpec } from "./rules.ts";
import { type SearchDoc, type SearchHit, textSearch } from "./search.ts";

export const SEARCH_MODES = ["words", "meaning", "both"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];
export const isSearchMode = (v: string): v is SearchMode => (SEARCH_MODES as readonly string[]).includes(v);

/** How long the text must rest before the index is updated. */
export const INDEX_DEBOUNCE_MS = 5_000;

/** A hit as GET /api/search answers it. */
export interface AnswerHit extends SearchHit {
  readonly by: "words" | "meaning" | "both";
}

export interface Searcher {
  readonly meaning: "on" | "off";
  /** Best first, at most limit. Never throws for the vector half: it answers with word hits then. */
  search(docs: readonly SearchDoc[], query: string, mode: SearchMode, limit: number): Promise<AnswerHit[]>;
  /** The text changed: the index is updated after INDEX_DEBOUNCE_MS of quiet. Returns at once. */
  changed(): void;
  /** Resolves when no update is waiting or running; for tests and a clean stop. */
  idle(): Promise<void>;
}

/** The two index files: the JSON header and the float32 body (karta's stored form). */
export interface IndexFiles {
  read(): Promise<{ header: string; body: Uint8Array } | null>;
  write(header: string, body: Uint8Array): Promise<void>;
}

/** A timer the searcher sets; tests pass one they fire by hand. Returns a function that cancels it. */
export type Schedule = (run: () => void, ms: number) => () => void;

/**
 * The embedder without the dimensions field: this server never asks for shorter vectors, and a
 * model without the field (text-embedding-ada-002, many OpenRouter models) refuses a request
 * that carries it, whoever added it.
 */
export function withoutDimensions(embedder: Embedder): Embedder {
  return {
    ...(embedder.id !== undefined ? { id: embedder.id } : {}),
    ...(embedder.maxRequests !== undefined ? { maxRequests: (r) => embedder.maxRequests!({ texts: r.texts, ...(r.tag !== undefined ? { tag: r.tag } : {}) }) } : {}),
    embed: (r) => embedder.embed({ texts: r.texts, ...(r.tag !== undefined ? { tag: r.tag } : {}), ...(r.signal !== undefined ? { signal: r.signal } : {}) }),
  };
}

export interface EmbedderSetup {
  readonly spec: EmbedSpec | null;
  /** Reads an environment variable at the moment it is called. */
  readonly env: (name: string) => string | undefined;
  /** Today's embed ledger: the embedder's own, so its cap is apart from the reader's. */
  readonly ledger: Ledger;
  readonly now: () => number;
  readonly maxUsdPerDay: number;
  readonly estimateUsdPerCall: number;
  readonly onLedgerError: (error: unknown) => void;
  readonly fetch?: typeof fetch;
}

const KEY_OF: Readonly<Record<EmbedSpec["provider"], "OPENAI_API_KEY" | "OPENROUTER_API_KEY">> = { openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY" };

/**
 * The embedder the flag names, behind its daily cap; or why there is none. The key is read
 * from the environment at each call (uttag's fromEnv reads its env object then, and this one
 * reads the process's), never kept here.
 */
export function makeEmbedder(setup: EmbedderSetup): { readonly ok: true; readonly embedder: Embedder } | { readonly ok: false; readonly why: string } {
  const spec = setup.spec;
  if (spec === null) return { ok: false, why: "no embedder is named: start the server with --embed openai:<model> or --embed openrouter:<model>" };
  const name = KEY_OF[spec.provider];
  const env = Object.defineProperty({}, name, { enumerable: true, get: () => setup.env(name) }) as Record<string, string | undefined>;
  const made = fromEnv({ env, ...(setup.fetch !== undefined ? { fetch: setup.fetch } : {}) });
  const maker = spec.provider === "openai" ? made.openAiEmbedder : made.openRouterEmbedder;
  if (maker === undefined) return { ok: false, why: name + " is not set in the server's environment" };
  const limited = withEmbedLimits(maker(spec.model), {
    ledger: setup.ledger,
    now: setup.now,
    maxCostUsd: setup.maxUsdPerDay,
    estimateCostUsd: () => setup.estimateUsdPerCall,
    onLedgerError: setup.onLedgerError,
  });
  return { ok: true, embedder: withoutDimensions(limited) };
}

/** The index files under a folder: vectors.json and vectors.bin, each replaced whole (mode 0600). */
export function nodeIndexFiles(dir: string): IndexFiles {
  const header = join(dir, "vectors.json");
  const body = join(dir, "vectors.bin");
  let n = 0;
  const replace = async (path: string, data: string | Uint8Array): Promise<void> => {
    const tmp = path + ".tmp-" + process.pid + "-" + n++;
    await writeFile(tmp, data, { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, path);
  };
  return {
    async read() {
      let h: string;
      let b: Uint8Array;
      try {
        h = await readFile(header, "utf8");
        b = new Uint8Array(await readFile(body));
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
      // A stop between the two writes leaves a header beside another body: it is not used.
      const named = (JSON.parse(h) as { bodySha256?: unknown }).bodySha256;
      if (named !== (await sha256Hex(b))) throw new Error("the index header does not name this body");
      return { header: h, body: b };
    },
    async write(h, b) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const named = JSON.stringify({ ...(JSON.parse(h) as object), bodySha256: await sha256Hex(b) }, null, 2) + "\n";
      await replace(body, b);
      await replace(header, named);
    },
  };
}

/** Word search only; meaning is off. */
export function wordSearcher(): Searcher {
  return {
    meaning: "off",
    search: async (docs, query, _mode, limit) => textSearch(docs, query, limit).map((h) => ({ ...h, by: "words" as const })),
    changed: () => undefined,
    idle: async () => undefined,
  };
}

// A region's document goes to karta as a reading whose id names the page and the region, since
// karta places a document by its section or reading; this keeps region ids, which are per page,
// apart across pages.
const REGION_MARK = "region:";
type KartaDoc = DocLike & { readonly text: string };

function toKarta(d: SearchDoc): KartaDoc {
  if (d.region === undefined) return { page: d.page, section: d.section, ...(d.reading !== undefined ? { reading: d.reading } : {}), text: d.text };
  return { page: d.page, section: null, reading: REGION_MARK + d.page + "/" + d.region, text: d.text };
}

function fromKarta(h: { page: string; section: string | null; reading?: string; snippet: string; score: number }, by: AnswerHit["by"]): AnswerHit {
  if (h.reading !== undefined && h.reading.startsWith(REGION_MARK + h.page + "/")) {
    return { page: h.page, section: null, region: h.reading.slice(REGION_MARK.length + h.page.length + 1), snippet: h.snippet, score: h.score, by };
  }
  return { page: h.page, section: h.section, ...(h.reading !== undefined ? { reading: h.reading } : {}), snippet: h.snippet, score: h.score, by };
}

const placeOf = (d: { page: string; section: string | null; reading?: string }): string => (d.reading !== undefined ? "reading:" + d.reading : "section:" + d.page + "/" + (d.section ?? ""));

export interface MeaningDeps {
  readonly embedder: Embedder;
  readonly files: IndexFiles;
  /** Every search document now; read when the index is updated. */
  readonly docs: () => Promise<SearchDoc[]>;
  readonly schedule: Schedule;
  readonly log: (line: string) => void;
  readonly debounceMs?: number;
}

/** Opens the stored index (a damaged one or one of another model starts again) and returns the searcher. */
export async function meaningSearcher(deps: MeaningDeps): Promise<Searcher> {
  const embedder = withoutDimensions(deps.embedder);
  let index: VectorIndex | undefined;
  try {
    const stored = await deps.files.read();
    if (stored !== null) {
      const read = decodeIndex(stored.header, stored.body);
      if (!read.ok) deps.log("lara-server: the search index does not read; it is built again");
      else if (embedder.id !== undefined && read.value.model !== embedder.id) deps.log("lara-server: the search index holds another model's vectors; it is built again");
      else index = read.value;
    }
  } catch {
    deps.log("lara-server: the search index could not be read; it is built again");
  }

  let cancel: (() => void) | null = null;
  let running: Promise<void> | null = null;
  let again = false;

  const update = async (): Promise<void> => {
    const docs = (await deps.docs()).map(toKarta);
    const r = await updateIndex(index, docItems(docs), embedder, { tag: "index" });
    if (r.error !== undefined) deps.log("lara-server: the search index update stopped (" + ((r.error as { kind?: string }).kind ?? (r.error as Error).name) + "); it is tried again after the next change");
    if (r.index !== undefined && (r.embedded.length > 0 || r.removed.length > 0 || index === undefined)) {
      index = r.index;
      const { header, body } = encodeIndex(index);
      await deps.files.write(header, body);
    }
  };

  const start = (): void => {
    cancel = null;
    if (running !== null) {
      again = true;
      return;
    }
    running = update()
      .catch((e: unknown) => deps.log("lara-server: the search index could not be updated (" + (e as Error).name + ")"))
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          start();
        }
      });
  };

  const changed = (): void => {
    cancel?.();
    cancel = deps.schedule(start, deps.debounceMs ?? INDEX_DEBOUNCE_MS);
  };

  const vectorOnly = async (docs: readonly KartaDoc[], query: string, limit: number): Promise<AnswerHit[]> => {
    if (index === undefined || index.items.length === 0) return [];
    const hits = await searchText(index, embedder, query, { k: limit * 2, kinds: ["section", "reading"], tag: "search" });
    const items = docItems(docs);
    const docOf = new Map(items.map((item, i) => [item.id, docs[i]!]));
    const seen = new Set<string>();
    const out: AnswerHit[] = [];
    for (const h of hits) {
      const doc = docOf.get(h.id);
      if (doc === undefined || seen.has(placeOf(doc))) continue;
      seen.add(placeOf(doc));
      const flat = doc.text.replace(/\s+/g, " ").trim();
      const snippet = flat.length <= 160 ? flat : flat.slice(0, 160) + " …";
      out.push(fromKarta({ page: doc.page, section: doc.section, ...(doc.reading !== undefined ? { reading: doc.reading } : {}), snippet, score: Math.round(h.score * 1e6) / 1e6 }, "meaning"));
      if (out.length >= limit) break;
    }
    return out;
  };

  return {
    meaning: "on",
    changed,
    async idle() {
      while (running !== null) await running;
    },
    async search(sourceDocs, query, mode, limit) {
      const docs = sourceDocs.map(toKarta);
      const words = (): AnswerHit[] => textSearch(docs, query, limit).map((h) => fromKarta(h, "words"));
      if (mode === "words") return words();
      if (mode === "meaning") {
        try {
          return await vectorOnly(docs, query, limit);
        } catch {
          deps.log("lara-server: search by meaning failed; answered with words");
          return words();
        }
      }
      // Both: karta's docSearch joins the lists. The query's vector is kept as it passes, so
      // each hit can say which list found it without a second embed call.
      let queryVector: Float32Array | undefined;
      const watching: TextEmbedder = {
        ...(embedder.id !== undefined ? { id: embedder.id } : {}),
        async embed(r) {
          const reply = await embedder.embed(r);
          queryVector = reply.vectors[0];
          return reply;
        },
      };
      const fused = await docSearch({
        index: () => index,
        embedder: watching,
        wordSearch: (d: readonly KartaDoc[], q: string, n: number) => textSearch(d, q, n),
        onVectorError: () => deps.log("lara-server: search by meaning failed; answered with words"),
      })(docs, query, limit);
      const wordPlaces = new Set(textSearch(docs, query, limit).map(placeOf));
      const vectorPlaces = new Set<string>();
      if (queryVector !== undefined && index !== undefined && index.items.length > 0) {
        const items = docItems(docs);
        const docOf = new Map(items.map((item, i) => [item.id, docs[i]!]));
        let vhits: IndexHit[] = [];
        try {
          vhits = searchVectors(index, queryVector, { k: limit * 2, kinds: ["section", "reading"] });
        } catch {
          vhits = [];
        }
        for (const h of vhits) {
          const d = docOf.get(h.id);
          if (d !== undefined) vectorPlaces.add(placeOf(d));
        }
      }
      return fused.map((h) => {
        const p = placeOf(h);
        const by = wordPlaces.has(p) && vectorPlaces.has(p) ? "both" : vectorPlaces.has(p) && !wordPlaces.has(p) ? "meaning" : "words";
        return fromKarta(h, by);
      });
    },
  };
}
