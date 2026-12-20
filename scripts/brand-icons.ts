#!/usr/bin/env bun
/**
 * Renders the brand PNGs in apps/lara-sida/site/brand/ from its SVGs, in headless WebKit (the
 * Playwright of tests/browser; no other dependency). Re-runnable: the same SVGs give the same bytes.
 *
 *   bun scripts/brand-icons.ts            (on the developer's Mac a heavy run: send it through heavy-run)
 *
 * Each SVG is drawn into a canvas at the target size; the pixels are written here as a PNG, RGB
 * when the picture must be opaque (apple-touch-icon, the full-bleed square, the maskable icon),
 * RGBA when its rounded corners are see-through.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const ROOT = join(import.meta.dir, "..");
export const BRAND_DIR = join(ROOT, "apps", "lara-sida", "site", "brand");
/** The navy field of the icon. */
export const NAVY = "#0F1C2E";

export interface Render {
  readonly out: string;
  readonly from: "icon.svg" | "icon-square.svg" | "icon-small.svg" | "icon-small-square.svg";
  readonly size: number;
  /** The share of the side the drawing takes, centred on the navy field (the maskable icon's safe zone). */
  readonly scale: number;
  /** Opaque: written as RGB, and refused if any pixel is see-through. */
  readonly opaque: boolean;
}

/**
 * Every PNG. The maskable icon draws the full-bleed square at 80% on the navy field, so the whole
 * drawing sits inside the central circle (radius 40% of the side) a platform may crop to.
 */
export const RENDERS: readonly Render[] = [
  { out: "favicon-32.png", from: "icon-small.svg", size: 32, scale: 1, opaque: false },
  { out: "icon-192.png", from: "icon.svg", size: 192, scale: 1, opaque: false },
  { out: "icon-512.png", from: "icon.svg", size: 512, scale: 1, opaque: false },
  { out: "apple-touch-icon.png", from: "icon-square.svg", size: 180, scale: 1, opaque: true },
  { out: "icon-square-512.png", from: "icon-square.svg", size: 512, scale: 1, opaque: true },
  { out: "icon-applet-512.png", from: "icon-small-square.svg", size: 512, scale: 1, opaque: true },
  { out: "icon-maskable-512.png", from: "icon-square.svg", size: 512, scale: 0.8, opaque: true },
];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A PNG of RGBA pixels (row by row, 4 bytes a pixel): RGBA, or RGB with alpha dropped when rgb is true. */
export function encodePng(width: number, height: number, rgba: Uint8Array, rgb: boolean): Uint8Array {
  if (rgba.length !== width * height * 4) throw new Error("the pixels are not " + width + "x" + height + " RGBA");
  const step = rgb ? 3 : 4;
  const raw = new Uint8Array(height * (1 + width * step));
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      raw[o++] = rgba[i]!;
      raw[o++] = rgba[i + 1]!;
      raw[o++] = rgba[i + 2]!;
      if (!rgb) raw[o++] = rgba[i + 3]!;
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, rgb ? 2 : 6, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The SVG with its width and height set to the target size, so it is drawn as a vector at that size. */
export function sized(svg: string, side: number): string {
  return svg.replace(/<svg([^>]*?) width="[0-9.]+" height="[0-9.]+"/, '<svg$1 width="' + side + '" height="' + side + '"');
}

/** The little of Playwright's WebKit this script uses; Playwright is tests/browser's, loaded by path. */
interface Drawer {
  setContent(html: string): Promise<void>;
  evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}
interface WebKit {
  launch(options: { headless: boolean }): Promise<{ newPage(options: { deviceScaleFactor: number }): Promise<Drawer>; close(): Promise<void> }>;
}

async function main(): Promise<void> {
  const playwright = join(ROOT, "tests", "browser", "node_modules", "playwright", "index.mjs");
  const { webkit } = (await import(playwright)) as { webkit: WebKit };
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    await page.setContent("<!doctype html><title>brand</title>");
    for (const r of RENDERS) {
      const side = Math.round(r.size * r.scale);
      const svg = sized(await readFile(join(BRAND_DIR, r.from), "utf8"), side);
      const b64 = await page.evaluate(
        async ({ svg, size, side, navy, field }: { svg: string; size: number; side: number; navy: string; field: boolean }) => {
          const img = new Image(side, side);
          img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg)));
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const g = canvas.getContext("2d")!;
          if (field) {
            g.fillStyle = navy;
            g.fillRect(0, 0, size, size);
          }
          const at = (size - side) / 2;
          g.drawImage(img, at, at, side, side);
          const px = g.getImageData(0, 0, size, size).data;
          let s = "";
          for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode(...px.subarray(i, i + 0x8000));
          return btoa(s);
        },
        { svg, size: r.size, side, navy: NAVY, field: r.scale !== 1 },
      );
      const rgba = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      if (r.opaque) {
        for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) throw new Error(r.out + " has a see-through pixel at " + ((i - 3) / 4));
      }
      const png = encodePng(r.size, r.size, rgba, r.opaque);
      await writeFile(join(BRAND_DIR, r.out), png);
      console.log(r.out + " " + r.size + "x" + r.size + " " + (r.opaque ? "RGB" : "RGBA") + " " + png.length + " bytes");
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.main) await main();
