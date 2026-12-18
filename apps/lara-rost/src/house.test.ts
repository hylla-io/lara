import { expect, test } from "bun:test";
import { join } from "node:path";
import { HOUSE_CSS, houseBar } from "./house.ts";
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
  // the player sits in the stage frame, the receipt is a card
  expect(make).toMatch(/<figure class="h-stage[^"]*"><div id="player"/);
  expect(make).toContain('id="receipt" class="h-card');
  const page = createMakePage({ check: accessCheck({ host: "127.0.0.1", port: 4557 }), script: "" });
  const r = page(new Request("http://127.0.0.1:4557/make/house.css", { headers: { host: "127.0.0.1:4557" } })) as Response;
  expect(r.headers.get("content-type")).toContain("text/css");
  expect(await r.text()).toBe(HOUSE_CSS);
});
