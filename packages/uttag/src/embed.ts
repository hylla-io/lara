import { abortedError, causeText, isModelError, ModelError, withRequests } from "./errors.ts";
import { asRecord, numberOr } from "./record.ts";
import type { Usage } from "./types.ts";

/** One call to an embedder: texts in, one vector per text out, in the same order. */
export interface EmbedRequest {
  /** Each text must be non-empty. */
  readonly texts: readonly string[];
  /** Ask for shorter vectors, where the model supports it (OpenAI's text-embedding-3 models do). */
  readonly dimensions?: number;
  readonly signal?: AbortSignal;
  /** What the call is for; the ledger groups spend by it. */
  readonly tag?: string;
}

export interface EmbedResponse {
  /** One vector per text, in the order of request.texts. All have the same length. */
  readonly vectors: Float32Array[];
  /** The model that made the vectors, as the provider names it. */
  readonly model: string;
  /** Every model that answered, when the batches named more than one. */
  readonly models?: readonly string[];
  readonly provider?: string;
  readonly providers?: readonly string[];
  /** outputTokens is always 0; costUsd is present only when every batch reported one. */
  readonly usage: Usage;
}

/**
 * The interface every embedding connection implements, beside Model.
 * Implementations throw ModelError for every failure.
 */
export interface Embedder {
  /** A stable name for this connection: the model it asks for. */
  readonly id?: string;
  /** The requests one call will send (one per batch); withEmbedLimits reserves them all. */
  maxRequests?(request: EmbedRequest): number;
  embed(request: EmbedRequest): Promise<EmbedResponse>;
}

export interface OpenAiEmbedderOptions {
  /** For example "https://api.openai.com/v1"; "/embeddings" is added. */
  readonly baseUrl: string;
  readonly model: string;
  /** Read at each request, so the key is never stored here. */
  readonly apiKey: () => string | Promise<string>;
  /** OpenRouter only: sent as provider: { only, allow_fallbacks: false }, as for chat. */
  readonly allowedProviders?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetch?: typeof fetch;
  /** Texts per request. Default 256; OpenAI takes at most 2048. */
  readonly maxBatchItems?: number;
  /**
   * Characters per request. Default 200,000: OpenAI caps a request at 300,000 tokens, and a
   * token is at least one character, so this cap keeps every batch under it. A single longer
   * text goes alone.
   */
  readonly maxBatchChars?: number;
}

/** OpenAI's documented cap on inputs in one request. */
export const OPENAI_MAX_BATCH_ITEMS = 2048;
const DEFAULT_BATCH_ITEMS = 256;
const DEFAULT_BATCH_CHARS = 200_000;

/** Splits texts into batches in order, each within both caps; returns the batches' start indexes. */
export function batchStarts(texts: readonly string[], maxItems: number, maxChars: number): number[] {
  const starts: number[] = [];
  let items = 0;
  let chars = 0;
  texts.forEach((text, i) => {
    if (i === 0 || items >= maxItems || (items > 0 && chars + text.length > maxChars)) {
      starts.push(i);
      items = 0;
      chars = 0;
    }
    items += 1;
    chars += text.length;
  });
  return starts;
}

/**
 * An Embedder over any OpenAI-compatible embeddings endpoint: POST {base}/embeddings with
 * { model, input: string[], encoding_format: "float", dimensions? }. Long lists are sent as
 * batches, one after another, so an abort stops between batches.
 */
export function openAiEmbedder(options: OpenAiEmbedderOptions): Embedder {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/embeddings`;
  const maxItems = options.maxBatchItems ?? DEFAULT_BATCH_ITEMS;
  const maxChars = options.maxBatchChars ?? DEFAULT_BATCH_CHARS;
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > OPENAI_MAX_BATCH_ITEMS) {
    throw new Error(`openAiEmbedder: maxBatchItems must be an integer from 1 to ${OPENAI_MAX_BATCH_ITEMS}`);
  }
  if (!(maxChars >= 1)) throw new Error("openAiEmbedder: maxBatchChars must be at least 1");

  async function send(batch: readonly string[], request: EmbedRequest): Promise<{ status: number; body: string }> {
    if (request.signal?.aborted) throw abortedError();
    const key = await options.apiKey();
    const body: Record<string, unknown> = { model: options.model, input: batch, encoding_format: "float" };
    if (request.dimensions !== undefined) body.dimensions = request.dimensions;
    if (options.allowedProviders !== undefined) body.provider = { only: [...options.allowedProviders], allow_fallbacks: false };
    const init: RequestInit = {
      method: "POST",
      headers: { ...options.headers, "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    };
    if (request.signal !== undefined) init.signal = request.signal;
    try {
      const res = await doFetch(url, init);
      return { status: res.status, body: await res.text() };
    } catch (cause) {
      if (request.signal?.aborted) throw abortedError();
      throw new ModelError({ kind: "unreachable", message: `could not reach ${url}`, detail: causeText(cause) });
    }
  }

  return {
    id: options.model,
    maxRequests(request) {
      return batchStarts(request.texts, maxItems, maxChars).length;
    },
    async embed(request) {
      if (request.texts.some((t) => t === "")) {
        throw new ModelError({ kind: "unsupported", message: "an empty text cannot be embedded" });
      }
      if (request.dimensions !== undefined && !(Number.isInteger(request.dimensions) && request.dimensions >= 1)) {
        throw new ModelError({ kind: "unsupported", message: "dimensions must be a positive integer" });
      }
      const starts = batchStarts(request.texts, maxItems, maxChars);
      const vectors: Float32Array[] = [];
      const models = new Set<string>();
      const providers = new Set<string>();
      let inputTokens = 0;
      let cost: number | undefined = 0;
      let sent = 0;
      let answered = 0;
      try {
        for (let b = 0; b < starts.length; b++) {
          const batch = request.texts.slice(starts[b], starts[b + 1] ?? request.texts.length);
          sent += 1;
          const reply = await send(batch, request);
          if (reply.status < 200 || reply.status > 299) {
            throw new ModelError({
              kind: "provider-error",
              status: reply.status,
              message: `the endpoint answered ${reply.status}`,
              detail: reply.body,
            });
          }
          const read = readEmbeddings(reply.body, batch.length, request.dimensions);
          vectors.push(...read.vectors);
          models.add(read.model ?? options.model);
          if (read.provider !== undefined) providers.add(read.provider);
          inputTokens += read.inputTokens;
          cost = cost !== undefined && read.costUsd !== undefined ? cost + read.costUsd : undefined;
          answered += 1;
        }
      } catch (error) {
        // The batches that answered were paid for, so their use travels with the error to the ledger.
        const spent = answered > 0 ? { inputTokens, ...(cost !== undefined ? { costUsd: cost } : {}) } : undefined;
        throw isModelError(error) ? withRequests(error, sent, spent) : error;
      }
      const length = vectors[0]?.length;
      if (vectors.some((v) => v.length !== length)) {
        throw new ModelError({ kind: "bad-response", message: "the batches returned vectors of different lengths", requests: sent });
      }
      const modelList = [...models];
      const providerList = [...providers];
      return {
        vectors,
        model: modelList.at(-1) ?? options.model,
        ...(modelList.length > 1 ? { models: modelList } : {}),
        ...(providerList.length > 0 ? { provider: providerList.at(-1) as string } : {}),
        ...(providerList.length > 1 ? { providers: providerList } : {}),
        usage: {
          inputTokens,
          outputTokens: 0,
          ...(cost !== undefined && sent > 0 ? { costUsd: cost } : {}),
          ...(sent !== 1 ? { requests: sent } : {}),
        },
      };
    },
  };
}

interface ReadBatch {
  vectors: Float32Array[];
  model?: string;
  provider?: string;
  inputTokens: number;
  costUsd?: number;
}

/** Reads one reply: { data: [{ index, embedding }], model, usage: { prompt_tokens } }. */
function readEmbeddings(body: string, expected: number, dimensions: number | undefined): ReadBatch {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    // The parser's message can quote the body, so it is kept only as detail.
    throw new ModelError({ kind: "bad-response", message: "the endpoint's reply is not JSON", detail: body });
  }
  const root = asRecord(data);
  const items = root?.data;
  if (!Array.isArray(items) || items.length !== expected) {
    throw new ModelError({ kind: "bad-response", message: "the reply does not hold one embedding per text", detail: body });
  }
  const vectors = new Array<Float32Array | undefined>(expected);
  for (const raw of items) {
    const item = asRecord(raw);
    const index = item?.index;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= expected || vectors[index] !== undefined) {
      throw new ModelError({ kind: "bad-response", message: "an embedding has a missing or repeated index" });
    }
    const vector = toVector(item?.embedding);
    if (vector === undefined || vector.length === 0) {
      throw new ModelError({ kind: "bad-response", message: "an embedding is not a list of numbers" });
    }
    if (dimensions !== undefined && vector.length !== dimensions) {
      throw new ModelError({ kind: "bad-response", message: `an embedding has ${vector.length} dimensions, not the ${dimensions} asked for` });
    }
    vectors[index] = vector;
  }
  const usage = asRecord(root?.usage);
  const cost = usage?.cost;
  return {
    vectors: vectors as Float32Array[],
    ...(typeof root?.model === "string" ? { model: root.model } : {}),
    ...(typeof root?.provider === "string" ? { provider: root.provider } : {}),
    inputTokens: numberOr(usage?.prompt_tokens, 0),
    ...(typeof cost === "number" && Number.isFinite(cost) ? { costUsd: cost } : {}),
  };
}

/** A float list, or a base64 string of little-endian float32 (what encoding_format "base64" gives). */
function toVector(value: unknown): Float32Array | undefined {
  if (Array.isArray(value)) {
    if (!value.every((x) => typeof x === "number" && Number.isFinite(x))) return undefined;
    return Float32Array.from(value as number[]);
  }
  if (typeof value === "string") {
    let bytes: string;
    try {
      bytes = atob(value);
    } catch {
      return undefined;
    }
    if (bytes.length % 4 !== 0) return undefined;
    const view = new DataView(new ArrayBuffer(bytes.length));
    for (let i = 0; i < bytes.length; i++) view.setUint8(i, bytes.charCodeAt(i));
    const out = new Float32Array(bytes.length / 4);
    for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
    return out;
  }
  return undefined;
}
