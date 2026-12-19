import { ModelError } from "./errors.ts";
import type { EmbedImage, EmbedRequest, EmbedResponse, Embedder } from "./embed.ts";
import type { Model, Request, Response } from "./types.ts";

/** A scripted answer: a whole or partial response, an error to throw, or a function of the request. */
export type FakeStep =
  | (Partial<Response> & { readonly text: string })
  | ModelError
  | ((request: Request) => Response | Promise<Response>);

export interface FakeModel extends Model {
  /** Every request received, in order. */
  readonly requests: readonly Request[];
}

/** A Model for tests: answers from the script in order and records each request. */
export function fakeModel(script: readonly FakeStep[], options: { id?: string } = {}): FakeModel {
  const requests: Request[] = [];
  const id = options.id ?? "fake";
  return {
    id,
    requests,
    async complete(request) {
      requests.push(request);
      const step = script[requests.length - 1];
      if (step === undefined) {
        throw new Error(`fakeModel: no scripted step for call ${requests.length}`);
      }
      if (step instanceof ModelError) throw step;
      if (typeof step === "function") return step(request);
      return { usage: { inputTokens: 0, outputTokens: 0 }, model: id, ...step };
    },
  };
}

export interface FakeEmbedder extends Embedder {
  readonly id: string;
  /** Every request received, in order. */
  readonly requests: readonly EmbedRequest[];
}

export interface FakeEmbedderOptions {
  /** Default "fake-embedder". */
  readonly id?: string;
  /** Default 8; request.dimensions overrides it. */
  readonly dimensions?: number;
  /**
   * Fixed vectors for chosen texts, so a test can place texts near each other. Every other
   * text gets a vector from a hash of its text.
   */
  readonly vectors?: Readonly<Record<string, readonly number[]>>;
  /** Thrown on this call (1-based) instead of answering. */
  readonly failOn?: Readonly<Record<number, ModelError>>;
  /**
   * A vector for a text and its picture, checked before vectors; undefined falls through. A
   * text with a picture otherwise gets a hash of both, so the picture changes the vector.
   */
  readonly vectorOf?: (text: string, image: EmbedImage | undefined) => readonly number[] | undefined;
}

/**
 * An Embedder for tests: the same text always gives the same unit vector, made from a hash
 * of the text, so tests need no network and no model. Different texts are not near in any
 * meaningful way; use options.vectors where nearness matters.
 */
export function fakeEmbedder(options: FakeEmbedderOptions = {}): FakeEmbedder {
  const requests: EmbedRequest[] = [];
  const id = options.id ?? "fake-embedder";
  return {
    id,
    requests,
    maxRequests: () => 1,
    async embed(request): Promise<EmbedResponse> {
      requests.push(request);
      const fail = options.failOn?.[requests.length];
      if (fail !== undefined) throw fail;
      if (request.signal?.aborted) throw new ModelError({ kind: "aborted", message: "the call was aborted" });
      const dimensions = request.dimensions ?? options.dimensions ?? 8;
      const vectors = request.texts.map((text, i) => {
        const image = request.images?.[i];
        const fixed = options.vectorOf?.(text, image) ?? (image === undefined ? options.vectors?.[text] : undefined);
        if (fixed !== undefined) {
          if (fixed.length !== dimensions) throw new Error(`fakeEmbedder: the fixed vector for a text has ${fixed.length} dimensions, not ${dimensions}`);
          return Float32Array.from(fixed);
        }
        return hashVector(image === undefined ? text : text + " picture:" + image.data, dimensions);
      });
      const words = request.texts.reduce((n, t) => n + t.split(/\s+/u).filter((w) => w !== "").length, 0);
      return { vectors, model: id, usage: { inputTokens: words, outputTokens: 0, costUsd: 0 } };
    },
  };
}

/** A unit vector from an FNV-1a seed and an xorshift stream: deterministic across runs and machines. */
export function hashVector(text: string, dimensions: number): Float32Array {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  let s = h >>> 0 || 1;
  const out = new Float32Array(dimensions);
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    const x = s / 0x100000000 - 0.5;
    out[i] = x;
    norm += x * x;
  }
  const scale = norm === 0 ? 0 : 1 / Math.sqrt(norm);
  for (let i = 0; i < dimensions; i++) out[i] = (out[i] as number) * scale;
  return out;
}
