/** Letters and digits in a math font style, as Unicode mathematical alphanumerics, which every browser draws. */
import type { FontStyle } from "./tree.ts";

interface Alphabet {
  readonly upper?: number;
  readonly lower?: number;
  readonly digit?: number;
  /** Letters that live outside the block, in Letterlike Symbols. */
  readonly holes?: Readonly<Record<string, number>>;
}

const ALPHABETS: Partial<Record<FontStyle, Alphabet>> = {
  mathbf: { upper: 0x1d400, lower: 0x1d41a, digit: 0x1d7ce },
  mathit: { upper: 0x1d434, lower: 0x1d44e, holes: { h: 0x210e } },
  mathcal: {
    upper: 0x1d49c, lower: 0x1d4b6,
    holes: { B: 0x212c, E: 0x2130, F: 0x2131, H: 0x210b, I: 0x2110, L: 0x2112, M: 0x2133, R: 0x211b, e: 0x212f, g: 0x210a, o: 0x2134 },
  },
  mathbb: {
    upper: 0x1d538, lower: 0x1d552, digit: 0x1d7d8,
    holes: { C: 0x2102, H: 0x210d, N: 0x2115, P: 0x2119, Q: 0x211a, R: 0x211d, Z: 0x2124 },
  },
  mathsf: { upper: 0x1d5a0, lower: 0x1d5ba, digit: 0x1d7e2 },
};

/** The text with each Latin letter and digit in the style's alphabet; other characters, and mathrm, unchanged. */
export function styleText(text: string, font: FontStyle): string {
  const a = ALPHABETS[font];
  if (!a) return text;
  let out = "";
  for (const ch of text) {
    const hole = a.holes?.[ch];
    if (hole !== undefined) out += String.fromCodePoint(hole);
    else if (ch >= "A" && ch <= "Z" && a.upper !== undefined) out += String.fromCodePoint(a.upper + ch.charCodeAt(0) - 65);
    else if (ch >= "a" && ch <= "z" && a.lower !== undefined) out += String.fromCodePoint(a.lower + ch.charCodeAt(0) - 97);
    else if (ch >= "0" && ch <= "9" && a.digit !== undefined) out += String.fromCodePoint(a.digit + ch.charCodeAt(0) - 48);
    else out += ch;
  }
  return out;
}
