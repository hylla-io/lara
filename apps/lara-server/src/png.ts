/**
 * The PNG a canvas conversion carries, checked before anything is stored or sent: base64 that
 * decodes, at most MAX_PNG_BYTES, a real PNG (the signature, an IHDR chunk first with valid
 * fields, every chunk whole with a correct checksum, an empty IEND chunk last and nothing after
 * it), and a size in pixels within the caps. A model
 * sees this picture and a person's browser shows it again, so only a picture that reads as PNG
 * from its own bytes is let through.
 */

export const MAX_PNG_BYTES = 6 * 1024 * 1024;
/** The base64 of MAX_PNG_BYTES. */
export const MAX_PNG_BASE64 = Math.ceil(MAX_PNG_BYTES / 3) * 4;
/** The longest side; a canvas region drawn at twice its size on a large screen fits. */
export const MAX_PNG_SIDE = 8192;
/** Most pixels in all: 16 million, a 4096 by 4096 square. */
export const MAX_PNG_PIXELS = 16_777_216;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type PngCheck =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly status: 400 | 413; readonly message: string };

let table: Uint32Array | null = null;

/** CRC-32 as PNG uses it (ISO 3309, polynomial 0xEDB88320). */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (table === null) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const be32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;
const tag = (b: Uint8Array, at: number): string => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

/** The bit depths each colour type allows (PNG specification, table 11.1). */
const DEPTHS: Readonly<Record<number, readonly number[]>> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/** Checks PNG bytes; the size in pixels comes from the picture's own header. */
export function checkPngBytes(bytes: Uint8Array): PngCheck {
  const bad = (message: string): PngCheck => ({ ok: false, status: 400, message });
  if (bytes.length > MAX_PNG_BYTES) return { ok: false, status: 413, message: "the picture is larger than 6 MiB; mark a smaller region" };
  if (bytes.length < 8 + 25 + 12 || !SIGNATURE.every((v, i) => bytes[i] === v)) return bad("the picture is not a PNG");
  if (be32(bytes, 8) !== 13 || tag(bytes, 12) !== "IHDR") return bad("the PNG does not start with its header chunk");
  if (crc32(bytes, 12, 29) !== be32(bytes, 29)) return bad("the PNG's header chunk is damaged");
  const width = be32(bytes, 16);
  const height = be32(bytes, 20);
  const depth = bytes[24]!;
  const colour = bytes[25]!;
  if (!(DEPTHS[colour] ?? []).includes(depth) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28]! > 1) return bad("the PNG's header has fields no PNG reader takes");
  if (width < 1 || height < 1) return bad("the PNG has no pixels");
  if (width > MAX_PNG_SIDE || height > MAX_PNG_SIDE || width * height > MAX_PNG_PIXELS) {
    return { ok: false, status: 413, message: "the picture is larger than " + MAX_PNG_SIDE + " pixels a side or " + MAX_PNG_PIXELS + " pixels in all" };
  }
  // Every chunk after the header, in order: its length, a type of four ASCII letters, its data
  // inside the bytes and a correct checksum, up to IEND, which must be empty and the very end.
  let at = 33;
  for (;;) {
    if (at + 12 > bytes.length) return bad("the PNG does not end with its end chunk");
    const length = be32(bytes, at);
    const type = tag(bytes, at + 4);
    if (length > 0x7fffffff || !/^[A-Za-z]{4}$/.test(type)) return bad("the PNG has a damaged chunk");
    const next = at + 12 + length;
    if (next > bytes.length) return bad("the PNG has a chunk longer than the picture");
    if (crc32(bytes, at + 4, at + 8 + length) !== be32(bytes, at + 8 + length)) return bad("the PNG has a damaged chunk");
    if (type === "IHDR") return bad("the PNG has a second header chunk");
    if (type === "IEND") {
      if (length !== 0) return bad("the PNG's end chunk is damaged");
      if (next !== bytes.length) return bad("the PNG has data after its end chunk");
      return { ok: true, bytes, width, height };
    }
    at = next;
  }
}

/** Decodes and checks a PNG sent as base64; width and height must be the picture's own. */
export function checkPngBase64(data: unknown, width: unknown, height: unknown): PngCheck {
  if (typeof data !== "string" || data.length === 0) return { ok: false, status: 400, message: "png must be the base64 of a PNG" };
  if (data.length > MAX_PNG_BASE64) return { ok: false, status: 413, message: "the picture is larger than 6 MiB; mark a smaller region" };
  if (data.length % 4 !== 0 || !BASE64.test(data)) return { ok: false, status: 400, message: "png must be the base64 of a PNG" };
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const checked = checkPngBytes(bytes);
  if (!checked.ok) return checked;
  if (width !== checked.width || height !== checked.height) {
    return { ok: false, status: 400, message: "width and height must be the PNG's own, " + checked.width + " by " + checked.height };
  }
  return checked;
}
