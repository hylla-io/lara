/// <reference path="./text-modules.d.ts" />
/**
 * The house style every Lära page wears (a copy of apps/lara-sida/site/house.css, kept the same by house.test.ts),
 * bundled as text so this server sends it from memory like its other files.
 */
import HOUSE_CSS_TEXT from "./house.css" with { type: "text" };
import ICON_SVG_TEXT from "./icon.svg" with { type: "text" };

export const HOUSE_CSS: string = HOUSE_CSS_TEXT;

/** Lära's icon, the module grid (a copy of apps/lara-sida/site/brand/icon.svg, kept the same by house.test.ts): the pages' favicon. */
export const ICON_SVG: string = ICON_SVG_TEXT;

/** The PNG favicon beside the SVG one: a copy of apps/lara-sida/site/brand/favicon-32.png, kept the same by house.test.ts. */
export const FAVICON_PNG_FILE = new URL("./favicon-32.png", import.meta.url);

/** The favicon links of both pages; the chooser's handler serves the two files. */
export const FAVICON_LINKS = '<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">';

/**
 * The small brand mark in the bar: the icon's navy tile and its twelve dots, framed closer round the
 * grid so the dots still show at 24 px. Inline, so it needs no request and no image rule.
 */
export const BRAND_MARK = (() => {
  const dots = ICON_SVG.match(/<circle [^>]*\/>/g) ?? [];
  const tile = (ICON_SVG.match(/<rect width="512" height="512" fill="(#[0-9A-Fa-f]{6})"\/>/) ?? [])[1] ?? "#0F1C2E";
  return `<svg viewBox="128 128 256 256" width="24" height="24" focusable="false"><rect x="128" y="128" width="256" height="256" rx="56" fill="${tile}"/>${dots.join("")}</svg>`;
})();

/** The brand and the two pages' links, the same on both pages. Short words fit a 390 px phone on one line; the hidden rest keeps each link's full name. */
export function houseBar(current: "choose" | "make"): string {
  const link = (href: string, label: string, rest: string, here: boolean) =>
    `<a href="${href}"${here ? ' aria-current="page"' : ""}>${label}<span class="h-sr">${rest}</span></a>`;
  return `<header class="h-bar"><a class="h-brand" href="/"><span class="h-brand-mark" aria-hidden="true">${BRAND_MARK}</span>Lära <span class="h-brand-sub">voices</span></a>
<nav class="h-nav" aria-label="Narration">${link("/", "Voices", ": choose a narration voice", current === "choose")}${link("/make", "Make", " narration", current === "make")}</nav></header>`;
}
