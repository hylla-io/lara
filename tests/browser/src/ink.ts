/**
 * The ink path: nothing written is lost, and the device keeps it first. Two hundred quick strokes
 * all kept and all stored; strokes written while the server's routes fail are drawn, survive a
 * reload and arrive once the routes work; a stroke the browser cancels keeps its ink; a dot is
 * kept and can be seen.
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { draw } from "./notebook.ts";
import { penLine, playMany, playStroke, type PenPoint } from "./strokes.ts";

async function drawnCount(page: Page): Promise<number> {
  const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
  const m = /Canvas, (\d+) stroke/.exec(label);
  return m ? Number(m[1]) : -1;
}

async function storedCount(page: Page, base: string, pageId: string): Promise<number> {
  const res = await page.request.get(base + "/api/strokes?page=" + pageId);
  return (((await res.json()) as { strokes?: unknown[] }).strokes ?? []).length;
}

/** The sync words the shell's panel shows beside its dot, as syncMark gives them (the shell starts them with a capital). */
const syncText = async (page: Page): Promise<string> => ((await page.textContent("#shell-menu .menu-sync")) ?? "").toLowerCase();

async function fresh(page: Page, base: string, pageId: string): Promise<void> {
  await page.goto(base + "/?page=" + pageId);
  await page.locator("#ink").waitFor();
  await page.waitForLoadState("networkidle");
}

/** A short stroke in a grid cell, as a quick hand writes small marks. */
function quick(i: number): PenPoint[] {
  const x = 40 + (i % 20) * 45;
  const y = 120 + Math.floor(i / 20) * 60;
  return penLine([x, y], [x + 18, y + 10], 4);
}

/** Runs in the page: the largest ink alpha in a small square round a point of the paper layer. */
function inkAround(args: { x: number; y: number }): number {
  const c = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
  const k = c.width / c.clientWidth;
  const r = 6;
  const data = c.getContext("2d")!.getImageData(Math.round(args.x * k) - r, Math.round(args.y * k) - r, 2 * r + 1, 2 * r + 1).data;
  let most = 0;
  for (let i = 3; i < data.length; i += 4) most = Math.max(most, data[i]!);
  return most;
}

export async function inkSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("ink: 200 quick short strokes are all kept, on the page and on the server", async () => {
    await fresh(page, base, "quick-200");
    await page.evaluate(playMany, { selector: "#ink", strokes: Array.from({ length: 200 }, (_, i) => quick(i)), firstPointerId: 1000 });
    await eventually("200 strokes on the page", async () => (await drawnCount(page)) === 200);
    await eventually("200 strokes on the server", async () => (await storedCount(page, base, "quick-200")) === 200, 20_000);
    await eventually("the sync mark says all saved", async () => (await syncText(page)) === "all saved");
    noErrors(watch, "200 strokes");
  });

  await suite.step("ink: with the server's routes failing, strokes are drawn and kept, a reload shows them, and they arrive later", async () => {
    await fresh(page, base, "offline-a");
    await page.route("**/api/**", (route) => route.abort());
    for (let i = 0; i < 5; i++) await draw(page, penLine([80, 200 + i * 60], [400, 210 + i * 60]));
    await eventually("five strokes on the page", async () => (await drawnCount(page)) === 5);
    await eventually("the sync mark says they are kept offline", async () => (await syncText(page)).startsWith("offline: 5 kept on"), 10_000);
    await page.reload();
    await page.locator("#ink").waitFor();
    await eventually("five strokes after a reload with no server", async () => (await drawnCount(page)) === 5);
    assert((await storedCount(page, base, "offline-a")) === 0, "the server had strokes while its routes failed");
    await page.unroute("**/api/**");
    // What failed on purpose is not an error of the page.
    watch.take();
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await eventually("five strokes on the server", async () => (await storedCount(page, base, "offline-a")) === 5, 15_000);
    await eventually("all saved", async () => (await syncText(page)) === "all saved");
    noErrors(watch, "offline strokes");
  });

  await suite.step("ink: a stroke the browser cancels mid-way keeps its ink", async () => {
    await fresh(page, base, "cancel-a");
    await page.evaluate(playStroke, { selector: "#ink", points: penLine([100, 300], [420, 330], 16), pointerType: "pen" as const, pointerId: 5000, end: "pointercancel" as const });
    await eventually("the cancelled stroke is on the page", async () => (await drawnCount(page)) === 1);
    await eventually("and on the server", async () => (await storedCount(page, base, "cancel-a")) === 1);
    assert((await page.evaluate(inkAround, { x: 260, y: 315 })) > 0, "the cancelled stroke's ink is not on the paper");
    noErrors(watch, "cancelled stroke");
  });

  await suite.step("ink: a dot is kept and can be seen", async () => {
    await fresh(page, base, "dot-a");
    await page.evaluate(playStroke, { selector: "#ink", points: [{ x: 300, y: 400, pressure: 0.2 }], pointerType: "pen" as const, pointerId: 5001 });
    await eventually("the dot is on the page", async () => (await drawnCount(page)) === 1);
    await eventually("the dot is painted", async () => (await page.evaluate(inkAround, { x: 300, y: 400 })) > 100);
    // Drawn again sharp after a pan and back, it is still there.
    await page.focus("#ink");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(400);
    assert((await page.evaluate(inkAround, { x: 300, y: 400 })) > 100, "the dot was lost when the paper was drawn again");
    await eventually("the dot is on the server", async () => (await storedCount(page, base, "dot-a")) === 1);
    noErrors(watch, "dot");
  });
}
