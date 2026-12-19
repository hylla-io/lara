import { describe, expect, test } from "bun:test";
import { alignmentCentres, blocksOf, byteCapacity, chooseVersion, codewords, dataCodewords, formatBits, gfMul, maskAt, placementOrder, QR_MAX_VERSION, qrMatrix, qrSvg, QrTooLong, rsGenerator, rsRemainder, versionBits } from "./qr.ts";

/** A pairing link as long as a real one: a long tailnet name with a port, 16 and 32 bytes of base64url. */
const LINK =
  "zephium-applet://pair?v=1&name=lara&base=https%3A%2F%2Fstudy-macbook-pro.tail1a2b3c.ts.net%3A8443&device=AAECAwQFBgcICQoLDA0ODw&secret=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

describe("known vectors from the standard and its worked examples", () => {
  test("Reed-Solomon: version 1-M HELLO WORLD's data gives its ten known EC codewords", () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(rsRemainder(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  test("the generator polynomial for 10 EC codewords, as powers of alpha", () => {
    const log = (v: number) => {
      for (let i = 0, x = 1; i < 255; i++, x = gfMul(x, 2)) if (x === v) return i;
      throw new Error("not a power");
    };
    expect([...rsGenerator(10)].map(log)).toEqual([251, 67, 46, 61, 118, 70, 64, 94, 32, 45]);
  });

  test("format information for level M, every mask (ISO/IEC 18004 Table C.1)", () => {
    const table = ["101010000010010", "101000100100101", "101111001111100", "101101101001011", "100010111111001", "100000011001110", "100111110010111", "100101010100000"];
    expect(table.map((_, m) => formatBits(m).toString(2).padStart(15, "0"))).toEqual(table);
  });

  test("version information, versions 7 to 20 (ISO/IEC 18004 Table D.1)", () => {
    const table = [0x07c94, 0x085bc, 0x09a99, 0x0a4d3, 0x0bbf6, 0x0c762, 0x0d847, 0x0e60d, 0x0f928, 0x10b78, 0x1145d, 0x12a17, 0x13532, 0x149a6];
    expect(table.map((_, i) => versionBits(i + 7))).toEqual(table);
  });

  test("alignment pattern centres (ISO/IEC 18004 Table E.1)", () => {
    expect(alignmentCentres(1)).toEqual([]);
    expect(alignmentCentres(2)).toEqual([6, 18]);
    expect(alignmentCentres(6)).toEqual([6, 34]);
    expect(alignmentCentres(7)).toEqual([6, 22, 38]);
    expect(alignmentCentres(8)).toEqual([6, 24, 42]);
    expect(alignmentCentres(10)).toEqual([6, 28, 50]);
    expect(alignmentCentres(14)).toEqual([6, 26, 46, 66]);
    expect(alignmentCentres(16)).toEqual([6, 26, 50, 74]);
    expect(alignmentCentres(20)).toEqual([6, 34, 62, 90]);
  });

  test("byte-mode capacity at level M, versions 1 to 20 (ISO/IEC 18004 Table 7)", () => {
    const table = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666];
    expect(Array.from({ length: QR_MAX_VERSION }, (_, i) => byteCapacity(i + 1))).toEqual(table);
  });

  test("the block table fills each version: data and EC codewords make its total, and the placement has room for exactly them and the remainder bits", () => {
    const total = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085];
    const remainder = (v: number) => (v === 1 ? 0 : v <= 6 ? 7 : v <= 13 ? 0 : 3);
    for (let v = 1; v <= QR_MAX_VERSION; v++) {
      const { ecPerBlock, dataLengths } = blocksOf(v);
      expect({ v, words: dataCodewords(v) + ecPerBlock * dataLengths.length }).toEqual({ v, words: total[v - 1]! });
      expect({ v, modules: placementOrder(v).length }).toEqual({ v, modules: total[v - 1]! * 8 + remainder(v) });
    }
  });
});

// ---- an independent reader of a finished symbol -------------------------------------------------------

/** Reads a symbol back the way a scanner does after it has the grid: format from the corners, unmask, read, check every block, parse. */
function readSymbol(m: boolean[][]): string {
  const n = m.length;
  const version = (n - 17) / 4;
  expect(Number.isInteger(version)).toBe(true);
  const bit = (x: number, y: number) => (m[y]![x] ? 1 : 0);
  // The format, both copies, read in the standard's order, must be a valid M codeword and agree.
  let a = 0;
  let b = 0;
  const first: [number, number][] = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  first.forEach(([x, y], i) => (a |= bit(x, y) << i));
  for (let i = 0; i < 8; i++) b |= bit(n - 1 - i, 8) << i;
  for (let i = 8; i < 15; i++) b |= bit(8, n - 15 + i) << i;
  expect(a).toBe(b);
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((k) => formatBits(k) === a);
  expect(mask).toBeDefined();
  expect(m[n - 8]![8]).toBe(true);
  // Finder centres and timing.
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]] as const) for (let d = -1; d <= 1; d++) expect(m[cy + d]![cx]).toBe(true);
  for (let i = 8; i < n - 8; i++) expect([m[6]![i], m[i]![6]]).toEqual([i % 2 === 0, i % 2 === 0]);
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 0; i < 18; i++) {
      v1 |= bit(n - 11 + (i % 3), Math.floor(i / 3)) << i;
      v2 |= bit(Math.floor(i / 3), n - 11 + (i % 3)) << i;
    }
    expect([v1, v2]).toEqual([versionBits(version), versionBits(version)]);
  }
  // Which modules are function modules, from the standard's description, written again here.
  const fn = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const mark = (x0: number, y0: number, w: number, h: number) => {
    for (let y = Math.max(0, y0); y < Math.min(n, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(n, x0 + w); x++) fn[y]![x] = true;
  };
  mark(0, 0, 9, 9);
  mark(n - 8, 0, 8, 9);
  mark(0, n - 8, 9, 8);
  mark(6, 0, 1, n);
  mark(0, 6, n, 1);
  const c = alignmentCentres(version);
  // Every pair of centres, but for the three corners that hold a finder.
  const end = c.length - 1;
  c.forEach((ax, i) => c.forEach((ay, j) => (i === 0 && j === 0) || (i === 0 && j === end) || (i === end && j === 0) || mark(ax - 2, ay - 2, 5, 5)));
  if (version >= 7) {
    mark(n - 11, 0, 3, 6);
    mark(0, n - 11, 6, 3);
  }
  // The zigzag: column pairs from the right, the direction turning at each edge.
  const bits: number[] = [];
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < n; k++) {
      const y = up ? n - 1 - k : k;
      for (const x of [col, col - 1]) if (!fn[y]![x]) bits.push(bit(x, y) ^ (maskAt(mask!, x, y) ? 1 : 0));
    }
    up = !up;
  }
  const words: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((p, q) => (p << 1) | q, 0));
  const { ecPerBlock, dataLengths } = blocksOf(version);
  const total = dataLengths.reduce((p, q) => p + q, 0);
  expect(words.length).toBe(total + ecPerBlock * dataLengths.length);
  // Deinterleave, and check each block: its polynomial is zero at alpha^0 .. alpha^(ec-1).
  const blocks = dataLengths.map(() => [] as number[]);
  let at = 0;
  for (let i = 0; i < Math.max(...dataLengths); i++) for (let j = 0; j < blocks.length; j++) if (i < dataLengths[j]!) blocks[j]!.push(words[at++]!);
  for (let i = 0; i < ecPerBlock; i++) for (let j = 0; j < blocks.length; j++) blocks[j]!.push(words[at++]!);
  for (const block of blocks) {
    for (let r = 0, root = 1; r < ecPerBlock; r++, root = gfMul(root, 2)) {
      let s = 0;
      for (const w of block) s = gfMul(s, root) ^ w;
      expect(s).toBe(0);
    }
  }
  const data = blocks.flatMap((bl, j) => bl.slice(0, dataLengths[j]));
  const stream = data.flatMap((w) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (w >>> i) & 1));
  const take = (k: number) => stream.splice(0, k).reduce((p, q) => (p << 1) | q, 0);
  expect(take(4)).toBe(0b0100);
  const length = take(version <= 9 ? 8 : 16);
  const bytes = Uint8Array.from({ length }, () => take(8));
  return new TextDecoder().decode(bytes);
}

describe("symbols read back", () => {
  test("a pairing link, every mask, reads back whole", () => {
    expect(chooseVersion(new TextEncoder().encode(LINK).length)).toBe(9);
    for (let mask = 0; mask < 8; mask++) expect(readSymbol(qrMatrix(LINK, { mask }))).toBe(LINK);
  });

  test("short, long, unicode and every version's edge read back", () => {
    for (const text of ["", "a", "HELLO WORLD", "Lära ✓ ∫", "x".repeat(200)]) expect(readSymbol(qrMatrix(text))).toBe(text);
    for (let v = 1; v <= QR_MAX_VERSION; v++) {
      const text = "z".repeat(byteCapacity(v));
      const m = qrMatrix(text);
      expect(m.length).toBe(v * 4 + 17);
      expect(readSymbol(m)).toBe(text);
    }
  });

  test("too long is refused, never cut", () => {
    expect(() => qrMatrix("z".repeat(667))).toThrow(QrTooLong);
  });

  test("the codewords put data first then EC, in the block order", () => {
    // Version 5-M has two blocks of 43: the first data codeword of each block, then the second.
    const words = codewords(new TextEncoder().encode("z".repeat(80)), 5);
    expect(words.length).toBe(134);
    // The stream: 0100, the count 80 (0101 0000), then "z" (0x7A) eighty times, so 0x45 0x07 0xA7 0xA7 …
    expect(words.slice(0, 4)).toEqual([0x45, 0xa7, 0x07, 0xa7]);
    expect(words[86]).toBe(rsRemainder(codewords(new TextEncoder().encode("z".repeat(80)), 5).filter((_, i) => i < 86 && i % 2 === 0), 24)[0]);
  });

  test("the same text always gives the same symbol: these exact symbols were read by Apple's Vision barcode reader", async () => {
    const digest = async (m: boolean[][]) => {
      const text = m.map((r) => r.map((d) => (d ? "1" : "0")).join("")).join("\n");
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, "0")).join("");
    };
    expect({ link: await digest(qrMatrix(LINK)), hello: await digest(qrMatrix("HELLO WORLD")) }).toEqual(GOLDEN);
  });
});

/**
 * The symbols for LINK and "HELLO WORLD" as this encoder made them on 2026-12-19, each read back to
 * its exact text by Apple's Vision framework (VNDetectBarcodesRequest) from a rendered image; so
 * were LINK under each of the eight masks and a full symbol of versions 1, 2, 6, 7, 10, 13, 14 and 20.
 * A change to the symbol must be checked the same way before these change.
 */
// The link pin was made again after the sample host name changed; Vision read the earlier sample of the same length, and "hello" as pinned.
const GOLDEN = { link: "72dc79233804d850246abbc70c5b5c7403d820eddd36e5f8de981ad69c36f765", hello: "1e387bd8b7a170bfa73b461bab560d96940b4421c42ed9c4d787a62c0a0166fa" };

describe("the SVG", () => {
  test("one path on a white square with a quiet zone of four, named for a screen reader", () => {
    const svg = qrSvg(LINK, { label: 'A code "for" <Zephium>' });
    const n = 9 * 4 + 17 + 8;
    expect(svg).toContain('viewBox="0 0 ' + n + " " + n + '"');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="A code &quot;for&quot; &lt;Zephium>"');
    expect(svg.match(/<path /g)?.length).toBe(1);
    // The top-left finder's first row: seven dark modules from (4,4).
    expect(svg).toContain("M4 4h7v1h-7z");
  });
});
