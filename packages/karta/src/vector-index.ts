// A vector index as plain data, kept beside the JSON graph: one unit vector per item of text,
// exact cosine search, and updates that embed only what changed. karta never calls a model
// itself; the embedder is passed in, so every function here can be tested with a fake.

import type { Fault, Result } from "./types.ts";

export const VECTOR_KINDS = ["concept", "section", "reading", "passage"] as const;
/** concept: a graph concept. section: a notebook section. reading: handwriting read as text. passage: book text. */
export type VectorKind = (typeof VECTOR_KINDS)[number];

/**
 * What karta needs of an embedder. uttag's Embedder fits it, as does any object with this
 * shape, so karta does not depend on uttag.
 */
export interface TextEmbedder {
  /** The model asked for. When present, an index of another model is refused before anything is sent. */
  readonly id?: string;
  embed(request: {
    readonly texts: readonly string[];
    /** One place per text, present only when some text of the call has a picture. */
    readonly images?: readonly (PictureBytes | undefined)[];
    readonly dimensions?: number;
    readonly tag?: string;
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly vectors: readonly Float32Array[];
    readonly model: string;
  }>;
}

/** A picture's bytes as base64, the shape uttag's EmbedImage has. */
export interface PictureBytes {
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  readonly data: string;
}

/**
 * A picture that goes with a text (a marked page region, say). Its bytes are read only when the
 * item is embedded; key names its content (a hash of the bytes), so a new picture is a new item.
 */
export interface IndexPicture {
  readonly key: string;
  /** null when the picture cannot or should not be sent (gone, too large); the caption is used then. */
  readonly load: () => Promise<PictureBytes | null>;
  /** Said in place of the picture when it is left out, added to the text. */
  readonly caption: string;
}

/** One indexed piece of text. The vector has unit length, so a dot product is the cosine. */
export interface VectorItem {
  readonly id: string;
  readonly kind: VectorKind;
  /** textHash of the text (and the picture's key) the vector was made from. */
  readonly textHash: string;
  readonly vector: Float32Array;
  /** The item has a picture that was not sent: its vector is of the text and the caption. */
  readonly pictureLeftOut?: true;
}

export interface VectorIndex {
  /** The one model every vector came from. */
  readonly model: string;
  readonly dimensions: number;
  readonly items: readonly VectorItem[];
}

/** A text to index, as the caller has it now. */
export interface IndexText {
  readonly id: string;
  readonly kind: VectorKind;
  readonly text: string;
  /** A picture embedded with the text, for a multimodal embedder; the text may then be empty. */
  readonly picture?: IndexPicture;
}

/** The hash an item is kept under: its text's, or its text's and its picture's key together. */
export function itemHash(item: Pick<IndexText, "text" | "picture">): string {
  return item.picture === undefined ? textHash(item.text) : textHash(item.text + "\n[picture " + item.picture.key + "]");
}

export interface IndexHit {
  readonly id: string;
  readonly kind: VectorKind;
  /** Cosine similarity, from -1 to 1. */
  readonly score: number;
}

/** Vectors of one model cannot be compared with another's, so mixing them is refused. */
export class VectorModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VectorModelError";
  }
}

export function emptyIndex(model: string, dimensions: number): VectorIndex {
  if (model === "") throw new Error("emptyIndex: a model name is required");
  if (!Number.isInteger(dimensions) || dimensions < 1) throw new Error("emptyIndex: dimensions must be a positive integer");
  return { model, dimensions, items: [] };
}

/** 128 bits of SHA-256 of the text, as hex: enough that a changed text is never taken for the old one. */
export function textHash(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 32);
}

/** The vector scaled to length 1; a zero vector stays zero and scores 0 against everything. */
export function unit(vector: ArrayLike<number>): Float32Array {
  let norm = 0;
  for (let i = 0; i < vector.length; i++) norm += (vector[i] as number) ** 2;
  const out = new Float32Array(vector.length);
  const scale = norm === 0 ? 0 : 1 / Math.sqrt(norm);
  for (let i = 0; i < vector.length; i++) out[i] = (vector[i] as number) * scale;
  return out;
}

export interface UpdateOptions {
  /** Texts per embed call. Default 128; a failed call loses only its own batch. */
  readonly batchSize?: number;
  /**
   * A reduced vector size, asked of the embedder on every call. Only some models take it
   * (OpenAI's text-embedding-3 and later), so it is sent only when given; otherwise the
   * model's own length is used and checked. An index made with it needs it on every update
   * and search.
   */
  readonly dimensions?: number;
  /** Passed to the embedder for its ledger. Default "index". */
  readonly tag?: string;
  readonly signal?: AbortSignal;
  /** Send pictures with their texts. Default true; false sends each picture's caption instead. */
  readonly sendPictures?: boolean;
  /**
   * Whether a failed call that held pictures is the service refusing pictures: the batch is then
   * sent again with captions in place of pictures, and the update says picturesRefused.
   */
  readonly picturesRefused?: (error: unknown) => boolean;
}

export interface IndexUpdate {
  /** Undefined only when there was no index and nothing could be embedded yet. */
  readonly index: VectorIndex | undefined;
  /** Ids embedded in this update. */
  readonly embedded: readonly string[];
  /** Ids whose vector was kept because their text had not changed. */
  readonly kept: readonly string[];
  /** Ids dropped because they were no longer wanted, or their text is now empty. */
  readonly removed: readonly string[];
  /** A call with pictures was refused and sent again without them (see UpdateOptions.picturesRefused). */
  readonly picturesRefused?: true;
  /**
   * Set when an embed call failed. The index still holds every batch that succeeded; an item
   * that was not re-embedded keeps its old vector and old hash, so the next update tries it again.
   */
  readonly error?: unknown;
}

/**
 * Brings the index to the wanted texts: embeds only items that are new or whose text hash
 * changed, keeps the rest, drops what is no longer wanted. Refuses, before sending anything,
 * an embedder whose id names another model than the index's, and refuses any reply of
 * another model or length. Items come out in the order of wanted.
 */
export async function updateIndex(
  index: VectorIndex | undefined,
  wanted: readonly IndexText[],
  embedder: TextEmbedder,
  options: UpdateOptions = {},
): Promise<IndexUpdate> {
  const batchSize = options.batchSize ?? 128;
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error("updateIndex: batchSize must be a positive integer");
  const seen = new Set<string>();
  for (const w of wanted) {
    if (seen.has(w.id)) throw new Error(`updateIndex: the id "${w.id}" is wanted twice`);
    if (!(VECTOR_KINDS as readonly string[]).includes(w.kind)) throw new Error(`updateIndex: "${w.id}" has an unknown kind`);
    seen.add(w.id);
  }
  if (index !== undefined && embedder.id !== undefined && embedder.id !== index.model) {
    throw new VectorModelError(`the index holds vectors of ${index.model}; the embedder is ${embedder.id}`);
  }
  if (index !== undefined && options.dimensions !== undefined && options.dimensions !== index.dimensions) {
    throw new VectorModelError(`the index has ${index.dimensions} dimensions, not ${options.dimensions}`);
  }

  const old = new Map((index?.items ?? []).map((item) => [item.id, item]));
  const hashes = new Map(wanted.map((w) => [w.id, itemHash(w)]));
  // Every stored vector by the hash of what it was made from: a text that moved to another id,
  // or two items with one content, are embedded once.
  const byHash = new Map<string, VectorItem>();
  for (const item of index?.items ?? []) if (!byHash.has(item.textHash)) byHash.set(item.textHash, item);
  const fresh = new Map<string, VectorItem>();
  const kept: string[] = [];
  const todo: IndexText[] = [];
  const reuse = (w: IndexText, from: VectorItem): VectorItem => ({
    id: w.id,
    kind: w.kind,
    textHash: from.textHash,
    vector: from.vector,
    ...(from.pictureLeftOut ? { pictureLeftOut: true as const } : {}),
  });
  for (const w of wanted) {
    if (w.text.trim() === "" && w.picture === undefined) continue;
    const hash = hashes.get(w.id) as string;
    const before = old.get(w.id);
    const same = before !== undefined && before.textHash === hash ? before : byHash.get(hash);
    if (same !== undefined) {
      kept.push(w.id);
      fresh.set(w.id, same === before && before.kind === w.kind ? before : reuse(w, same));
    } else todo.push(w);
  }

  let model = index?.model ?? embedder.id;
  let dimensions = index?.dimensions ?? options.dimensions;
  // Sent only when the caller asked: models that cannot reduce their vectors refuse the field.
  const asked = options.dimensions;
  const embedded: string[] = [];
  let error: unknown;
  let picturesRefused = false;
  let sendPictures = options.sendPictures ?? true;
  // One call per distinct content: a later item of the same hash takes the first one's vector.
  const firstOf = new Map<string, IndexText>();
  const unique = todo.filter((w) => {
    const hash = hashes.get(w.id) as string;
    if (firstOf.has(hash)) return false;
    firstOf.set(hash, w);
    return true;
  });
  const send = async (batch: readonly IndexText[], pictures: boolean) => {
    const images: (PictureBytes | undefined)[] = [];
    const leftOut: boolean[] = [];
    const texts: string[] = [];
    for (const b of batch) {
      const bytes = pictures && b.picture !== undefined ? await b.picture.load() : null;
      images.push(bytes ?? undefined);
      const out = b.picture !== undefined && bytes === null;
      leftOut.push(out);
      texts.push(out ? (b.text.trim() === "" ? (b.picture as IndexPicture).caption : b.text + "\n" + (b.picture as IndexPicture).caption) : b.text);
    }
    const reply = await embedder.embed({
      texts,
      ...(images.some((i) => i !== undefined) ? { images } : {}),
      tag: options.tag ?? "index",
      ...(asked !== undefined ? { dimensions: asked } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
    return { reply, leftOut, hadPictures: images.some((i) => i !== undefined) };
  };
  for (let start = 0; start < unique.length; start += batchSize) {
    const batch = unique.slice(start, start + batchSize);
    try {
      const sent = await send(batch, sendPictures).catch(async (e: unknown) => {
        if (!sendPictures || !batch.some((b) => b.picture !== undefined) || options.picturesRefused?.(e) !== true) throw e;
        // The service may have turned the pictures away: the batch goes again with captions, and
        // only when that is taken are the pictures counted as refused, for this batch and the rest.
        const again = await send(batch, false);
        picturesRefused = true;
        sendPictures = false;
        return again;
      });
      const { reply, leftOut } = sent;
      const replyModel = embedder.id ?? reply.model;
      if (model !== undefined && replyModel !== model) {
        throw new VectorModelError(`the reply came from ${replyModel}; the index holds vectors of ${model}`);
      }
      if (reply.vectors.length !== batch.length) throw new VectorModelError(`the embedder gave ${reply.vectors.length} vectors for ${batch.length} texts`);
      const length = dimensions ?? reply.vectors[0]?.length;
      if (length === undefined || reply.vectors.some((v) => v.length !== length)) {
        throw new VectorModelError(`the embedder gave vectors of another length than ${length ?? "the index's"}`);
      }
      if (!reply.vectors.every(allFinite)) throw new VectorModelError("the embedder gave a vector holding a number that is not finite");
      model = replyModel;
      dimensions = length;
      batch.forEach((b, i) => {
        const item: VectorItem = {
          id: b.id,
          kind: b.kind,
          textHash: hashes.get(b.id) as string,
          vector: unit(reply.vectors[i] as Float32Array),
          ...(leftOut[i] ? { pictureLeftOut: true as const } : {}),
        };
        fresh.set(b.id, item);
        embedded.push(b.id);
      });
    } catch (e) {
      error = e;
      break;
    }
  }
  // The items that shared a content with one just embedded take its vector.
  for (const w of todo) {
    if (fresh.has(w.id)) continue;
    const first = fresh.get((firstOf.get(hashes.get(w.id) as string) as IndexText).id);
    if (first !== undefined && first.textHash === hashes.get(w.id)) {
      fresh.set(w.id, reuse(w, first));
      embedded.push(w.id);
    }
  }
  if (error !== undefined) {
    // What was not re-embedded keeps its old vector, under its old hash, so it is retried next time.
    for (const w of todo) {
      const before = old.get(w.id);
      if (!fresh.has(w.id) && before !== undefined) fresh.set(w.id, before);
    }
  }
  const removed = [...old.keys()].filter((id) => !fresh.has(id));
  if (model === undefined || dimensions === undefined) {
    // No index existed and nothing was embedded, so no model or length is known yet.
    return { index: undefined, embedded, kept, removed, ...(picturesRefused ? { picturesRefused: true as const } : {}), ...(error !== undefined ? { error } : {}) };
  }
  const items = wanted.map((w) => fresh.get(w.id)).filter((x): x is VectorItem => x !== undefined);
  return { index: { model, dimensions, items }, embedded, kept, removed, ...(picturesRefused ? { picturesRefused: true as const } : {}), ...(error !== undefined ? { error } : {}) };
}

export interface SearchOptions {
  /** How many hits; default 10. */
  readonly k?: number;
  /** Only items of these kinds. */
  readonly kinds?: readonly VectorKind[];
  /** Leave out these ids. */
  readonly exclude?: ReadonlySet<string>;
}

/**
 * Exact cosine search: every item is compared with the query, best first, ties by id.
 * Measured by bench/vector-search.ts with 1,024 dimensions and k 10: about 9 ms for 10,000
 * items and about 100 ms for 100,000. Fast enough for search as you type up to some tens of
 * thousands of items, and for a search on Enter up to about 100,000; past that, an
 * approximate index is worth its cost.
 */
export function searchVectors(index: VectorIndex, query: ArrayLike<number>, options: SearchOptions = {}): IndexHit[] {
  if (query.length !== index.dimensions) {
    throw new VectorModelError(`the query has ${query.length} dimensions; the index has ${index.dimensions}`);
  }
  if (!allFinite(query)) throw new VectorModelError("the query holds a number that is not finite");
  const k = options.k ?? 10;
  if (k <= 0) return [];
  const q = unit(query);
  const kinds = options.kinds !== undefined ? new Set(options.kinds) : undefined;
  const dims = index.dimensions;
  // A small k keeps the best so far, sorted worst first, so most items are turned away by one
  // comparison; a k near the whole index is cheaper as one sort.
  const keepAll = k * 8 >= index.items.length;
  const top: Scored[] = [];
  for (const item of index.items) {
    if (kinds !== undefined && !kinds.has(item.kind)) continue;
    if (options.exclude?.has(item.id)) continue;
    const v = item.vector;
    let dot = 0;
    for (let i = 0; i < dims; i++) dot += (q[i] as number) * (v[i] as number);
    const scored = { item, score: dot };
    if (keepAll) {
      top.push(scored);
      continue;
    }
    if (top.length === k && !better(scored, top[0] as Scored)) continue;
    let lo = 0;
    let hi = top.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (better(scored, top[mid] as Scored)) lo = mid + 1;
      else hi = mid;
    }
    top.splice(lo, 0, scored);
    if (top.length > k) top.shift();
  }
  const best = keepAll ? top.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0)).slice(0, k) : top.reverse();
  return best.map(({ item, score }) => ({ id: item.id, kind: item.kind, score }));
}

/** NaN or an infinity in a vector would make every score NaN and the ranking meaningless. */
function allFinite(vector: ArrayLike<number>): boolean {
  for (let i = 0; i < vector.length; i++) if (!Number.isFinite(vector[i])) return false;
  return true;
}

interface Scored {
  readonly item: VectorItem;
  readonly score: number;
}

function better(a: Scored, than: Scored): boolean {
  return a.score > than.score || (a.score === than.score && a.item.id < than.item.id);
}

/** Embeds the query with the index's model and searches. The query text is sent to the embedder. */
export async function searchText(
  index: VectorIndex,
  embedder: TextEmbedder,
  query: string,
  options: SearchOptions & {
    readonly tag?: string;
    readonly signal?: AbortSignal;
    /** The reduced size the index was made with, sent only when given; see UpdateOptions.dimensions. */
    readonly dimensions?: number;
  } = {},
): Promise<IndexHit[]> {
  if (embedder.id !== undefined && embedder.id !== index.model) {
    throw new VectorModelError(`the index holds vectors of ${index.model}; the embedder is ${embedder.id}`);
  }
  if (options.dimensions !== undefined && options.dimensions !== index.dimensions) {
    throw new VectorModelError(`the index has ${index.dimensions} dimensions, not ${options.dimensions}`);
  }
  if (query.trim() === "" || index.items.length === 0) return [];
  const reply = await embedder.embed({
    texts: [query],
    ...(options.dimensions !== undefined ? { dimensions: options.dimensions } : {}),
    tag: options.tag ?? "search",
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
  if ((embedder.id ?? reply.model) !== index.model) {
    throw new VectorModelError(`the reply came from ${reply.model}; the index holds vectors of ${index.model}`);
  }
  const vector = reply.vectors[0];
  if (vector === undefined) throw new VectorModelError("the embedder gave no vector for the query");
  return searchVectors(index, vector, options);
}

// The stored form: a small JSON header and one binary body of float32 numbers.

export const VECTOR_FORMAT = "karta-vectors" as const;
export const VECTOR_FORMAT_VERSION = 1 as const;

export interface VectorHeader {
  readonly format: typeof VECTOR_FORMAT;
  readonly version: typeof VECTOR_FORMAT_VERSION;
  readonly model: string;
  readonly dimensions: number;
  readonly count: number;
  /** The body's layout: count rows of dimensions float32 numbers, little-endian, in the order of items. */
  readonly body: "float32-le";
  readonly items: readonly { readonly id: string; readonly kind: VectorKind; readonly textHash: string; readonly pictureLeftOut?: true }[];
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** The index as a JSON header (two-space indent) and a binary body of count × dimensions float32, little-endian. */
export function encodeIndex(index: VectorIndex): { header: string; body: Uint8Array } {
  const header: VectorHeader = {
    format: VECTOR_FORMAT,
    version: VECTOR_FORMAT_VERSION,
    model: index.model,
    dimensions: index.dimensions,
    count: index.items.length,
    body: "float32-le",
    items: index.items.map(({ id, kind, textHash: hash, pictureLeftOut }) => ({ id, kind, textHash: hash, ...(pictureLeftOut ? { pictureLeftOut } : {}) })),
  };
  const body = new Uint8Array(index.items.length * index.dimensions * 4);
  if (LITTLE_ENDIAN) {
    const floats = new Float32Array(body.buffer);
    index.items.forEach((item, row) => {
      if (item.vector.length !== index.dimensions) throw new Error(`encodeIndex: "${item.id}" has a vector of the wrong length`);
      floats.set(item.vector, row * index.dimensions);
    });
  } else {
    const view = new DataView(body.buffer);
    index.items.forEach((item, row) => {
      item.vector.forEach((x, i) => view.setFloat32((row * index.dimensions + i) * 4, x, true));
    });
  }
  return { header: `${JSON.stringify(header, null, 2)}\n`, body };
}

/** Reads the stored form back, checking that header and body agree. */
export function decodeIndex(header: string, body: Uint8Array): Result<VectorIndex> {
  const fail = (message: string): Result<VectorIndex> => ({ ok: false, faults: [{ code: "bad-vectors", id: "(vectors)", message }] });
  let h: unknown;
  try {
    h = JSON.parse(header);
  } catch {
    return fail("the vector header is not JSON");
  }
  if (typeof h !== "object" || h === null) return fail("the vector header is not an object");
  const o = h as Record<string, unknown>;
  if (o.format !== VECTOR_FORMAT || o.version !== VECTOR_FORMAT_VERSION) return fail(`the header is not ${VECTOR_FORMAT} version ${VECTOR_FORMAT_VERSION}`);
  if (o.body !== "float32-le") return fail('the body layout must be "float32-le"');
  if (typeof o.model !== "string" || o.model === "") return fail("the header names no model");
  const dims = o.dimensions;
  const count = o.count;
  if (typeof dims !== "number" || !Number.isInteger(dims) || dims < 1) return fail("dimensions must be a positive integer");
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return fail("count must be a whole number");
  if (!Array.isArray(o.items) || o.items.length !== count) return fail("the header's items do not match its count");
  if (body.length !== count * dims * 4) return fail(`the body has ${body.length} bytes; ${count} × ${dims} float32 needs ${count * dims * 4}`);
  const faults: Fault[] = [];
  const ids = new Set<string>();
  // One aligned copy, so each row can be a view into it.
  const floats = new Float32Array(count * dims);
  if (LITTLE_ENDIAN) new Uint8Array(floats.buffer).set(body);
  else {
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    for (let i = 0; i < floats.length; i++) floats[i] = view.getFloat32(i * 4, true);
  }
  for (let i = 0; i < floats.length; i++) {
    if (!Number.isFinite(floats[i])) return fail(`the body's number ${i} (row ${Math.floor(i / dims)}) is not a finite number`);
  }
  const items: VectorItem[] = [];
  (o.items as unknown[]).forEach((raw, row) => {
    const it = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const { id, kind, textHash: hash } = it;
    if (typeof id !== "string" || typeof hash !== "string" || typeof kind !== "string" || !(VECTOR_KINDS as readonly string[]).includes(kind)) {
      faults.push({ code: "bad-vectors", id: `items[${row}]`, message: `items[${row}] needs an id, a known kind and a textHash` });
      return;
    }
    if (ids.has(id)) faults.push({ code: "bad-vectors", id, message: `${id}: the id is in the index twice` });
    ids.add(id);
    items.push({ id, kind: kind as VectorKind, textHash: hash, vector: floats.subarray(row * dims, (row + 1) * dims), ...(it.pictureLeftOut === true ? { pictureLeftOut: true as const } : {}) });
  });
  if (faults.length > 0) return { ok: false, faults };
  return { ok: true, value: { model: o.model, dimensions: dims, items } };
}
