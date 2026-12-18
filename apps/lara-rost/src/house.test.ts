import { expect, test } from "bun:test";
import { join } from "node:path";
import { HOUSE_CSS, houseBar } from "./house.ts";

test("the served house style is the site's house.css, byte for byte", async () => {
  const site = await Bun.file(join(import.meta.dir, "../../lara-sida/site/house.css")).text();
  expect(HOUSE_CSS.length).toBeGreaterThan(1000);
  expect(HOUSE_CSS).toBe(site);
  // nothing from the internet: no font or image is fetched by the stylesheet
  expect(HOUSE_CSS).not.toMatch(/url\(|@import|https?:\/\//);
});

test("the bar names both pages and marks the current one by aria-current, not colour alone", () => {
  const make = houseBar("make");
  expect(make).toContain('<a href="/make" aria-current="page">Make narration</a>');
  expect(make).toContain('<a href="/">Choose a voice</a>');
  expect(houseBar("choose")).toContain('<a href="/" aria-current="page">Choose a voice</a>');
});
