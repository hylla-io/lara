import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { siteLayout } from "./index.ts";
import { THEME_COLORS, themeColors } from "./theme.ts";

const SITE = siteLayout.staticRoot;
const BRAND = join(SITE, "brand");
const read = (name: string) => readFileSync(join(SITE, name), "utf8");

/** Width, height and colour type from a PNG's IHDR. */
function pngHeader(name: string): { width: number; height: number; colorType: number; bytes: number } {
  const b = readFileSync(join(BRAND, name));
  expect([...b.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(b.subarray(12, 16).toString("latin1")).toBe("IHDR");
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25]!, bytes: b.length };
}

const PAGES = readdirSync(SITE).filter((f) => f.endsWith(".html"));

test("every page links the icon, its PNG fallback, the touch icon, the web app manifest and its title", () => {
  expect(PAGES.length).toBeGreaterThanOrEqual(7);
  for (const page of PAGES) {
    const head = read(page).split("</head>")[0]!;
    const tags = [
      '<link rel="icon" type="image/svg+xml" href="/brand/icon-small.svg">',
      '<link rel="icon" type="image/png" sizes="32x32" href="/brand/favicon-32.png">',
      '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">',
      '<link rel="manifest" href="/brand/lara.webmanifest">',
      '<meta name="apple-mobile-web-app-title" content="Lära">',
      '<meta name="theme-color" media="(prefers-color-scheme: light)" content="' + THEME_COLORS.light + '">',
      '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="' + THEME_COLORS.dark + '">',
    ];
    for (const tag of tags) expect({ page, tag, found: head.includes(tag) }).toEqual({ page, tag, found: true });
    // the theme-color metas come before theme-boot, which sets them from a choice made in Settings
    const boot = head.indexOf("theme-boot.js");
    if (boot >= 0) expect({ page, before: head.indexOf('name="theme-color"') < boot }).toEqual({ page, before: true });
  }
});

test("theme-color follows the system, or both hold to a choice made in Settings; the colours are lara.css's ground", () => {
  expect(themeColors("system")).toEqual({ light: "#faf9f6", dark: "#111214" });
  expect(themeColors("dark")).toEqual({ light: "#111214", dark: "#111214" });
  expect(themeColors("light")).toEqual({ light: "#faf9f6", dark: "#faf9f6" });
  const css = read("lara.css");
  expect(css).toContain("--bg:" + THEME_COLORS.light);
  expect(css).toContain("--bg:" + THEME_COLORS.dark);
});

test("the web app manifest is valid JSON: Lära, standalone from /, house colours, icons that exist, a maskable one", () => {
  const m = JSON.parse(readFileSync(join(BRAND, "lara.webmanifest"), "utf8")) as Record<string, unknown> & { icons: { src: string; sizes: string; type: string; purpose: string }[] };
  expect([m.name, m.short_name, m.display, m.start_url, m.background_color, m.theme_color]).toEqual(["Lära", "Lära", "standalone", "/", THEME_COLORS.light, THEME_COLORS.light]);
  expect(m.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  for (const icon of m.icons) {
    expect(icon.src.startsWith("/brand/")).toBe(true);
    const name = icon.src.slice("/brand/".length);
    expect(readdirSync(BRAND)).toContain(name);
    if (icon.type === "image/png") {
      const h = pngHeader(name);
      expect(h.width + "x" + h.height).toBe(icon.sizes);
    }
  }
});

test("the PNGs have their sizes; the touch icon, the square and the maskable icon are opaque RGB", () => {
  const want: [string, number, number][] = [
    ["favicon-32.png", 32, 6],
    ["icon-192.png", 192, 6],
    ["icon-512.png", 512, 6],
    ["apple-touch-icon.png", 180, 2],
    ["icon-square-512.png", 512, 2],
    ["icon-applet-512.png", 512, 2],
    ["icon-maskable-512.png", 512, 2],
  ];
  for (const [name, side, colorType] of want) {
    const h = pngHeader(name);
    expect({ name, width: h.width, height: h.height, colorType: h.colorType }).toEqual({ name, width: side, height: side, colorType });
    // Zephium keeps an applet icon of at most 256 KiB
    expect(h.bytes).toBeLessThanOrEqual(256 * 1024);
  }
});

test("the SVGs are the given drawings with no c2pa metadata; the square one has no rounded clip", () => {
  for (const name of ["icon.svg", "icon-square.svg", "wordmark.svg"]) {
    const svg = readFileSync(join(BRAND, name), "utf8");
    expect({ name, meta: /metadata|c2pa/i.test(svg), title: /<title>Lära — (grid|wordmark)<\/title>/.test(svg) }).toEqual({ name, meta: false, title: true });
  }
  const icon = readFileSync(join(BRAND, "icon.svg"), "utf8");
  const square = readFileSync(join(BRAND, "icon-square.svg"), "utf8");
  expect(icon).toContain('<clipPath id="t"><rect width="512" height="512" rx="112"/></clipPath>');
  expect(square).not.toContain("clip");
  const circles = (s: string) => s.match(/<circle [^>]*\/>/g);
  expect(circles(square)).toEqual(circles(icon));
  expect(circles(icon)?.length).toBe(12);
});

test("the small variant is the same drawing: 12 dots in the same grid places and colours, the same navy, a bigger grid and bigger dots", () => {
  const read = (n: string) => readFileSync(join(BRAND, n), "utf8");
  const dots = (s: string) =>
    (s.match(/<circle [^>]*\/>/g) ?? []).map((c) => {
      const a = (k: string) => Number(c.match(new RegExp(k + '="([0-9.]+)"'))![1]);
      return { cx: a("cx"), cy: a("cy"), r: a("r"), fill: c.match(/fill="(#[0-9A-F]{6})"/)![1], opacity: a("opacity") };
    });
  const master = dots(read("icon.svg"));
  const small = dots(read("icon-small.svg"));
  expect(dots(read("icon-small-square.svg"))).toEqual(small);
  expect(small.length).toBe(12);
  // the same place in the grid: the order of x and y is the master's, and the lit dots are the same two, in the same colours
  small.forEach((d, i) => {
    expect(Math.sign(d.cx - 256)).toBe(Math.sign(master[i]!.cx - 256));
    expect(Math.sign(d.cy - 256)).toBe(Math.sign(master[i]!.cy - 256));
    expect(d.fill).toBe(master[i]!.fill);
    expect(d.opacity === 1).toBe(master[i]!.opacity === 1);
    expect(d.r).toBeGreaterThan(master[i]!.r);
  });
  const reach = Math.max(...small.map((d) => d.cx + d.r)) - Math.min(...small.map((d) => d.cx - d.r));
  expect(reach / 512).toBeGreaterThan(0.65);
  expect(reach / 512).toBeLessThan(0.8);
  // at 24 px every lit dot is at least 2.5 px across, and a dim one stays visible
  for (const d of small) expect(d.r * 2 * (24 / 512)).toBeGreaterThanOrEqual(d.opacity === 1 ? 2.5 : 2);
  expect(Math.min(...small.map((d) => d.opacity))).toBeGreaterThanOrEqual(0.45);
  expect(read("icon-small.svg")).toContain('<rect width="512" height="512" fill="#0F1C2E"/>');
  expect(read("icon-small.svg")).toContain('<clipPath id="t"><rect width="512" height="512" rx="112"/></clipPath>');
  expect(read("icon-small-square.svg")).not.toContain("clip");
});
