/// <reference path="./text-modules.d.ts" />
/**
 * The house style every Lära page wears (a copy of apps/lara-sida/site/house.css, kept the same by house.test.ts),
 * bundled as text so this server sends it from memory like its other files.
 */
import HOUSE_CSS_TEXT from "./house.css" with { type: "text" };

export const HOUSE_CSS: string = HOUSE_CSS_TEXT;

/** The brand and the two pages' links, the same on both pages. Short words fit a 390 px phone on one line; the hidden rest keeps each link's full name. */
export function houseBar(current: "choose" | "make"): string {
  const link = (href: string, label: string, rest: string, here: boolean) =>
    `<a href="${href}"${here ? ' aria-current="page"' : ""}>${label}<span class="h-sr">${rest}</span></a>`;
  return `<header class="h-bar"><a class="h-brand" href="/"><span class="h-brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>Lära <span class="h-brand-sub">voices</span></a>
<nav class="h-nav" aria-label="Narration">${link("/", "Voices", ": choose a narration voice", current === "choose")}${link("/make", "Make", " narration", current === "make")}</nav></header>`;
}
