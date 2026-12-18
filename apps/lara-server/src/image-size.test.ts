import { expect, test } from "bun:test";
import { fromBase64, imageSize } from "./image-size.ts";

const bytes = (...parts: Array<number[] | string>): Uint8Array =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];

test("a PNG's size is read from its IHDR chunk", () => {
  const png = bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR", [0, 0, 0x04, 0xb0, 0, 0, 0x03, 0x20], [8, 6, 0, 0, 0]);
  expect(imageSize(png)).toEqual({ type: "image/png", width: 1200, height: 800 });
});

test("a JPEG's size is read from its start-of-frame, past the segments before it", () => {
  const app0 = [0xff, 0xe0, 0, 16, ...Array.from({ length: 14 }, () => 0)];
  const sof2 = [0xff, 0xc2, 0, 17, 8, 0x02, 0x58, 0x03, 0x20, 3, ...Array.from({ length: 9 }, () => 0)];
  expect(imageSize(bytes([0xff, 0xd8], app0, sof2))).toEqual({ type: "image/jpeg", width: 800, height: 600 });
  // A table marker (C4) is not a frame, so it is skipped.
  const dht = [0xff, 0xc4, 0, 4, 0, 0];
  expect(imageSize(bytes([0xff, 0xd8], dht, sof2))).toEqual({ type: "image/jpeg", width: 800, height: 600 });
  expect(imageSize(bytes([0xff, 0xd8], [0xff, 0xd9]))).toBeNull();
});

test("a WebP's size is read from a VP8, VP8L or VP8X chunk", () => {
  const head = (chunk: string): number[] => [...bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [0, 0, 0, 0])];
  const vp8 = bytes(head("VP8 "), [0, 0, 0, 0x9d, 0x01, 0x2a], [0x40, 0x01, 0xf0, 0x00]);
  expect(imageSize(vp8)).toEqual({ type: "image/webp", width: 320, height: 240 });
  // VP8L packs width - 1 and height - 1 in 14 bits each: 99 and 49 here.
  const w = 99;
  const h = 49;
  const bits = w | (h << 14);
  const vp8l = bytes(head("VP8L"), [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff], [0, 0, 0, 0, 0]);
  expect(imageSize(vp8l)).toEqual({ type: "image/webp", width: 100, height: 50 });
  const vp8x = bytes(head("VP8X"), [0, 0, 0, 0], le24(1999), le24(2999));
  expect(imageSize(vp8x)).toEqual({ type: "image/webp", width: 2000, height: 3000 });
});

test("bytes that are no picture, a cut header or a side of 0 have no size", () => {
  expect(imageSize(new Uint8Array())).toBeNull();
  expect(imageSize(bytes("GIF89a", [1, 0, 1, 0]))).toBeNull();
  expect(imageSize(bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR", [0, 0, 0, 0, 0, 0, 0, 1]))).toBeNull();
  expect(imageSize(bytes([0x89], "PNG"))).toBeNull();
});

test("fromBase64 gives the bytes", () => {
  expect([...fromBase64(btoa("\x00\xff\x10"))]).toEqual([0, 255, 16]);
});
