/** Mixing two CSS hex colours; anything else switches at the midpoint. */

const parse = (c: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m || m[1] === undefined) return null;
  const h = m[1].length === 3 ? Array.from(m[1], (d) => d + d).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

const hex = (n: number): string => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");

export function mixColor(a: string, b: string, t: number): string {
  if (a === b) return a;
  const k = Math.max(0, Math.min(1, t));
  const x = parse(a);
  const y = parse(b);
  if (x === null || y === null) return k < 0.5 ? a : b;
  return "#" + x.map((v, i) => hex(v + ((y[i] ?? v) - v) * k)).join("");
}
