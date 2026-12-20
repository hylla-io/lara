import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { BRAND_DIR, encodePng, RENDERS, sized } from "./brand-icons.ts";

test("encodePng writes a PNG of the pixels: RGBA, or RGB with alpha dropped", () => {
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 1, 2, 3, 0]);
  for (const rgb of [false, true]) {
    const png = encodePng(2, 2, rgba, rgb);
    const v = new DataView(png.buffer);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect([v.getUint32(16), v.getUint32(20), png[24], png[25]]).toEqual([2, 2, 8, rgb ? 2 : 6]);
    const idatLength = v.getUint32(33);
    const raw = inflateSync(png.subarray(41, 41 + idatLength));
    const row = rgb ? [0, 255, 0, 0, 0, 255, 0] : [0, 255, 0, 0, 255, 0, 255, 0, 128];
    expect([...raw.subarray(0, row.length)]).toEqual(row);
  }
  expect(() => encodePng(3, 3, rgba, false)).toThrow("not 3x3");
});

test("sized sets the drawing's width and height and keeps its viewBox", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">';
  expect(sized(svg, 180)).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="180" height="180">');
});

test("every render reads an SVG of the brand folder and writes a PNG that is there", () => {
  const files = readdirSync(BRAND_DIR);
  for (const r of RENDERS) expect({ out: r.out, from: files.includes(r.from), made: files.includes(r.out) }).toEqual({ out: r.out, from: true, made: true });
  expect(RENDERS.find((r) => r.out === "favicon-32.png")?.from).toBe("icon-small.svg");
  expect(RENDERS.find((r) => r.out === "icon-applet-512.png")).toEqual({ out: "icon-applet-512.png", from: "icon-small-square.svg", size: 512, scale: 1, opaque: true });
  expect(RENDERS.find((r) => r.out === "apple-touch-icon.png")).toEqual({ out: "apple-touch-icon.png", from: "icon-square.svg", size: 180, scale: 1, opaque: true });
});
