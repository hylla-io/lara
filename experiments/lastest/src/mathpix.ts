/**
 * Mathpix as a direct reader, over POST https://api.mathpix.com/v3/text (Mathpix API
 * reference, "Process Images", read 2026-12-17):
 * - headers app_id and app_key; a JSON body with src as a data URL of the base64 image;
 * - formats ["text"]: Mathpix Markdown text, inline math between math_inline_delimiters and
 *   display math between math_display_delimiters;
 * - metadata.improve_mathpix false: per their privacy and data retention pages, no image data or
 *   derived information is persisted to disk or cached, and results are only in the response;
 * - limits: a base64 image of at most 2 MB, a JSON body of at most 5 MB;
 * - the reply holds text, confidence (0..1) and request_id, or error and error_info.
 * Price (mathpix.com/pricing/api, same day): 0.002 US dollars an image for the first million.
 */
import type { Block } from "blicka";
import type { DirectRead, DirectReading } from "./contestants.ts";
import type { PageImage } from "./testset.ts";

export const MATHPIX_URL = "https://api.mathpix.com/v3/text";
export const MATHPIX_USD_PER_IMAGE = 0.002;
/** Their limit on a base64 image in the JSON body. */
export const MATHPIX_MAX_BASE64 = 2 * 1024 * 1024;

/** The part of fetch this adapter uses; the global fetch fits. */
export type MathpixFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ readonly status: number; text(): Promise<string> }>;

export interface MathpixOptions {
  readonly fetch: MathpixFetch;
  /** Read at each call, from the environment; never stored here. */
  readonly appId: () => string | undefined;
  readonly appKey: () => string | undefined;
  readonly usdPerImage?: number;
  readonly url?: string;
}

export type MathpixErrorKind = "no-credentials" | "too-large" | "unreachable" | "http" | "refused" | "bad-response";

/** A failed Mathpix read. The message is fixed: it never holds the key, the image or reply text. */
export class MathpixError extends Error {
  readonly kind: MathpixErrorKind;
  readonly status?: number;
  constructor(options: { kind: MathpixErrorKind; message: string; status?: number }) {
    super(`mathpix: ${options.message}`);
    this.name = "MathpixError";
    this.kind = options.kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

export function toBase64(data: Uint8Array): string {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64");
}

/** The request body. Only the image and fixed options: no file name, no id, no truth. */
export function mathpixBody(image: PageImage): Record<string, unknown> {
  return {
    src: `data:${image.mediaType};base64,${toBase64(image.data)}`,
    formats: ["text"],
    math_inline_delimiters: ["$", "$"],
    math_display_delimiters: ["\\[", "\\]"],
    rm_spaces: true,
    metadata: { improve_mathpix: false },
  };
}

const DISPLAY = /^(?:\\\[([\s\S]*)\\\]|\$\$([\s\S]*)\$\$)$/;
const INLINE_ALONE = /^\$([^$]+)\$$/;

/**
 * Mathpix text as blocks: a line that is only display math, or only one inline formula, is a
 * math block; display math may run over several lines; every other line is a text block,
 * inline math kept between dollar signs.
 */
export function textToBlocks(text: string, doubt: number): Block[] {
  const blocks: Block[] = [];
  const lines = text.split("\n").map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (line === "") continue;
    if ((line.startsWith("\\[") && !line.endsWith("\\]")) || (line === "$$")) {
      const close = line.startsWith("\\[") ? "\\]" : "$$";
      let j = i + 1;
      while (j < lines.length && !lines[j]!.endsWith(close)) j++;
      if (j < lines.length) {
        line = lines.slice(i, j + 1).join("\n");
        i = j;
      }
    }
    const display = DISPLAY.exec(line);
    const inline = INLINE_ALONE.exec(line);
    const latex = display ? (display[1] ?? display[2] ?? "") : inline ? inline[1]! : undefined;
    blocks.push(latex !== undefined ? { kind: "math", latex: latex.trim(), doubt, doubts: [] } : { kind: "text", text: line, doubt, doubts: [] });
  }
  return blocks;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** A DirectRead over Mathpix. Each call costs one image. */
export function mathpix(options: MathpixOptions): DirectRead {
  const price = options.usdPerImage ?? MATHPIX_USD_PER_IMAGE;
  const url = options.url ?? MATHPIX_URL;
  return async ({ image, signal }): Promise<DirectReading> => {
    const appId = options.appId();
    const appKey = options.appKey();
    if (!appId || !appKey) throw new MathpixError({ kind: "no-credentials", message: "the app id or app key is not set" });
    if (Math.ceil(image.data.byteLength / 3) * 4 > MATHPIX_MAX_BASE64) {
      throw new MathpixError({ kind: "too-large", message: "the image is over the 2 MB base64 limit" });
    }
    const body = mathpixBody(image);
    let reply: { status: number; text: string };
    try {
      const res = await options.fetch(url, {
        method: "POST",
        headers: { app_id: appId, app_key: appKey, "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
      reply = { status: res.status, text: await res.text() };
    } catch {
      // The cause is dropped: a fetch error may carry the request.
      throw new MathpixError({ kind: "unreachable", message: "could not reach the service" });
    }
    if (reply.status < 200 || reply.status > 299) {
      throw new MathpixError({ kind: "http", status: reply.status, message: `the service answered ${reply.status}` });
    }
    let data: Record<string, unknown> | undefined;
    try {
      data = record(JSON.parse(reply.text));
    } catch {
      data = undefined;
    }
    if (!data) throw new MathpixError({ kind: "bad-response", message: "the reply is not a JSON object" });
    if (data.error !== undefined || data.error_info !== undefined) {
      const id = record(data.error_info)?.id;
      const code = typeof id === "string" && /^[a-z_]{1,40}$/.test(id) ? id : "unknown";
      throw new MathpixError({ kind: "refused", message: `the service refused the image (${code})` });
    }
    const text = typeof data.text === "string" ? data.text : "";
    const confidence = typeof data.confidence === "number" ? Math.min(1, Math.max(0, data.confidence)) : undefined;
    return {
      blocks: textToBlocks(text, confidence === undefined ? 0 : 1 - confidence),
      usage: { inputTokens: 0, outputTokens: 0, costUsd: price },
      model: "mathpix-v3-text",
    };
  };
}
