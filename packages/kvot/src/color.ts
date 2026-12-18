/** xcolor names to CSS colours: the base names, and mixes such as "red!30" (with white) or "red!30!blue". */

const BASE: Readonly<Record<string, readonly [number, number, number]>> = {
  red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], cyan: [0, 255, 255], magenta: [255, 0, 255],
  yellow: [255, 255, 0], black: [0, 0, 0], white: [255, 255, 255], gray: [128, 128, 128], grey: [128, 128, 128],
  darkgray: [64, 64, 64], lightgray: [191, 191, 191], brown: [191, 128, 64], lime: [191, 255, 0],
  olive: [128, 128, 0], orange: [255, 128, 0], pink: [255, 191, 191], purple: [191, 0, 64], teal: [0, 128, 128],
  violet: [128, 0, 128],
};

const hex = (rgb: readonly number[]): string =>
  "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

/** The CSS colour for a colour as the tree stores it, or undefined for a name this table does not know. */
export function cssColor(color: string): string | undefined {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
  const [name = "", percent, other = "white"] = color.split("!");
  const a = BASE[name.toLowerCase()];
  if (a === undefined) return undefined;
  if (percent === undefined) return hex(a);
  const b = BASE[other.toLowerCase()];
  const p = Number(percent) / 100;
  if (b === undefined || !(p >= 0 && p <= 1)) return undefined;
  return hex(a.map((v, i) => v * p + (b[i] ?? 0) * (1 - p)));
}
