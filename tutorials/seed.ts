/**
 * Small helpers the tutorials share: reading the page's state from the fixture server, and putting things on a page
 * before a recording starts (never shown being made). Each goes through the server's own API.
 */
import type { Kit } from "./kit.ts";

export interface Region {
  readonly id: string;
  readonly state: string;
  readonly show?: string;
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

export async function regionsOn(kit: Kit, page: string): Promise<Region[]> {
  const r = await kit.page.request.get(kit.base + "/api/canvas?page=" + encodeURIComponent(page));
  return ((await r.json()) as { regions: Region[] }).regions;
}

/** "Canvas, 3 strokes": the number the canvas says it holds. */
export async function strokesShown(kit: Kit): Promise<number> {
  const label = (await kit.page.getAttribute("#ink", "aria-label")) ?? "";
  return Number(/Canvas, (\d+) stroke/.exec(label)?.[1] ?? 0);
}

/** A stroke stored on a page, as the pen would store it. */
export async function seedStroke(kit: Kit, page: string, id: string, points: readonly (readonly [number, number])[]): Promise<void> {
  const data = { v: 1, id, tool: "pen", color: "#222222", baseWidth: 2, seed: 7, device: "pencil", xy: points.flatMap((p) => [p[0], p[1]]), t: points.map((_, i) => i * 8), p: points.map(() => 0.5) };
  const r = await kit.page.request.post(kit.base + "/api/strokes?page=" + encodeURIComponent(page), { data });
  if (!r.ok()) throw new Error("the stroke was not stored: " + r.status());
}

/** A section with its ink, converted to text: what a reading leaves. */
export async function seedTextSection(kit: Kit, page: string, id: string, rect: Region["rect"], text: string, ink: readonly (readonly [number, number])[] = []): Promise<void> {
  const strokeIds: string[] = [];
  if (ink.length > 0) {
    await seedStroke(kit, page, "ink-" + id, ink);
    strokeIds.push("ink-" + id);
  }
  const put = await kit.page.request.put(kit.base + "/api/canvas/region", { data: { page, region: { id, rect, strokeIds } } });
  if (!put.ok()) throw new Error("the section was not made: " + put.status());
  if (text !== "") {
    const res = await kit.page.request.post(kit.base + "/api/canvas/region/" + id + "/result", { data: { page, result: { kind: "text", text } } });
    if (!res.ok()) throw new Error("the section's text was not kept: " + res.status());
  }
}

/** A page made as New page makes one; its id. */
export async function madePage(kit: Kit, title: string): Promise<string> {
  const made = await kit.page.request.post(kit.base + "/api/pages", { headers: { Origin: kit.base, "Content-Type": "application/json" }, data: JSON.stringify({ title }) });
  if (made.status() !== 200) throw new Error("the page was not made: " + made.status());
  return ((await made.json()) as { page: { id: string } }).page.id;
}

/** The notebook's menu with its closed More opened, for the tools that live there. */
export async function moreOpen(kit: Kit): Promise<void> {
  await kit.menu();
  if (!(await kit.page.locator("#nb-more").evaluate((d) => (d as HTMLDetailsElement).open))) await kit.tap("#nb-more > summary");
}

/**
 * Picks a tool: from the tools on the page when they show (the Pen, the Eraser and Select are only there then), else
 * from the menu, from More when it is not on the first level; the menu closes.
 */
export async function pickTool(kit: Kit, tool: string): Promise<void> {
  const onPage = '#toolpill [data-tool="' + tool + '"]';
  if (await kit.page.locator(onPage).isVisible()) {
    if ((await kit.page.locator(onPage).getAttribute("aria-pressed")) !== "true") await kit.tap(onPage);
    return;
  }
  await kit.menu();
  const sel = '#shell-menu [data-tool="' + tool + '"]';
  if (!(await kit.page.locator(sel).isVisible())) await moreOpen(kit);
  await kit.tap(sel);
  if (await kit.page.locator("#shell-menu").isVisible()) await kit.key("Escape");
  await kit.page.locator("#shell-menu").waitFor({ state: "hidden" });
}
