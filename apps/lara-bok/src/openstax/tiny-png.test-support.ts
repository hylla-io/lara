/** A tiny real PNG made in code (no book's picture): a white or clear ground with a black diagonal, for tests. */
import { deflateSync } from "node:zlib";

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (const x of b) c = TABLE[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: Uint8Array): number[] => {
  const td = new Uint8Array([...type].map((c) => c.charCodeAt(0)).concat([...data]));
  return [...u32(data.length), ...td, ...u32(crc(td))];
};

/** An RGBA PNG of w by h: a black line from corner to corner; the ground clear (transparent) or white. */
export function tinyPng(w = 24, h = 16, clear = true): Uint8Array<ArrayBuffer> {
  const rows: number[] = [];
  for (let y = 0; y < h; y++) {
    rows.push(0);
    for (let x = 0; x < w; x++) {
      const on = Math.abs(Math.round((x * (h - 1)) / Math.max(1, w - 1)) - y) <= 1;
      rows.push(...(on ? [0, 0, 0, 255] : clear ? [0, 0, 0, 0] : [255, 255, 255, 255]));
    }
  }
  const ihdr = new Uint8Array([...u32(w), ...u32(h), 8, 6, 0, 0, 0]);
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk("IHDR", ihdr), ...chunk("IDAT", new Uint8Array(deflateSync(new Uint8Array(rows)))), ...chunk("IEND", new Uint8Array())]);
}
