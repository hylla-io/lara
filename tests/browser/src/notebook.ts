/**
 * The notebook page: drawing with a synthesised pen, saving, reloading, undo and redo, the
 * eraser, the lasso and a move, a new page and a rename, "Read page" without a reader, and the
 * "what the page receives" panel.
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { type PenPoint, penLetter, penLine, penLoop, playStroke, playTimedStroke } from "./strokes.ts";

let nextPointer = 10;

export async function draw(page: Page, points: readonly PenPoint[], pointerType: "pen" | "touch" = "pen"): Promise<void> {
  await page.evaluate(playStroke, { selector: "#surface", points: [...points], pointerType, pointerId: nextPointer++ });
}

/** Draws on the page's clock: `stepMs` between points, then a hold of `holdMs` before the pen lifts. */
async function drawTimed(page: Page, points: readonly PenPoint[], stepMs: number, holdMs: number): Promise<void> {
  await page.evaluate(playTimedStroke, { selector: "#surface", points: [...points], pointerType: "pen" as const, pointerId: nextPointer++, stepMs, holdMs });
}

interface StoredStroke {
  readonly id: string;
  readonly shape?: unknown;
  readonly written?: { readonly id: string };
}

async function storedStrokes(page: Page, base: string, pageId: string): Promise<StoredStroke[]> {
  const res = await page.request.get(base + "/api/strokes?page=" + pageId);
  return ((await res.json()) as { strokes?: StoredStroke[] }).strokes ?? [];
}

const currentPage = (page: Page): string => new URL(page.url()).searchParams.get("page") ?? "p1";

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

  await sectionSteps(suite, page, base, watch);
  await snapSteps(suite, page, base, watch);
}

/** Sections on the fresh page: one added and changed to typed text, then found by search. */
async function sectionSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  const word = "photosynthesis";
  let sectionId = "";
  await suite.step("a section is added below and changed to typed text, and its text is kept", async () => {
    await page.locator("#sections .section").first().waitFor();
    const before = await page.locator("#sections .section").count();
    await page.locator('#sections .section [data-act="below"]').first().click();
    await eventually("one more section", async () => (await page.locator("#sections .section").count()) === before + 1);
    const added = page.locator("#sections .section").nth(1);
    sectionId = (await added.getAttribute("data-section")) ?? "";
    assert(sectionId !== "", "the new section has no id");
    // To an explainer and back to typed text, as a person changing their mind would. A section
    // keeps its kind on the server, so each change puts a new section, with a new id, in its place.
    await added.locator('[data-act="kind"]').selectOption("explainer");
    await eventually("the explainer card", async () => (await page.locator("#sections .section").nth(1).locator(".explainer-card").count()) === 1);
    assert(((await page.locator("#sections .section").nth(1).locator(".explainer-card").textContent()) ?? "").includes("come later"), "the explainer card does not say the styles come later");
    await page.locator("#sections .section").nth(1).locator('[data-act="kind"]').selectOption("text");
    await eventually("a typed text section again", async () => (await page.locator("#sections .section").nth(1).locator("textarea").count()) === 1);
    sectionId = (await page.locator("#sections .section").nth(1).getAttribute("data-section")) ?? "";
    const area = page.locator("#section-" + sectionId + " textarea");
    await area.waitFor();
    await area.fill("Leaves make sugar by " + word + ".");
    await area.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(0, 6));
    await page.locator("#section-" + sectionId + ' [data-act="mark"]').click();
    await eventually("the highlight is shown", async () => ((await page.textContent("#section-" + sectionId + " mark")) ?? "") === "Leaves");
    await eventually("the server keeps the typed section", async () => {
      const res = await page.request.get(base + "/api/sections?page=" + currentPage(page));
      // A text section's content is { blocks: SectionBlock[] } (apps/lara-server/CONTRACT.md, "Sections").
      const list = ((await res.json()) as { sections?: { id: string; kind: string; text?: { blocks?: { text?: string }[] } }[] }).sections ?? [];
      const s = list.find((x) => x.id === sectionId);
      return s?.kind === "text" && (s.text?.blocks ?? []).some((b) => (b.text ?? "").includes(word));
    });
    noErrors(watch, "a typed section");
  });

  await suite.step("search finds the typed word and jumps to its section", async () => {
    if (!(await page.locator("#search-input").isVisible())) await page.click("#pages-toggle");
    await page.fill("#search-input", word);
    await page.press("#search-input", "Enter");
    const hit = page.locator('#search-hits a[href*="#section-' + sectionId + '"]');
    await eventually("a hit for the typed section", async () => (await hit.count()) > 0);
    await hit.first().click();
    await eventually("the section's heading has the focus", async () => (await page.evaluate(() => document.activeElement?.id ?? "")) === "section-" + sectionId + "-name");
    noErrors(watch, "search");
  });
}

/** Hold-to-clean-up on the pen: a held straight line snaps and undo brings back the ink; a slow letter never snaps. */
async function snapSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("a straight line held still snaps to a clean line, and undo brings back the ink as written", async () => {
    await page.click('[data-tool="pen"]');
    assert((await page.getAttribute("#snap-shapes", "aria-checked")) === "true", "Clean up shapes is not on");
    const pageId = currentPage(page);
    const before = (await storedStrokes(page, base, pageId)).length;
    await drawTimed(page, penLine([60, 400], [360, 404], 20), 8, 1000);
    let clean: StoredStroke | undefined;
    await eventually("a clean line is stored", async () => {
      const list = await storedStrokes(page, base, pageId);
      clean = list.length === before + 1 ? list[list.length - 1] : undefined;
      return clean?.shape !== undefined && clean.written !== undefined;
    });
    await page.click("#undo");
    await eventually("the ink as written is back", async () => {
      const list = await storedStrokes(page, base, pageId);
      const last = list[list.length - 1];
      return list.length === before + 1 && last?.id === clean!.written!.id && last.shape === undefined;
    });
    noErrors(watch, "snap and undo");
  });

  await suite.step("a letter written slowly, with a pause at its foot, is not cleaned up", async () => {
    const pageId = currentPage(page);
    const before = (await storedStrokes(page, base, pageId)).length;
    await drawTimed(page, penLetter(80, 520), 120, 1000);
    await eventually("the letter is stored", async () => (await storedStrokes(page, base, pageId)).length === before + 1);
    const last = (await storedStrokes(page, base, pageId)).pop();
    assert(last?.shape === undefined && last?.written === undefined, "the slow letter was redrawn as a shape");
    noErrors(watch, "slow letter");
  });
}
