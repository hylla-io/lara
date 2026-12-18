import { expect, test } from "bun:test";
import { manim, paper, type Palette } from "./palette.ts";

const luminance = (hex: string): number => {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

test("every colour of each palette can carry text on its background (4.5:1)", () => {
  const colourKeys = ["ink", "muted", "accent", "blue", "teal", "green", "yellow", "gold", "red", "purple"] as const;
  for (const pal of [manim, paper] as Palette[]) {
    for (const k of colourKeys) {
      const ratio = contrast(pal[k], pal.background);
      expect([pal.name, k, ratio >= 4.5 ? "ok" : ratio.toFixed(2)]).toEqual([pal.name, k, "ok"]);
    }
  }
});
