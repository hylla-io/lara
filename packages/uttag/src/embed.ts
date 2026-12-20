import { abortedError, causeText, isModelError, ModelError, withRequests } from "./errors.ts";
import { asRecord, numberOr } from "./record.ts";
import { checkedProviders, isOpenRouterUrl } from "./allowed-providers.ts";
import type { Usage } from "./types.ts";

/** A picture to embed with a text, as base64 bytes; sent as a data URI in an image_url part. */
export interface EmbedImage {
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  /** Base64 of the bytes, no "data:" prefix. */
  readonly data: string;
}

/** One call to an embedder: texts in, one vector per text out, in the same order. */
export interface EmbedRequest {
  /** Each text must be non-empty, unless a picture goes with it. */
  readonly texts: readonly string[];
  /**
   * Pictures for a multimodal model, one place per text (undefined for a text alone). A text
   * with a picture is sent as one input { content: [text part, image_url part] }, so the
   * model makes one joint vector of both.
   */
  readonly images?: readonly (EmbedImage | undefined)[];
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

/**
 * The version of the request's input shape. Raised whenever what a batch holding pictures looks
 * like changes, so a refusal remembered for an older shape is tried again (lara-server's search state).
 * 1: texts beside pictures were bare strings (OpenRouter refuses such a mixed list, 400 invalid_union).
 * 2: in a batch holding any picture, every input is a { content: [...] } object.
 */
export const EMBED_INPUT_SHAPE = 2;

/** OpenAI's documented cap on inputs in one request. */
export const OPENAI_MAX_BATCH_ITEMS = 2048;
const DEFAULT_BATCH_ITEMS = 256;
const DEFAULT_BATCH_CHARS = 200_000;

/**
 * Splits texts into batches in order, each within both caps; returns the batches' start indexes.
 * extra adds to a text's size (a picture's base64 length), so a request stays bounded.
 */
export function batchStarts(texts: readonly string[], maxItems: number, maxChars: number, extra?: readonly number[]): number[] {
  const starts: number[] = [];
  let items = 0;
  let chars = 0;
  texts.forEach((text, i) => {
    const size = text.length + (extra?.[i] ?? 0);
    if (i === 0 || items >= maxItems || (items > 0 && chars + size > maxChars)) {
      starts.push(i);
      items = 0;
      chars = 0;
    }
    items += 1;
    chars += size;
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
  const openRouter = isOpenRouterUrl(options.baseUrl);
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > OPENAI_MAX_BATCH_ITEMS) {
    throw new Error(`openAiEmbedder: maxBatchItems must be an integer from 1 to ${OPENAI_MAX_BATCH_ITEMS}`);
  }
  if (!(maxChars >= 1)) throw new Error("openAiEmbedder: maxBatchChars must be at least 1");

  async function send(batch: readonly string[], images: readonly (EmbedImage | undefined)[], request: EmbedRequest): Promise<{ status: number; body: string }> {
    if (request.signal?.aborted) throw abortedError();
    const key = await options.apiKey();
    const input = images.some((i) => i !== undefined) ? batch.map((text, i) => inputOf(text, images[i])) : batch;
    const body: Record<string, unknown> = { model: options.model, input, encoding_format: "float" };
    if (request.dimensions !== undefined) body.dimensions = request.dimensions;
    // OpenRouter's providers are checked against Lära's allowed list (allowed-providers.ts); none given keeps to it.
    const only = openRouter ? checkedProviders({ allowedProviders: options.allowedProviders }, "embed").allowedProviders : options.allowedProviders;
    if (only !== undefined) body.provider = { only: [...only], allow_fallbacks: false };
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
      return batchStarts(request.texts, maxItems, maxChars, pictureSizes(request)).length;
    },
    async embed(request) {
      if (request.images !== undefined && request.images.length !== request.texts.length) {
        throw new ModelError({ kind: "unsupported", message: "images must have one place per text" });
      }
      if (request.texts.some((t, i) => t === "" && request.images?.[i] === undefined)) {
        throw new ModelError({ kind: "unsupported", message: "an empty text cannot be embedded" });
      }
      if (request.dimensions !== undefined && !(Number.isInteger(request.dimensions) && request.dimensions >= 1)) {
        throw new ModelError({ kind: "unsupported", message: "dimensions must be a positive integer" });
      }
      // Checked before anything is sent; a refusal reaches no provider.
      if (openRouter) checkedProviders({ allowedProviders: options.allowedProviders }, "embed");
      const starts = batchStarts(request.texts, maxItems, maxChars, pictureSizes(request));
      const vectors: Float32Array[] = [];
      const models = new Set<string>();
      const providers = new Set<string>();
      let inputTokens = 0;
      let cost: number | undefined = 0;
      let sent = 0;
      let answered = 0;
      try {
        for (let b = 0; b < starts.length; b++) {
          const end = starts[b + 1] ?? request.texts.length;
          const batch = request.texts.slice(starts[b], end);
          sent += 1;
          const reply = await send(batch, (request.images ?? []).slice(starts[b], end), request);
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

/** The base64 length of each text's picture, 0 for none. */
function pictureSizes(request: EmbedRequest): number[] | undefined {
  return request.images?.map((i) => (i === undefined ? 0 : i.data.length + 32));
}

/**
 * One input of a batch that holds a picture: always { content: [text?, image_url?] }, the picture
 * as a data URI. A text without a picture is { content: [text] } too, never a bare string:
 * OpenRouter refuses a list that mixes strings and objects (400 invalid_union, "expected string,
 * received object"). A batch with no picture at all stays a list of strings.
 */
function inputOf(text: string, image: EmbedImage | undefined): unknown {
  if (image === undefined) return { content: [{ type: "text", text }] };
  const picture = { type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.data}` } };
  return { content: text === "" ? [picture] : [{ type: "text", text }, picture] };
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
