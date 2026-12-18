/**
 * The pixel size of a PNG, JPEG or WebP picture, read from its header. Tracing needs it, since a
 * traced point is a fraction of the picture across and down, and handstil's fromTraced measures
 * a letter in pixels. Nothing but the header is read; a picture whose header does not read, or
 * whose bytes are of another type than it was sent as, has no size.
 */

export type ImageType = "image/png" | "image/jpeg" | "image/webp";

export interface ImageSize {
  readonly type: ImageType;
  readonly width: number;
  readonly height: number;
}

const ascii = (b: Uint8Array, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const be16 = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
const be32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;
const le16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const le24 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);

function png(b: Uint8Array): ImageSize | null {
  if (b.length < 24 || !(b[0] === 0x89 && ascii(b, 1, "PNG\r\n\x1a\n")) || !ascii(b, 12, "IHDR")) return null;
  return { type: "image/png", width: be32(b, 16), height: be32(b, 20) };
}

/** The start-of-frame markers, which carry the size; the others in C0 to CF do not. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpeg(b: Uint8Array): ImageSize | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    while (b[i] === 0xff && i < b.length) i++;
    const marker = b[i]!;
    i++;
    // Markers without a length: the restarts, start of image and the temporary one.
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    if (marker === 0xd9 || i + 1 >= b.length) return null;
    const length = be16(b, i);
    if (length < 2) return null;
    if (SOF.has(marker)) return i + 6 < b.length ? { type: "image/jpeg", width: be16(b, i + 5), height: be16(b, i + 3) } : null;
    i += length;
  }
  return null;
}

function webp(b: Uint8Array): ImageSize | null {
  if (b.length < 30 || !ascii(b, 0, "RIFF") || !ascii(b, 8, "WEBP")) return null;
  if (ascii(b, 12, "VP8 ")) return { type: "image/webp", width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  if (ascii(b, 12, "VP8L")) {
    if (b[20] !== 0x2f) return null;
    const [b0, b1, b2, b3] = [b[21]!, b[22]!, b[23]!, b[24]!];
    return { type: "image/webp", width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
  }
  if (ascii(b, 12, "VP8X")) return { type: "image/webp", width: 1 + le24(b, 24), height: 1 + le24(b, 27) };
  return null;
}

/** The picture's type and size from its bytes; null when the header does not read or a side is 0. */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  const found = png(bytes) ?? jpeg(bytes) ?? webp(bytes);
  return found !== null && found.width > 0 && found.height > 0 ? found : null;
}

/** The bytes of base64 text (already checked to be base64). */
export function fromBase64(data: string): Uint8Array {
  const text = atob(data);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}
