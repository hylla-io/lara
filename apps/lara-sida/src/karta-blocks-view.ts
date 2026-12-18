/**
 * karta's blocks as DOM: text, lists, tables, steps, math laid out by kvot, quotes. Every piece of
 * book text goes in as text, never as HTML.
 */
import type { Block as KartaBlock } from "karta";
import { el } from "./dom.ts";
import { spanText } from "./map-data.ts";
import { mathSvg } from "./math-view.ts";

export function kartaBlockView(block: KartaBlock): HTMLElement {
  switch (block.kind) {
    case "text":
      return el("p", { text: block.text });
    case "list":
      return el("ul", {}, block.items.map((t) => el("li", { text: t })));
    case "steps":
      return el("ol", { class: "steps" }, block.steps.map((t) => el("li", { text: t })));
    case "table": {
      const head = el("thead", {}, [el("tr", {}, block.header.map((h) => el("th", { text: h, attrs: { scope: "col" } })))]);
      const body = el("tbody", {}, block.rows.map((r) => el("tr", {}, r.map((c) => el("td", { text: c })))));
      return el("div", { class: "table-wrap" }, [el("table", {}, [head, body])]);
    }
    case "math": {
      const svg = mathSvg({ latex: block.latex, em: 20 });
      return el("div", { class: "math-block" }, [svg ?? el("code", { class: "latex", text: block.latex })]);
    }
    case "quote": {
      const by = [block.by, block.span ? spanText(block.span) : undefined].filter((x): x is string => x !== undefined && x !== "");
      const quote = el("blockquote", {}, [el("p", { text: block.text })]);
      return by.length === 0 ? quote : el("figure", { class: "quote" }, [quote, el("figcaption", { text: by.join(", ") })]);
    }
    case "scene":
      return el("p", { class: "note", text: "A moving picture" + (block.caption ? ": " + block.caption : "") + " (it plays in the lesson view)." });
  }
}

export function kartaBlocksView(blocks: readonly KartaBlock[]): HTMLElement[] {
  return blocks.map(kartaBlockView);
}
