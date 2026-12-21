/**
 * Search by meaning: karta's vector index over the notebook's search documents (sections,
 * readings and converted canvas regions; a region kept as a picture with its picture) and the
 * course's concepts, joined with the word search by reciprocal rank fusion (karta's hybridRank).
 * What each note gives is search.ts's searchContent: handwriting goes as its converted text only,
 * never as a picture, and handwriting not converted yet is not sent at all.
 *
 * Two things must both hold before anything is sent: the server names an embedder (--embed,
 * with --embed-provider, --embed-dimensions and its own daily cap), and the person switched
 * search by meaning on in Settings (off by default; see meaningSwitch). The key is read from the
 * environment at each call (uttag's fromEnv). Every call goes through uttag's withEmbedLimits
 * with its own ledger and daily cap; a transient failure is tried again. The index lives under
 * the data folder in a folder named by the model and the vector size, so another model or size
 * starts a clean index and never mixes two spaces. It is brought up to date after the text
 * changes: debounced on an injected clock, one update at a time, never inside a request. Only new
 * or changed content is embedded, and a content already embedded under another id is not sent
 * again. Without an embedder, switched off, offline or over the cap, the word search answers, and
 * the answer says why.
 */
import {
  decodeIndex,
  docItems,
  type DocLike,
  encodeIndex,
  hybridRank,
  type IndexHit,
  type IndexPicture,
  type IndexText,
  searchVectors,
  updateIndex,
  type VectorIndex,
  wordRank,
} from "karta";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256Hex } from "lara-delat";
import { EMBED_INPUT_SHAPE, type Embedder, type EmbedRequest, fromEnv, isModelError, type Ledger, providerMessage, withEmbedLimits } from "uttag";
import type { TextFile } from "./files.ts";
import { spent } from "./reader.ts";
import type { EmbedSpec } from "./rules.ts";
import { type ExplainerHit, explainerSearch, type ExplainerSearchDoc, type SearchDoc, type SearchHit, textSearch } from "./search.ts";

export const SEARCH_MODES = ["words", "meaning", "both"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];
export const isSearchMode = (v: string): v is SearchMode => (SEARCH_MODES as readonly string[]).includes(v);

/** How long the text must rest before the index is updated. */
export const INDEX_DEBOUNCE_MS = 5_000;
/**
 * A kept picture larger than this is not sent; its caption goes with its text instead. Only a
 * region kept as a picture has one (search.ts, searchContent): handwriting is never sent for search.
 */
export const MAX_PICTURE_BYTES = 1_500_000;
/** Said in place of a picture that is not sent, so the item still says what it is. */
export const PICTURE_CAPTION = "(A picture kept in the notes, such as a diagram or a photo; the picture itself is not included.)";
/** Inputs per request, and characters per request (a picture counts its base64 length). */
export const EMBED_BATCH_ITEMS = 32;
export const EMBED_BATCH_CHARS = 4_000_000;
/** The waits before the second and third try of a call that failed for a passing reason. */
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 4_000];
/** Statuses that pass: a timeout, too many requests, the provider down or overloaded. */
const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529]);
/**
 * A meaning hit is kept only when its cosine is above 0 and within this of the best hit's (of any
 * kind), so a query does not list every concept just because the index is small. A first guess,
 * to be checked against real vectors.
 */
export const MEANING_WINDOW = 0.15;
/** Concepts listed at most: the course is a place to open, not a list to read. */
export const MAX_CONCEPT_HITS = 5;
/** A token bound for the cost estimate before a call: a text has no more tokens than characters, a picture at most this many. */
export const PICTURE_TOKENS_BOUND = 1_500;

/** Why an answer is word hits alone, when the person asked for meaning. */
export type Fallback = "not-ready" | "building" | "unreachable" | "spent" | "failed";

/** A notebook hit as GET /api/search answers it. */
export interface AnswerHit extends SearchHit {
  readonly by: "words" | "meaning" | "both";
  /** The blob key of the picture of a region kept as a picture, for a thumbnail. */
  readonly picture?: string;
  /** The region's picture was not sent with it: it was found by its text and caption. */
  readonly pictureLeftOut?: true;
}

/** A concept of the course, as the index and the word search see it. */
export interface ConceptDoc {
  readonly id: string;
  readonly title: string;
  /** The one-line gist. */
  readonly gist: string;
  readonly aliases: readonly string[];
  /** Its only name is its book's label ("Theorem 6.4"): it is ranked below every named concept. */
  readonly numbered?: boolean;
}

export interface ConceptHit {
  readonly id: string;
  readonly title: string;
  readonly gist: string;
  readonly score: number;
  readonly by: "words" | "meaning" | "both";
}

export interface SearchInput {
  readonly docs: readonly SearchDoc[];
  readonly concepts: readonly ConceptDoc[];
  /** The kept explainers, a group of their own in the answer; none (and no group) when absent. */
  readonly explainers?: readonly ExplainerSearchDoc[];
  readonly query: string;
  readonly mode: SearchMode;
  readonly limit: number;
}

export interface SearchAnswer {
  readonly hits: AnswerHit[];
  readonly concepts: ConceptHit[];
  /** The kept explainers found, by words and by meaning, when the input named explainers. */
  readonly explainers?: AnswerExplainer[];
  /** "on" when an embedder is set up and the person switched search by meaning on. */
  readonly meaning: "on" | "off";
  /** Set when meaning was on and asked for, but the answer is word hits alone. */
  readonly fallback: Fallback | null;
}

/** An explainer found, and how. */
export interface AnswerExplainer extends ExplainerHit {
  readonly by: "words" | "meaning" | "both";
}

export interface IndexStatus {
  readonly notes: number;
  readonly concepts: number;
  /** "left-out" once the service refused pictures: notes are then embedded by text and caption. */
  readonly pictures: "sent" | "left-out" | "none";
  readonly updating: boolean;
}

export interface Searcher {
  /** "on" when an embedder is set up (the switch is apart). */
  readonly meaning: "on" | "off";
  /** Never throws for the vector half: it answers with word hits then, and says why. */
  search(input: SearchInput): Promise<SearchAnswer>;
  /** The text changed: the index is updated after INDEX_DEBOUNCE_MS of quiet. Returns at once. */
  changed(): void;
  /** The person switched meaning on (index now) or off (stop at once: nothing more is sent). */
  switched(on: boolean): void;
  /** Takes these items out of the index and its files, switched on or not; nothing is sent (purge-derived.ts). */
  forget(gone: (item: string) => boolean): Promise<void>;
  status(): IndexStatus;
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

/** What the server was started with for search by meaning (the --embed flags). */
export interface EmbedSettings {
  readonly spec: EmbedSpec;
  /** OpenRouter provider slugs, sent as provider: { only, allow_fallbacks: false }; empty means any. */
  readonly providers: readonly string[];
  /** Sent as the request's dimensions field; null sends none and takes the model's own size. */
  readonly dimensions: number | null;
  readonly maxUsdPerDay: number;
  /** The owner's price for a reply that names no cost; null when not given. */
  readonly usdPerMillionTokens: number | null;
}

/** Where today's cost comes from: the replies, the owner's price, not known, or no call yet. */
export type PriceState = "reported" | "from-settings" | "not-known" | "not-yet";

export interface Meter {
  spentToday(): Promise<number>;
  price(): Promise<PriceState>;
}

export interface EmbedderSetup {
  readonly settings: EmbedSettings | null;
  /** Reads an environment variable at the moment it is called. */
  readonly env: (name: string) => string | undefined;
  /** Today's embed ledger: the embedder's own, so its cap is apart from the reader's. */
  readonly ledger: Ledger;
  readonly now: () => number;
  readonly onLedgerError: (error: unknown) => void;
  readonly fetch?: typeof fetch;
  /** Replaces the network client made from the environment (tests); the cap, price and retries still wrap it. */
  readonly transport?: Embedder;
  /** Waits between tries; real time by default. */
  readonly sleep?: (ms: number) => Promise<void>;
}

const KEY_OF: Readonly<Record<EmbedSpec["provider"], "OPENAI_API_KEY" | "OPENROUTER_API_KEY">> = { openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY" };

/** Whether a failure is worth one more try: the service unreachable, or a status that passes. */
export function isTransient(error: unknown): boolean {
  if (!isModelError(error)) return false;
  return error.kind === "unreachable" || (error.kind === "provider-error" && error.status !== undefined && TRANSIENT_STATUS.has(error.status));
}

/** Words of a provider's error that name the picture itself. */
const PICTURE_WORDS = /\b(image|images|image_url|picture|pictures|multimodal|modality|modalities|vision)\b/iu;
/** Words of a schema error: the request's shape was turned away, which is a bug of ours, never a refusal of pictures. */
const SCHEMA_WORDS = /invalid_union|invalid_type|unrecognized_keys|expected string|received object|expected array/iu;

/** Whether a failed call is the service turning the request's shape away (a schema or union 400): a bug to surface. */
export function isShapeRefusal(error: unknown): boolean {
  return isModelError(error, "provider-error") && error.status !== undefined && error.status >= 400 && error.status < 500 && SCHEMA_WORDS.test(error.detail ?? "");
}

/**
 * Why a failed call that held pictures is the service refusing the picture, or null when it is not
 * one: only a 400, 415 or 422 whose own words name the picture (image, image_url, modality, ...)
 * and that is not a schema error. A bare 400, or one about the request's shape, is not a refusal.
 * The reason is the provider's message, short, for the saved state.
 */
export function pictureRefusalReason(error: unknown): string | null {
  if (!isModelError(error, "provider-error") || !(error.status === 400 || error.status === 415 || error.status === 422)) return null;
  if (isShapeRefusal(error)) return null;
  const said = providerMessage(error) ?? "";
  if (!PICTURE_WORDS.test(said)) return null;
  return `${error.status}: ${said.slice(0, 160)}`;
}

/** Whether a failed call that held pictures is the service refusing pictures (pictureRefusalReason). */
export function mayBePictureRefusal(error: unknown): boolean {
  return pictureRefusalReason(error) !== null;
}

/** A saved refusal of pictures is tried again after this long. */
export const PICTURE_REFUSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The search state saved beside the index: a refusal of pictures, with what it holds for. */
export interface PictureRefusalState {
  readonly picturesRefused: true;
  /** The provider's words, short. */
  readonly reason: string;
  /** EMBED_INPUT_SHAPE when it was refused: a refusal of another shape is tried again. */
  readonly shape: number;
  /** The embedder's id when it was refused. */
  readonly model: string | null;
  /** When it was refused, ms since the epoch. */
  readonly at: number;
}

/**
 * Whether a saved state still holds: a refusal of this shape, this model, younger than the TTL.
 * A state from before the shape was saved ({ picturesRefused: true } alone) does not hold.
 */
export function refusalHolds(text: string | null, model: string | null, now: number): PictureRefusalState | null {
  if (text === null) return null;
  let s: Partial<PictureRefusalState>;
  try {
    s = JSON.parse(text) as Partial<PictureRefusalState>;
  } catch {
    return null;
  }
  if (s?.picturesRefused !== true || s.shape !== EMBED_INPUT_SHAPE || typeof s.at !== "number" || typeof s.reason !== "string") return null;
  if ((s.model ?? null) !== model || now - s.at >= PICTURE_REFUSAL_TTL_MS || now < s.at) return null;
  return s as PictureRefusalState;
}

/** The embedder with up to RETRY_DELAYS_MS.length more tries for a transient failure; each try goes through the cap again. */
export function withRetries(embedder: Embedder, sleep: (ms: number) => Promise<void>, delays: readonly number[] = RETRY_DELAYS_MS): Embedder {
  return {
    ...(embedder.id !== undefined ? { id: embedder.id } : {}),
    ...(embedder.maxRequests !== undefined ? { maxRequests: (r: EmbedRequest) => embedder.maxRequests!(r) } : {}),
    async embed(request) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await embedder.embed(request);
        } catch (e) {
          if (attempt >= delays.length || !isTransient(e) || request.signal?.aborted) throw e;
          await sleep(delays[attempt] as number);
        }
      }
    },
  };
}

/** A cost bound in dollars for a call before it is sent, from the owner's price; 0 without one. */
export function estimateUsd(request: EmbedRequest, usdPerMillionTokens: number | null): number {
  if (usdPerMillionTokens === null) return 0;
  let tokens = 0;
  request.texts.forEach((t, i) => (tokens += t.length + (request.images?.[i] !== undefined ? PICTURE_TOKENS_BOUND : 0)));
  return (tokens * usdPerMillionTokens) / 1_000_000;
}

/**
 * The embedder the flags name, behind its daily cap, its price and its retries; or why there is
 * none. The cost of a call is the one its reply reports (OpenRouter's usage.cost); else the
 * owner's price times the tokens the reply reports; else it is not known. Once a call of unknown
 * cost is in today's ledger, the cap cannot be kept, so every further call today is refused
 * before it is sent. The key is read from the environment at each call, never kept here.
 */
export function makeEmbedder(setup: EmbedderSetup): { readonly ok: true; readonly embedder: Embedder; readonly meter: Meter } | { readonly ok: false; readonly why: string } {
  const settings = setup.settings;
  if (settings === null) return { ok: false, why: "no embedder is named: start the server with --embed openrouter:<model>" };
  let transport = setup.transport;
  if (transport === undefined) {
    const name = KEY_OF[settings.spec.provider];
    const env = Object.defineProperty({}, name, { enumerable: true, get: () => setup.env(name) }) as Record<string, string | undefined>;
    const made = fromEnv({ env, ...(setup.fetch !== undefined ? { fetch: setup.fetch } : {}) });
    const maker = settings.spec.provider === "openai" ? made.openAiEmbedder : made.openRouterEmbedder;
    if (maker === undefined) return { ok: false, why: name + " is not set in the server's environment" };
    transport = maker(settings.spec.model, {
      maxBatchItems: EMBED_BATCH_ITEMS,
      maxBatchChars: EMBED_BATCH_CHARS,
      ...(settings.spec.provider === "openrouter" && settings.providers.length > 0 ? { allowedProviders: settings.providers } : {}),
    });
  }
  const price = settings.usdPerMillionTokens;
  const inner = transport;
  // Unknown until the ledger is read once; a reply of unknown cost sets it.
  let unpriced: boolean | null = null;
  const readUnpriced = async (): Promise<boolean> => {
    if (unpriced === null) {
      const today = await setup.ledger.entries().catch(() => []);
      unpriced = price === null && today.some((e) => e.outcome === "ok" && e.costUsd === undefined);
    }
    return unpriced;
  };
  const priced: Embedder = {
    ...(inner.id !== undefined ? { id: inner.id } : {}),
    ...(inner.maxRequests !== undefined ? { maxRequests: (r: EmbedRequest) => inner.maxRequests!(r) } : {}),
    async embed(request) {
      const reply = await inner.embed(request);
      if (reply.usage.costUsd !== undefined) return reply;
      if (price === null) {
        unpriced = true;
        return reply;
      }
      return { ...reply, usage: { ...reply.usage, costUsd: (reply.usage.inputTokens * price) / 1_000_000 } };
    },
  };
  const limited = withEmbedLimits(priced, {
    ledger: setup.ledger,
    now: setup.now,
    maxCostUsd: settings.maxUsdPerDay,
    // A call of unknown cost today leaves the cap unknowable: the estimate refuses the rest.
    estimateCostUsd: (request) => (unpriced === true ? Number.POSITIVE_INFINITY : estimateUsd(request, price)),
    onLedgerError: setup.onLedgerError,
  });
  const retried = withRetries(limited, setup.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))));
  const embedder: Embedder = {
    ...(retried.id !== undefined ? { id: retried.id } : {}),
    ...(retried.maxRequests !== undefined ? { maxRequests: (r: EmbedRequest) => retried.maxRequests!(r) } : {}),
    async embed(request) {
      await readUnpriced();
      return retried.embed(request);
    },
  };
  const meter: Meter = {
    spentToday: async () => spent(await setup.ledger.entries()),
    async price() {
      if (price !== null) return "from-settings";
      if (await readUnpriced()) return "not-known";
      const today = await setup.ledger.entries();
      return today.some((e) => e.outcome === "ok" && e.costUsd !== undefined) ? "reported" : "not-yet";
    },
  };
  return { ok: true, embedder, meter };
}

/** The folder of one model's and one size's index, under the search folder: another model or size is another folder. */
export function indexFolder(model: string, dimensions: number | null): string {
  return "v1-" + model.replace(/[^A-Za-z0-9._-]+/g, "_") + "-" + (dimensions === null ? "native" : String(dimensions));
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

/** The person's switch for search by meaning, in a small private file: off until switched on. */
export interface MeaningSwitch {
  get(): Promise<boolean>;
  set(on: boolean): Promise<boolean>;
}

export function meaningSwitch(file: TextFile): MeaningSwitch {
  let cached: boolean | null = null;
  return {
    async get() {
      if (cached === null) {
        try {
          const text = await file.read();
          cached = text !== null && (JSON.parse(text) as { on?: unknown }).on === true;
        } catch {
          cached = false;
        }
      }
      return cached;
    },
    async set(on) {
      await file.write(JSON.stringify({ on }) + "\n");
      cached = on;
      return on;
    },
  };
}

/** A concept's text for the index and the word search: title, aliases and gist. */
export function conceptSearchText(c: ConceptDoc): string {
  const aliases = c.aliases.length > 0 ? " (also: " + c.aliases.join(", ") + ")" : "";
  return c.title + aliases + ". " + c.gist;
}

const CONCEPT_MARK = "concept:";
// An explainer is indexed as karta's "passage" kind (text only) with its own mark, so it is found as a group of its own.
const EXPLAINER_MARK = "explainer:";
/** What the index embeds of an explainer: its title, gist and step ideas. */
export const explainerMeaning = (x: ExplainerSearchDoc): string => x.meaning ?? x.title;

/** Explainer hits from a word ranking and a meaning ranking (ids), fused; at most MAX_EXPLAINER_HITS (search.ts's word rule). */
export function explainerHits(docs: readonly ExplainerSearchDoc[], words: readonly ExplainerHit[], meaning: readonly string[]): AnswerExplainer[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const wordById = new Map(words.map((w) => [w.id, w]));
  const fused = hybridRank({ words: words.map((w) => w.id), vectors: meaning, limit: Math.max(words.length, 5) });
  return fused.slice(0, 5).flatMap((f) => {
    const d = byId.get(f.id);
    if (d === undefined) return [];
    const by: AnswerExplainer["by"] = f.wordRank !== undefined && f.vectorRank !== undefined ? "both" : f.vectorRank !== undefined ? "meaning" : "words";
    const snippet = wordById.get(f.id)?.snippet ?? leadSnippet(explainerMeaning(d));
    return [{ id: d.id, title: d.title, snippet, score: Math.round(f.score * 1e6) / 1e6, by }];
  });
}
const wordExplainers = (docs: readonly ExplainerSearchDoc[] | undefined, query: string): AnswerExplainer[] | undefined =>
  docs === undefined ? undefined : explainerSearch(docs, query).map((h) => ({ ...h, by: "words" as const }));
const conceptsKey = (concepts: readonly ConceptDoc[]): string => JSON.stringify(concepts.map((c) => [c.id, conceptSearchText(c)]));

/**
 * Concept hits from a word ranking and a meaning ranking, fused; at most MAX_CONCEPT_HITS. A
 * concept named only by its book's label ("Theorem 6.4") comes after every named concept found.
 */
export function conceptHits(concepts: readonly ConceptDoc[], words: readonly string[], meaning: readonly string[]): ConceptHit[] {
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const fused = hybridRank({ words, vectors: meaning, limit: concepts.length });
  const named = fused.filter((f) => byId.get(f.id)?.numbered !== true);
  const numbered = fused.filter((f) => byId.get(f.id)?.numbered === true);
  return [...named, ...numbered].slice(0, MAX_CONCEPT_HITS).flatMap((f) => {
    const c = byId.get(f.id);
    if (c === undefined) return [];
    const by = f.wordRank !== undefined && f.vectorRank !== undefined ? "both" : f.vectorRank !== undefined ? "meaning" : "words";
    return [{ id: c.id, title: c.title, gist: c.gist, score: Math.round(f.score * 1e6) / 1e6, by } as ConceptHit];
  });
}

const wordConceptIds = (concepts: readonly ConceptDoc[], query: string): string[] => wordRank(concepts.map((c) => ({ id: c.id, text: conceptSearchText(c) })), query);

/** Word search only; meaning is off. Concepts are searched by their words too. */
export function wordSearcher(): Searcher {
  return {
    meaning: "off",
    search: async ({ docs, concepts, explainers, query, limit }) => {
      const xs = wordExplainers(explainers, query);
      return {
        hits: textSearch(docs, query, limit).map((h) => withPicture(h, docs, "words")),
        concepts: conceptHits(concepts, wordConceptIds(concepts, query), []),
        ...(xs !== undefined ? { explainers: xs } : {}),
        meaning: "off",
        fallback: null,
      };
    },
    changed: () => undefined,
    switched: () => undefined,
    forget: async () => undefined,
    status: () => ({ notes: 0, concepts: 0, pictures: "none", updating: false }),
    idle: async () => undefined,
  };
}

/** A hit with its picture, when it is a region kept as a picture. */
function withPicture(h: SearchHit, docs: readonly SearchDoc[], by: AnswerHit["by"], leftOut?: ReadonlySet<string>): AnswerHit {
  const image = h.region === undefined ? undefined : docs.find((d) => d.page === h.page && d.region === h.region)?.image;
  const out = image !== undefined && leftOut?.has(h.page + "/" + (h.region as string)) === true;
  return { ...h, by, ...(image !== undefined ? { picture: image } : {}), ...(out ? { pictureLeftOut: true as const } : {}) };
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

function fromKarta(h: { page: string; section: string | null; reading?: string; snippet: string; score: number }): SearchHit {
  if (h.reading !== undefined && h.reading.startsWith(REGION_MARK + h.page + "/")) {
    return { page: h.page, section: null, region: h.reading.slice(REGION_MARK.length + h.page.length + 1), snippet: h.snippet, score: h.score };
  }
  return { page: h.page, section: h.section, ...(h.reading !== undefined ? { reading: h.reading } : {}), snippet: h.snippet, score: h.score };
}

const placeOf = (d: { page: string; section: string | null; reading?: string }): string => (d.reading !== undefined ? "reading:" + d.reading : "section:" + d.page + "/" + (d.section ?? ""));

const leadSnippet = (text: string): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= 160 ? flat : flat.slice(0, 160) + " …";
};

/** Why the vector half failed, in the answer's words. */
function fallbackOf(error: unknown): Fallback {
  if (isModelError(error)) {
    if (error.kind === "refused-by-limits") return "spent";
    if (error.kind === "unreachable" || error.kind === "provider-error" || error.kind === "aborted") return "unreachable";
  }
  return "failed";
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

export interface MeaningDeps {
  /** The embedder behind its cap (makeEmbedder). */
  readonly embedder: Embedder;
  /** Sent as dimensions on every call; null or absent sends none. */
  readonly dimensions?: number | null;
  readonly files: IndexFiles;
  /** Remembers that the service refused pictures, beside the index (PictureRefusalState). */
  readonly state?: TextFile;
  /** The clock for the saved refusal's age; real time by default. */
  readonly now?: () => number;
  /** Every search document now; read when the index is updated. */
  readonly docs: () => Promise<SearchDoc[]>;
  /** The course's concepts now; none when absent. */
  readonly concepts?: () => Promise<ConceptDoc[]>;
  /** The kept explainers now, indexed by their meaning text (title, gist, step ideas) as a group of their own; none when absent. */
  readonly explainers?: () => Promise<ExplainerSearchDoc[]>;
  /** A kept picture's bytes by its blob key (only a region kept as a picture names one); pictures are not sent when absent. */
  readonly picture?: (key: string) => Promise<Uint8Array | null>;
  /** The person's switch, read before every update and every search; on when absent. */
  readonly enabled?: () => Promise<boolean>;
  readonly schedule: Schedule;
  readonly log: (line: string) => void;
  readonly debounceMs?: number;
}

/** The index without the items gone names, or null when it holds none of them. */
export function withoutItems(index: VectorIndex, gone: (item: string) => boolean): VectorIndex | null {
  const items = index.items.filter((i) => !gone(i.id));
  return items.length === index.items.length ? null : { ...index, items };
}

/** Takes the items out of a stored index no searcher has open; false when it held none (or does not read: it is then never used either). */
export async function forgetInFiles(files: IndexFiles, gone: (item: string) => boolean): Promise<boolean> {
  const stored = await files.read();
  if (stored === null) return false;
  const read = decodeIndex(stored.header, stored.body);
  const left = read.ok ? withoutItems(read.value, gone) : null;
  if (left === null) return false;
  const { header, body } = encodeIndex(left);
  await files.write(header, body);
  return true;
}

/** Opens the stored index (a damaged one or one of another model or size starts again) and returns the searcher. */
export async function meaningSearcher(deps: MeaningDeps): Promise<Searcher> {
  const embedder = deps.embedder;
  const dimensions = deps.dimensions ?? null;
  const asked = dimensions !== null ? { dimensions } : {};
  const enabled = deps.enabled ?? (async () => true);
  let index: VectorIndex | undefined;
  try {
    const stored = await deps.files.read();
    if (stored !== null) {
      const read = decodeIndex(stored.header, stored.body);
      if (!read.ok) deps.log("lara-server: the search index does not read; it is built again");
      else if (embedder.id !== undefined && read.value.model !== embedder.id) deps.log("lara-server: the search index holds another model's vectors; it is built again");
      else if (dimensions !== null && read.value.dimensions !== dimensions) deps.log("lara-server: the search index holds vectors of another size; it is built again");
      else index = read.value;
    }
  } catch {
    deps.log("lara-server: the search index could not be read; it is built again");
  }
  const now = deps.now ?? Date.now;
  let picturesRefused = false;
  try {
    const text = (await deps.state?.read()) ?? null;
    picturesRefused = refusalHolds(text, embedder.id ?? null, now()) !== null;
    if (!picturesRefused && text !== null && text.includes('"picturesRefused":true')) {
      // A refusal of an older request shape, another model, or too old: pictures are tried again.
      deps.log("lara-server: a saved refusal of pictures no longer holds (another request shape, model or age); pictures are tried again");
      await deps.state?.write("{}\n").catch(() => deps.log("lara-server: the search state could not be written"));
    }
  } catch {
    picturesRefused = false;
  }

  let cancel: (() => void) | null = null;
  let running: Promise<void> | null = null;
  let again = false;
  let stop: AbortController | null = null;
  let indexedConcepts: string | null = null;
  // Whether a picture went with some note in the last update; read by status().
  let picturesSent = false;

  const pictureOf = (key: string): IndexPicture => ({
    key,
    caption: PICTURE_CAPTION,
    load: async () => {
      const bytes = (await deps.picture?.(key)) ?? null;
      if (bytes === null || bytes.length > MAX_PICTURE_BYTES) return null;
      return { mediaType: "image/png", data: base64(bytes) };
    },
  });

  const update = async (signal: AbortSignal): Promise<void> => {
    if (!(await enabled())) return;
    const notes = await deps.docs();
    const concepts = (await deps.concepts?.()) ?? [];
    const items: IndexText[] = docItems(notes.map(toKarta)).map((item, i) => {
      const key = notes[i]?.image;
      return key !== undefined && deps.picture !== undefined ? { ...item, picture: pictureOf(key) } : item;
    });
    for (const c of concepts) items.push({ id: CONCEPT_MARK + c.id, kind: "concept", text: conceptSearchText(c) });
    for (const x of (await deps.explainers?.()) ?? []) items.push({ id: EXPLAINER_MARK + x.id, kind: "passage", text: explainerMeaning(x) });
    let reason = "";
    const refused = (e: unknown): boolean => {
      const why = pictureRefusalReason(e);
      if (why !== null) reason = why;
      return why !== null;
    };
    const r = await updateIndex(index, items, embedder, { tag: "index", ...asked, signal, sendPictures: !picturesRefused, picturesRefused: refused });
    if (r.picturesRefused === true && !picturesRefused) {
      picturesRefused = true;
      deps.log("lara-server: the embedding service refused pictures; notes are indexed by their text and a caption");
      const saved: PictureRefusalState = { picturesRefused: true, reason, shape: EMBED_INPUT_SHAPE, model: embedder.id ?? null, at: now() };
      await deps.state?.write(JSON.stringify(saved) + "\n").catch(() => deps.log("lara-server: the search state could not be written"));
    }
    if (r.error !== undefined && isShapeRefusal(r.error)) {
      deps.log("lara-server: the embedding service turned the request's shape away (" + String((r.error as { status?: number }).status) + ", a schema error): a bug in lara, not a refusal of pictures; nothing is remembered and it is tried again after the next change");
    } else if (r.error !== undefined) deps.log("lara-server: the search index update stopped (" + ((r.error as { kind?: string }).kind ?? (r.error as Error).name) + "); it is tried again after the next change");
    else indexedConcepts = conceptsKey(concepts);
    const withPictures = new Set(items.filter((i) => i.picture !== undefined).map((i) => i.id));
    picturesSent = (r.index?.items ?? []).some((i) => withPictures.has(i.id) && i.pictureLeftOut !== true);
    if (r.index !== undefined && (r.embedded.length > 0 || r.removed.length > 0 || index === undefined)) {
      index = r.index;
      const { header, body } = encodeIndex(index);
      await deps.files.write(header, body);
    }
  };

  const idle = async (): Promise<void> => {
    while (running !== null) await running;
  };

  const start = (): void => {
    cancel = null;
    if (running !== null) {
      again = true;
      return;
    }
    const controller = new AbortController();
    stop = controller;
    running = update(controller.signal)
      .catch((e: unknown) => deps.log("lara-server: the search index could not be updated (" + (e as Error).name + ")"))
      .finally(() => {
        running = null;
        stop = null;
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

  const leftOutPlaces = (): Set<string> => {
    const out = new Set<string>();
    const mark = "reading:" + REGION_MARK;
    for (const item of index?.items ?? []) if (item.pictureLeftOut === true && item.id.startsWith(mark)) out.add(item.id.slice(mark.length).replace(/#\d+$/, ""));
    return out;
  };

  return {
    meaning: "on",
    changed,
    switched(on) {
      if (on) {
        cancel?.();
        cancel = deps.schedule(start, 0);
        return;
      }
      cancel?.();
      cancel = null;
      again = false;
      stop?.abort();
    },
    status() {
      let notes = 0;
      let concepts = 0;
      for (const item of index?.items ?? []) {
        if (item.kind === "concept") concepts++;
        else if (!item.id.startsWith(EXPLAINER_MARK)) notes++;
      }
      return { notes, concepts, pictures: picturesRefused ? "left-out" : picturesSent ? "sent" : "none", updating: running !== null };
    },
    idle,
    async forget(gone) {
      // An update running now may have read the note before it went: it is waited for, and no other starts meanwhile.
      await idle();
      const forgetting = async (): Promise<void> => {
        // Files this searcher would not open (another size, say) may hold it all the same.
        if (index === undefined) return void (await forgetInFiles(deps.files, gone));
        const left = withoutItems(index, gone);
        if (left === null) return;
        const { header, body } = encodeIndex(left);
        await deps.files.write(header, body);
        index = left;
      };
      running = forgetting().finally(() => {
        running = null;
        if (again) {
          again = false;
          start();
        }
      });
      await running;
    },
    async search({ docs, concepts, explainers, query, mode, limit }) {
      const on = await enabled();
      const kdocs = docs.map(toKarta);
      const wordHits = textSearch(kdocs, query, limit);
      const conceptWords = wordConceptIds(concepts, query);
      const leftOut = leftOutPlaces();
      const explainerWords = explainers === undefined ? undefined : explainerSearch(explainers, query);
      const xWords = wordExplainers(explainers, query);
      const words = (fallback: Fallback | null): SearchAnswer => ({
        hits: wordHits.map((h) => withPicture(fromKarta(h), docs, "words", leftOut)),
        concepts: conceptHits(concepts, conceptWords, []),
        ...(xWords !== undefined ? { explainers: xWords } : {}),
        meaning: on ? "on" : "off",
        fallback,
      });
      if (!on || mode === "words") return words(null);
      if (indexedConcepts !== null && indexedConcepts !== conceptsKey(concepts)) changed();
      const held = index;
      if (held === undefined || held.items.length === 0) return words("building");
      let vector: Float32Array | undefined;
      try {
        const reply = await embedder.embed({ texts: [query], tag: "search", ...asked });
        vector = reply.vectors[0];
        if (vector === undefined || vector.length !== held.dimensions) throw new Error("the query vector does not fit the index");
      } catch (e) {
        const why = fallbackOf(e);
        deps.log("lara-server: search by meaning failed (" + why + "); answered with words");
        return words(why);
      }
      // The window is measured from the best hit of any kind: a strong concept leaves out a weak note.
      const best = searchVectors(held, vector, { k: 1 })[0]?.score ?? 0;
      const near = (kinds: IndexHit["kind"][], k: number): IndexHit[] =>
        searchVectors(held, vector as Float32Array, { kinds, k }).filter((h) => h.score > 0 && h.score >= best - MEANING_WINDOW);
      // Notes: places, as karta's docSearch folds them (two documents in one place are one hit).
      const items = docItems(kdocs);
      const docOf = new Map(items.map((item, i) => [item.id, kdocs[i] as KartaDoc]));
      const vectorPlaces: string[] = [];
      const firstDoc = new Map<string, KartaDoc>();
      for (const h of near(["section", "reading"], limit * 2)) {
        const doc = docOf.get(h.id);
        if (doc === undefined || firstDoc.has(placeOf(doc))) continue;
        firstDoc.set(placeOf(doc), doc);
        vectorPlaces.push(placeOf(doc));
      }
      const wordByPlace = new Map<string, SearchHit>();
      if (mode === "both") for (const h of wordHits) if (!wordByPlace.has(placeOf(h))) wordByPlace.set(placeOf(h), h);
      const fused = hybridRank({ words: [...wordByPlace.keys()], vectors: vectorPlaces, limit });
      const hits = fused.map((f) => {
        const score = Math.round(f.score * 1e6) / 1e6;
        const by: AnswerHit["by"] = f.wordRank !== undefined && f.vectorRank !== undefined ? "both" : f.vectorRank !== undefined ? "meaning" : "words";
        const word = wordByPlace.get(f.id);
        if (word !== undefined) return withPicture(fromKarta({ ...word, score }), docs, by, leftOut);
        const doc = firstDoc.get(f.id) as KartaDoc;
        return withPicture(fromKarta({ page: doc.page, section: doc.section, ...(doc.reading !== undefined ? { reading: doc.reading } : {}), snippet: leadSnippet(doc.text), score }), docs, by, leftOut);
      });
      const live = new Set(concepts.map((c) => c.id));
      const conceptMeaning = near(["concept"], MAX_CONCEPT_HITS * 2)
        .map((h) => h.id.slice(CONCEPT_MARK.length))
        .filter((id) => live.has(id));
      const liveX = new Set((explainers ?? []).map((x) => x.id));
      const xMeaning = near(["passage"], 10)
        .filter((h) => h.id.startsWith(EXPLAINER_MARK))
        .map((h) => h.id.slice(EXPLAINER_MARK.length))
        .filter((id) => liveX.has(id));
      const xs = explainers === undefined || explainerWords === undefined ? undefined : explainerHits(explainers, mode === "both" ? explainerWords : [], xMeaning);
      return { hits, concepts: conceptHits(concepts, mode === "both" ? conceptWords : [], conceptMeaning), ...(xs !== undefined ? { explainers: xs } : {}), meaning: "on", fallback: null };
    },
  };
}
