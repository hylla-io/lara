/**
 * A small QR code encoder: byte mode, error correction level M, versions 1 to 20 (up to 666
 * bytes; a pairing link is about 200). It follows ISO/IEC 18004: the bit stream, Reed-Solomon
 * error correction over GF(256) with the polynomial 0x11D, the blocks interleaved, the function
 * patterns, the zigzag placement, the eight masks scored by the four penalty rules, and the
 * format and version information with their BCH codes. No package: it is short enough to check.
 *
 * qrMatrix gives the modules (true is dark); qrSvg draws them as one path with a quiet zone of 4.
 */

/** Per version 1..20 at level M: [EC codewords per block, blocks in group 1, data codewords in each, blocks in group 2, data codewords in each]. */
const M_BLOCKS: readonly (readonly [number, number, number, number, number])[] = [
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
  [30, 1, 50, 4, 51],
  [22, 6, 36, 2, 37],
  [22, 8, 37, 1, 38],
  [24, 4, 40, 5, 41],
  [24, 5, 41, 5, 42],
  [28, 7, 45, 3, 46],
  [28, 10, 46, 1, 47],
  [26, 9, 43, 4, 44],
  [26, 3, 44, 11, 45],
  [26, 3, 41, 13, 42],
];

export const QR_MAX_VERSION = M_BLOCKS.length;

/** Level M's two format bits (L 01, M 00, Q 11, H 10). */
const M_FORMAT_BITS = 0b00;

export class QrTooLong extends Error {
  override name = "QrTooLong";
}

/** The blocks of a version at level M. */
export function blocksOf(version: number): { ecPerBlock: number; dataLengths: number[] } {
  const row = M_BLOCKS[version - 1];
  if (row === undefined) throw new RangeError("version " + version + " is not supported");
  const [ec, n1, d1, n2, d2] = row;
  return { ecPerBlock: ec, dataLengths: [...Array<number>(n1).fill(d1), ...Array<number>(n2).fill(d2)] };
}

export const dataCodewords = (version: number): number => blocksOf(version).dataLengths.reduce((a, b) => a + b, 0);

/** The bits of the character count in byte mode. */
const countBits = (version: number): number => (version <= 9 ? 8 : 16);

/** How many bytes fit in byte mode at level M. */
export function byteCapacity(version: number): number {
  return Math.floor((dataCodewords(version) * 8 - 4 - countBits(version)) / 8);
}

/** The smallest version that holds the bytes; throws QrTooLong past version 20. */
export function chooseVersion(length: number): number {
  for (let v = 1; v <= QR_MAX_VERSION; v++) if (byteCapacity(v) >= length) return v;
  throw new QrTooLong("too long for a QR code here: " + length + " bytes");
}

// ---- GF(256) and Reed-Solomon ---------------------------------------------------------------------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}

export function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!;
}

/** The generator polynomial of the degree, highest power first without its leading 1: (x - a^0)(x - a^1)...(x - a^(degree-1)). */
export function rsGenerator(degree: number): Uint8Array {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, EXP[i]!);
    }
    poly = next;
  }
  return Uint8Array.from(poly.slice(1));
}

/** The error correction codewords of one block: the remainder of data * x^degree divided by the generator. */
export function rsRemainder(data: readonly number[], degree: number): number[] {
  const gen = rsGenerator(degree);
  const rem = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift()!;
    rem.push(0);
    for (let i = 0; i < degree; i++) rem[i] = rem[i]! ^ gfMul(gen[i]!, factor);
  }
  return rem;
}

// ---- the codewords --------------------------------------------------------------------------------

/** The data codewords: mode 0100, the count, the bytes, the terminator, then 0xEC 0x11 padding. */
export function dataStream(bytes: Uint8Array, version: number): number[] {
  const capacity = dataCodewords(version);
  const bits: number[] = [];
  const put = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, countBits(version));
  for (const b of bytes) put(b, 8);
  if (bits.length > capacity * 8) throw new QrTooLong("the bytes do not fit version " + version);
  put(0, Math.min(4, capacity * 8 - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Every codeword in symbol order: the data interleaved across the blocks, then their error correction. */
export function codewords(bytes: Uint8Array, version: number): number[] {
  const data = dataStream(bytes, version);
  const { ecPerBlock, dataLengths } = blocksOf(version);
  const blocks: number[][] = [];
  let at = 0;
  for (const n of dataLengths) {
    blocks.push(data.slice(at, at + n));
    at += n;
  }
  const ecs = blocks.map((b) => rsRemainder(b, ecPerBlock));
  const out: number[] = [];
  const longest = Math.max(...dataLengths);
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ecPerBlock; i++) for (const e of ecs) out.push(e[i]!);
  return out;
}

// ---- the symbol -----------------------------------------------------------------------------------

/** The centres of the alignment patterns on each axis (ISO/IEC 18004 Annex E). */
export function alignmentCentres(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

/** The 15 format bits of level M and a mask: BCH(15,5) with 0x537, XORed with 0x5412. */
export function formatBits(mask: number): number {
  const data = (M_FORMAT_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** The 18 version bits for version 7 and up: BCH(18,6) with 0x1F25. */
export function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Whether mask m darkens the data module at column x, row y. */
export const maskAt = (m: number, x: number, y: number): boolean => MASKS[m]!(x, y);

class Grid {
  readonly size: number;
  readonly dark: boolean[][];
  readonly fixed: boolean[][];
  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.dark = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fixed = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }
  /** Column x, row y. */
  set(x: number, y: number, dark: boolean): void {
    this.dark[y]![x] = dark;
    this.fixed[y]![x] = true;
  }
  finder(cx: number, cy: number): void {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= this.size || y >= this.size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        this.set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  alignment(cx: number, cy: number): void {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  /** The two copies of the format bits, and the dark module. */
  format(mask: number): void {
    const bits = formatBits(mask);
    const bit = (i: number): boolean => ((bits >>> i) & 1) === 1;
    const n = this.size;
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
    this.set(8, 7, bit(6));
    this.set(8, 8, bit(7));
    this.set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.set(8, n - 15 + i, bit(i));
    this.set(8, n - 8, true);
  }
  versionInfo(): void {
    if (this.version < 7) return;
    const bits = versionBits(this.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.set(a, b, dark);
      this.set(b, a, dark);
    }
  }
}

/** The function patterns of a version, with the format area reserved (mask 0 bits, replaced later). */
function functionPatterns(version: number): Grid {
  const g = new Grid(version);
  const n = g.size;
  for (let i = 0; i < n; i++) {
    g.set(6, i, i % 2 === 0);
    g.set(i, 6, i % 2 === 0);
  }
  g.finder(3, 3);
  g.finder(n - 4, 3);
  g.finder(3, n - 4);
  const centres = alignmentCentres(version);
  const last = centres.length - 1;
  for (let i = 0; i < centres.length; i++) {
    for (let j = 0; j < centres.length; j++) {
      // The three corners with a finder pattern have no alignment pattern.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      g.alignment(centres[i]!, centres[j]!);
    }
  }
  g.format(0);
  g.versionInfo();
  return g;
}

/** The data modules in placement order: two columns at a time from the right, up then down, skipping the timing column. */
export function placementOrder(version: number): [number, number][] {
  const g = functionPatterns(version);
  const n = g.size;
  const out: [number, number][] = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) {
      const upward = ((right + 1) & 2) === 0;
      const y = upward ? n - 1 - k : k;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (!g.fixed[y]![x]) out.push([x, y]);
      }
    }
  }
  return out;
}

/** The penalty score of a finished symbol (ISO/IEC 18004 7.8.3), lower is better. */
export function penalty(dark: readonly (readonly boolean[])[]): number {
  const n = dark.length;
  let score = 0;
  const at = (x: number, y: number, vertical: boolean): boolean => (vertical ? dark[x]![y]! : dark[y]![x]!);
  const finderLike = [true, false, true, true, true, false, true];
  for (const vertical of [false, true]) {
    for (let y = 0; y < n; y++) {
      // Rule 1: five or more in a row.
      let run = 1;
      for (let x = 1; x <= n; x++) {
        if (x < n && at(x, y, vertical) === at(x - 1, y, vertical)) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      // Rule 3: 1:1:3:1:1 with four light modules on one side (the outside of the symbol counts as light).
      const light = (x: number): boolean => x < 0 || x >= n || !at(x, y, vertical);
      for (let x = 0; x + 7 <= n; x++) {
        let match = true;
        for (let k = 0; k < 7 && match; k++) match = at(x + k, y, vertical) === finderLike[k];
        if (!match) continue;
        const before = light(x - 1) && light(x - 2) && light(x - 3) && light(x - 4);
        const after = light(x + 7) && light(x + 8) && light(x + 9) && light(x + 10);
        if (before || after) score += 40;
      }
    }
  }
  // Rule 2: each 2x2 block of one colour.
  for (let y = 0; y + 1 < n; y++) {
    for (let x = 0; x + 1 < n; x++) {
      const c = dark[y]![x];
      if (dark[y]![x + 1] === c && dark[y + 1]![x] === c && dark[y + 1]![x + 1] === c) score += 3;
    }
  }
  // Rule 4: how far the dark share is from half, in steps of 5%.
  let count = 0;
  for (const row of dark) for (const d of row) if (d) count++;
  score += Math.floor(Math.abs((count * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

/** The symbol with the given mask, or the one the penalty rules choose. */
export function qrMatrix(text: string, options: { mask?: number } = {}): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersion(bytes.length);
  const words = codewords(bytes, version);
  const order = placementOrder(version);
  const bits: boolean[] = [];
  for (const w of words) for (let i = 7; i >= 0; i--) bits.push(((w >>> i) & 1) === 1);
  // The remainder bits past the last codeword stay light (before the mask).
  const make = (mask: number): boolean[][] => {
    const g = functionPatterns(version);
    order.forEach(([x, y], i) => (g.dark[y]![x] = (bits[i] ?? false) !== maskAt(mask, x, y)));
    g.format(mask);
    return g.dark;
  };
  if (options.mask !== undefined) {
    if (!Number.isInteger(options.mask) || options.mask < 0 || options.mask > 7) throw new RangeError("a mask is 0 to 7");
    return make(options.mask);
  }
  let best: boolean[][] | null = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const candidate = make(m);
    const s = penalty(candidate);
    if (s < bestScore) {
      best = candidate;
      bestScore = s;
    }
  }
  return best!;
}

/** The symbol as SVG: one path of dark modules on a light square with a quiet zone of 4, crisp at any size. */
export function qrSvg(text: string, options: { label: string; size?: number }): string {
  const m = qrMatrix(text);
  const quiet = 4;
  const n = m.length + quiet * 2;
  let d = "";
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let w = 1;
      while (row[x + w]) w++;
      d += "M" + (x + quiet) + " " + (y + quiet) + "h" + w + "v1h-" + w + "z";
      x += w - 1;
    }
  });
  const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const px = options.size !== undefined ? ' width="' + options.size + '" height="' + options.size + '"' : "";
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n + '"' + px + ' role="img" aria-label="' + esc(options.label) + '" shape-rendering="crispEdges">' +
    '<rect width="' + n + '" height="' + n + '" fill="#fff"/><path fill="#000" d="' + d + '"/></svg>'
  );
}
