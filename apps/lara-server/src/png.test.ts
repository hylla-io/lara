import { expect, test } from "bun:test";
import { checkPngBase64, checkPngBytes, crc32, MAX_PNG_BASE64, MAX_PNG_PIXELS, MAX_PNG_SIDE } from "./png.ts";
import { pngBytes, toBase64 } from "./test-fakes.ts";

test("crc32 matches the PNG specification's check value", () => {
  expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
});

test("a real PNG passes with its own size; its width and height must match", () => {
  const png = pngBytes(300, 120);
  const ok = checkPngBase64(toBase64(png), 300, 120);
  expect(ok.ok && [ok.width, ok.height, ok.bytes.length]).toEqual([300, 120, png.length]);
  expect(checkPngBase64(toBase64(png), 301, 120)).toEqual({ ok: false, status: 400, message: "width and height must be the PNG's own, 300 by 120" });
});

test("what is not a PNG, or a damaged one, is refused before anything is kept", () => {
  const good = pngBytes(10, 10);
  const flip = (at: number): Uint8Array => {
    const b = good.slice();
    b[at] = b[at]! ^ 0xff;
    return b;
  };
  const cases: Array<[string, Uint8Array]> = [
    ["a JPEG header", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...good.subarray(4)])],
    ["a damaged signature", flip(1)],
    ["a damaged header checksum", flip(30)],
    ["a damaged header field", flip(20)],
    ["no end chunk", good.subarray(0, good.length - 12)],
    ["a bit depth no PNG has", pngBytes(10, 10, { depth: 3 })],
    ["a colour type no PNG has", pngBytes(10, 10, { colour: 5 })],
    ["no pixels", pngBytes(0, 10)],
    ["too short", good.subarray(0, 20)],
    // Every chunk is walked, not just the first and the last.
    ["a damaged data chunk", flip(33 + 8)],
    ["a damaged chunk checksum", flip(good.length - 13)],
    ["data after the end chunk", new Uint8Array([...good, 0, 0, 0, 0])],
    ["a chunk type that is not letters", flip(33 + 4)],
    ["a chunk longer than the picture", (() => {
      const b = good.slice();
      b[33] = 0x00;
      b[34] = 0x10;
      return b;
    })()],
    ["a second header chunk", (() => {
      const ihdr = good.subarray(8, 33);
      return new Uint8Array([...good.subarray(0, 33), ...ihdr, ...good.subarray(33)]);
    })()],
  ];
  for (const [what, bytes] of cases) expect({ what, status: (checkPngBytes(bytes) as { status?: number }).status }).toEqual({ what, status: 400 });
});

test("size caps: bytes, a side, pixels in all", () => {
  expect(checkPngBytes(pngBytes(MAX_PNG_SIDE, 2)).ok).toBe(true);
  expect((checkPngBytes(pngBytes(MAX_PNG_SIDE + 1, 2)) as { status?: number }).status).toBe(413);
  expect(MAX_PNG_SIDE * MAX_PNG_SIDE > MAX_PNG_PIXELS).toBe(true);
  expect((checkPngBytes(pngBytes(MAX_PNG_SIDE, MAX_PNG_SIDE)) as { status?: number }).status).toBe(413);
  expect((checkPngBase64("A".repeat(MAX_PNG_BASE64 + 4), 1, 1) as { status?: number }).status).toBe(413);
  expect((checkPngBytes(new Uint8Array(6 * 1024 * 1024 + 1)) as { status?: number }).status).toBe(413);
});

test("base64 that does not read is a bad request", () => {
  for (const data of ["", "not base64!", "abc", 12, null]) expect((checkPngBase64(data, 1, 1) as { status?: number }).status).toBe(400);
});
