/** A photo made ready to send: its size cut down to what a reader needs, and its data URL split. */

export const PHOTO_MAX_SIDE = 2000;
/** The kinds the server's reader takes; a GIF would be refused there, so it is refused here first. */
const SENDABLE = new Set(["image/jpeg", "image/png", "image/webp"]);

/** The size to draw the photo at: its own, or scaled so the longer side is at most `max`. */
export function photoSize(width: number, height: number, max = PHOTO_MAX_SIDE): { readonly width: number; readonly height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** The media type and base64 data of a data URL, or undefined when it is not an image a reader takes. */
export function dataUrlParts(url: string): { readonly mediaType: string; readonly data: string } | undefined {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+=*)$/i.exec(url);
  if (!m) return undefined;
  const mediaType = m[1]!.toLowerCase();
  return SENDABLE.has(mediaType) ? { mediaType, data: m[2]! } : undefined;
}
