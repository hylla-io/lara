/**
 * The notebook page: drawing with a synthesised pen, saving, reloading, undo and redo, the
 * eraser, the lasso and a move, a new page and a rename, "Read page" without a reader, and the
 * "what the page receives" panel.
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { type PenPoint, penLine, penLoop, playStroke } from "./strokes.ts";

let nextPointer = 10;

export async function draw(page: Page, points: readonly PenPoint[], pointerType: "pen" | "touch" = "pen"): Promise<void> {
  await page.evaluate(playStroke, { selector: "#surface", points: [...points], pointerType, pointerId: nextPointer++ });
}

async function storedCount(page: Page, base: string, pageId: string): Promise<number> {
  const res = await page.request.get(base + "/api/strokes?page=" + pageId);
  const body = (await res.json()) as { strokes?: unknown[] };
  return body.strokes?.length ?? -1;
}

const drawnCount = (page: Page): Promise<number> => page.locator("#strokes path").count();

/** The three strokes every later step works on, one above another. */
const THREE = [penLine([60, 80], [260, 90]), penLine([60, 180], [260, 200]), penLine([60, 280], [260, 270])];

export async function notebookSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("notebook opens with no error", async () => {
    await page.goto(base + "/");
    await page.waitForLoadState("networkidle");
    await page.locator("#surface").waitFor();
    noErrors(watch, "opening /");
  });

  await suite.step("three pen strokes are drawn and stored", async () => {
    for (const s of THREE) await draw(page, s);
    await eventually("three paths on the page", async () => (await drawnCount(page)) === 3);
    const d = await page.locator("#strokes path").first().getAttribute("d");
    assert(d !== null && d.length > 20, "the first stroke has no outline");
    await eventually("three strokes on the server", async () => (await storedCount(page, base, "p1")) === 3);
    assert((await page.locator("#surface").getAttribute("aria-label")) === "Writing surface, 3 strokes", "surface name not updated");
    noErrors(watch, "drawing");
  });

  await suite.step("undo and redo", async () => {
    await page.click("#undo");
    await eventually("two strokes after undo", async () => (await drawnCount(page)) === 2 && (await storedCount(page, base, "p1")) === 2);
    await page.click("#redo");
    await eventually("three strokes after redo", async () => (await drawnCount(page)) === 3 && (await storedCount(page, base, "p1")) === 3);
    noErrors(watch, "undo and redo");
  });

  await suite.step("strokes come back after a reload", async () => {
    await page.reload();
    await eventually("three paths after reload", async () => (await drawnCount(page)) === 3);
    noErrors(watch, "reload");
  });

  // Undo reaches back only over this visit's changes, so the later steps make their own.
  await suite.step("the eraser takes the stroke it crosses", async () => {
    await page.click('[data-tool="eraser"]');
    await draw(page, penLine([160, 160], [160, 220]));
    await eventually("two strokes after erasing", async () => (await drawnCount(page)) === 2 && (await storedCount(page, base, "p1")) === 2);
    await page.click("#undo");
    await eventually("three strokes after undoing the erase", async () => (await storedCount(page, base, "p1")) === 3);
    noErrors(watch, "eraser");
  });

  await suite.step("the lasso selects one stroke and a drag moves it", async () => {
    await page.click('[data-tool="select"]');
    await draw(page, penLoop(40, 50, 240, 70));
    await page.locator("#select-bar").waitFor({ state: "visible" });
    assert((await page.textContent("#select-count")) === "1 stroke selected", "lasso count: " + (await page.textContent("#select-count")));
    const before = await page.locator("#strokes path.selected").boundingBox();
    await draw(page, penLine([150, 85], [150, 385], 10));
    await eventually("the moved stroke is drawn lower", async () => {
      const after = await page.locator("#strokes path.selected").boundingBox();
      return before !== null && after !== null && after.y > before.y + 200;
    });
    await eventually("still three strokes stored", async () => (await storedCount(page, base, "p1")) === 3);
    await page.click("#select-done");
    await page.click('[data-tool="pen"]');
    noErrors(watch, "lasso and move");
  });

  await suite.step("the panel shows what the page receives", async () => {
    await page.click("#inspector summary");
    await draw(page, penLine([300, 500], [320, 505], 3));
    await eventually("pointerType shown", async () => (await page.textContent('[data-out="type"]')) === "pen");
    const pressure = Number(await page.textContent('[data-out="pressure"]'));
    assert(Number.isFinite(pressure), "pressure is not a number");
    await page.click("#undo");
    await page.click("#inspector summary");
    noErrors(watch, "inspector");
  });

  await suite.step("Read page explains that the reader is not ready", async () => {
    const note = ((await page.textContent("#reader-note")) ?? "").trim();
    assert(note.length > 10 && (await page.isVisible("#reader-note")), "no reader note shown: " + note);
    assert((await page.getAttribute("#read-page", "aria-disabled")) === "true", "Read page is not marked unavailable");
    // aria-disabled keeps the button focusable and pressable, so the person hears why.
    await page.click("#read-page", { force: true });
    await eventually("the plain explanation", async () => ((await page.textContent("#read-message")) ?? "").trim() === note);
    noErrors(watch, "read page");
  });

  await suite.step("a new page is made and renamed", async () => {
    if (!(await page.locator("#page-new").isVisible())) await page.click("#pages-toggle");
    await Promise.all([page.waitForURL(/\?page=/), page.click("#page-new")]);
    await page.locator("#page-rename").waitFor();
    await page.click("#page-rename");
    await page.fill("#rename-input", "Algebra practice");
    await page.press("#rename-input", "Enter");
    await eventually("the title changes", async () => (await page.textContent("#page-title")) === "Algebra practice");
    const res = await page.request.get(base + "/api/pages");
    const titles = ((await res.json()) as { pages: { title: string }[] }).pages.map((p) => p.title);
    assert(titles.includes("Algebra practice"), "server titles: " + titles.join(", "));
    assert((await drawnCount(page)) === 0, "the new page is not empty");
    noErrors(watch, "new page and rename");
  });
}
