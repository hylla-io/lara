import { expect, test } from "bun:test";
import { join } from "node:path";
import { BRAND_MARK, FAVICON_PNG_FILE, HOUSE_CSS, houseBar, ICON_SVG } from "./house.ts";
import { createMakePage, renderMakePage } from "./make-page.ts";
import { accessCheck } from "./narration-api.ts";
import { renderPage } from "./page.ts";

test("the served house style is the site's house.css, byte for byte", async () => {
  const site = await Bun.file(join(import.meta.dir, "../../lara-sida/site/house.css")).text();
  expect(HOUSE_CSS.length).toBeGreaterThan(1000);
  expect(HOUSE_CSS).toBe(site);
  // nothing from the internet: no font or image is fetched by the stylesheet
  expect(HOUSE_CSS).not.toMatch(/url\(|@import|https?:\/\//);
});

test("the bar names both pages and marks the current one by aria-current, not colour alone", () => {
  const make = houseBar("make");
  expect(make).toContain('<a href="/make" aria-current="page">Make<span class="h-sr"> narration</span></a>');
  expect(make).toContain('<a href="/">Voices<span class="h-sr">: choose a narration voice</span></a>');
  expect(houseBar("choose")).toContain('<a href="/" aria-current="page">Voices<span class="h-sr">: choose a narration voice</span></a>');
});

test("the bar's links show one short word each, so they fit one line on a 390 px phone, and keep their full names", () => {
  const shown = (html: string) => [...html.matchAll(/<a href="\/(?:make)?"[^>]*>([^<]*)<span class="h-sr">([^<]*)<\/span><\/a>/g)].map((m) => [m[1], `${m[1]}${m[2]}`]);
  expect(shown(houseBar("choose"))).toEqual([
    ["Voices", "Voices: choose a narration voice"],
    ["Make", "Make narration"],
  ]);
});

test("both pages link the house style first, and the make page serves it under /make", async () => {
  const chooser = renderPage([], null);
  expect(chooser.indexOf('href="/house.css"')).toBeGreaterThan(-1);
  expect(chooser.indexOf('href="/house.css"')).toBeLessThan(chooser.indexOf('href="/app.css"'));
  expect(chooser).toContain('<body class="h-app">');
  const make = renderMakePage();
  expect(make.indexOf('href="/make/house.css"')).toBeLessThan(make.indexOf('href="/make/app.css"'));
  // the player sits in the stage frame, the receipt is a closed disclosure
  expect(make).toMatch(/<figure class="h-stage[^"]*"[^>]*><div id="player"/);
  expect(make).toContain('<details id="receipt" class="h-details receipt" hidden>');
  const page = createMakePage({ check: accessCheck({ host: "127.0.0.1", port: 4557 }), script: "" });
  const r = page(new Request("http://127.0.0.1:4557/make/house.css", { headers: { host: "127.0.0.1:4557" } })) as Response;
  expect(r.headers.get("content-type")).toContain("text/css");
  expect(await r.text()).toBe(HOUSE_CSS);
});

test("the favicon files are the site's brand icon and its 32 px PNG, byte for byte; both pages link them", async () => {
  const brand = join(import.meta.dir, "../../lara-sida/site/brand");
  expect(ICON_SVG).toBe(await Bun.file(join(brand, "icon.svg")).text());
  expect(await Bun.file(FAVICON_PNG_FILE).bytes()).toEqual(await Bun.file(join(brand, "favicon-32.png")).bytes());
  const links = '<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">';
  expect(renderPage([], null)).toContain(links);
  expect(renderMakePage()).toContain(links);
});

test("the bar's brand mark is the module grid: the icon's navy tile and its twelve dots, hidden from readers", () => {
  const bar = houseBar("choose");
  expect(bar).toContain('<span class="h-brand-mark" aria-hidden="true">' + BRAND_MARK + "</span>");
  expect(bar).not.toContain("<i></i>");
  expect(BRAND_MARK.match(/<circle [^>]*\/>/g)).toEqual(ICON_SVG.match(/<circle [^>]*\/>/g));
  expect(BRAND_MARK.match(/<circle /g)?.length).toBe(12);
  expect(BRAND_MARK).toContain('fill="#0F1C2E"');
});
