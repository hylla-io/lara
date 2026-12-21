/**
 * The notebook on the app shell, pressed control by control, at iPad and phone sizes: zen shows
 * only the ≡ button; every tool, colour and width in the panel; undo and redo; the page's name
 * (rename, cancel); "tools on the page" and every control of the pill; the closed
 * "This page" row (clear, keep, convert all) and "Pen and paper" row (paper, each switch, each
 * select); the selection bar; the portal bar and Back; marking a section, which opens the convert
 * sheet (kinds by press and by arrow key, the refusal said when no reader is set, a picture kept
 * with no model); the converted card's Ink | Result | Both and its closed More row; a LaTeX card's
 * check my steps by keyboard, with its marks, its summary and the focus kept; and nothing scrolls
 * sideways. Each press is checked for what it changed; the page must log no error.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { chooseTool, closeMenu, draw, MENU, openCard, openMenu, openMore, openRow, PANEL } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const LATEX = "\\begin{aligned} 2x + 2 &= 2(x + 1) \\\\ &= 2x + 1 \\\\ &= 3 \\end{aligned}";

const count = async (page: Page): Promise<number> => Number(/Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "")?.[1] ?? -1);
const pressed = async (page: Page, selector: string): Promise<boolean> => (await page.getAttribute(selector, "aria-pressed")) === "true";
const tapAt = (page: Page, x: number, y: number): Promise<void> => draw(page, [{ x, y, pressure: 0.4 }, { x, y, pressure: 0.4 }]);
const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

async function stored(page: Page, base: string, pageId: string): Promise<{ id: string; color?: string; baseWidth?: number }[]> {
  return ((await (await page.request.get(base + "/api/strokes?page=" + pageId)).json()) as { strokes: { id: string; color?: string; baseWidth?: number }[] }).strokes;
}

async function fresh(page: Page, base: string, pageId: string): Promise<void> {
  await page.goto(base + "/?page=" + pageId);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

export async function notebookMenuSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const pg = "menu-" + name;

    await suite.step("notebook menu (" + name + "): every tool and colour does its work, and undo and redo; with the tools on the page the menu does not say them again; the pencil is a tip, not a tool", async () => {
      await fresh(page, base, pg);
      for (let i = 0; i < 3; i++) await draw(page, penLine([60, 160 + i * 60], [300, 170 + i * 60]));
      await eventually("three strokes", async () => (await count(page)) === 3);
      const pillOn = await page.locator("#toolpill").isVisible();
      const repeated = [' [data-tool="pen"]', ' [data-tool="eraser"]', ' [data-tool="select"]', ' [data-tool="text"]', ' [data-tool="section"]', " #undo", " #redo", " #dictate-here"];
      if (pillOn) {
        // The pill holds the Pen, the Eraser, Select, Text, Undo and Redo; Select then Convert marks a section: the menu
        // repeats none. Pen and fingers stays in More, the pill on or off.
        await openMore(page);
        for (const s of repeated) assert(!(await page.locator(PANEL + s).isVisible()), PANEL + s + " repeats the pill in the menu");
        assert(await page.locator(PANEL + " #pen-more").isVisible(), "with the tools on the page, More hides Pen and fingers");
        await page.click("#tools-switch");
        await closeMenu(page);
      }
      assert((await page.locator('[data-tool="pencil"]').count()) === 0, "a Pencil tool is still offered: the pencil is the pen's tip");
      for (const t of ["eraser", "select", "section", "text", "portal", "pen"]) {
        await chooseTool(page, t);
        assert(await pressed(page, PANEL + ' [data-tool="' + t + '"]'), t + " is not marked as the tool");
      }
      // The colour is set in one place, the Pen panel: with the tools off the page, More › Pen and fingers opens that same
      // panel; the menu holds no swatches of its own, and no width swatches.
      await openRow(page, "pen-more");
      assert((await page.locator(PANEL + " [data-ink], " + PANEL + " [data-width]").count()) === 0, "the menu still has colour or width swatches of its own");
      await page.click(PANEL + " #pen-panel-open");
      await page.locator("#pen-pop").waitFor();
      await page.locator(PANEL).waitFor({ state: "hidden" });
      await page.click('#pen-pop [data-pop-ink="red"]');
      assert(await pressed(page, '#pen-pop [data-pop-ink="red"]'), "red is not marked");
      await page.keyboard.press("Escape");
      await page.locator("#pen-pop").waitFor({ state: "hidden" });
      await draw(page, penLine([60, 420], [300, 430]));
      await eventually("a red stroke is stored", async () => (await stored(page, base, pg)).at(-1)?.color === "var(--pen-red)");
      await openRow(page, "pen-more");
      await page.click(PANEL + " #pen-panel-open");
      await page.locator("#pen-pop").waitFor();
      await page.click('#pen-pop [data-pop-ink="ink"]');
      await page.keyboard.press("Escape");
      await page.locator("#pen-pop").waitFor({ state: "hidden" });
      await openMenu(page);
      await page.click("#undo");
      await eventually("undo", async () => (await count(page)) === 3);
      await page.click("#redo");
      await eventually("redo", async () => (await count(page)) === 4);
      await closeMenu(page);
      if (pillOn) {
        await openMore(page);
        await page.click("#tools-switch");
        await closeMenu(page);
        await page.locator("#toolpill").waitFor({ state: "visible" });
      }
      noErrors(watch, "tools " + name);
    });

    await suite.step("notebook menu (" + name + "): the page's name, the tool pill, and the two closed rows", async () => {
      await openMenu(page);
      await page.click("#page-rename");
      await page.fill("#rename-input", "Menu " + name);
      await page.press("#rename-input", "Enter");
      await eventually("renamed in the title and the menu's head", async () => (await page.title()) === "Lära: Menu " + name && ((await page.textContent("#page-rename")) ?? "").includes("Menu " + name));
      await page.click("#page-rename");
      await page.click("#rename-cancel");
      assert(!(await page.locator("#rename-form").isVisible()), "Cancel left the rename form open");
      await page.screenshot({ path: join(shots, name + "-notebook-menu.png") });
      // Tools on the page: on a tablet they start there; on a phone the switch puts them there. Each control works.
      await closeMenu(page);
      if (!(await page.locator("#toolpill").isVisible())) {
        await openMore(page);
        await page.click("#tools-switch");
        await closeMenu(page);
      }
      await page.locator("#toolpill").waitFor({ state: "visible" });
      for (const t of ["eraser", "select", "pen"]) {
        await page.click('#toolpill [data-tool="' + t + '"]');
        assert(await pressed(page, '#toolpill [data-tool="' + t + '"]'), "the pill did not pick " + t);
      }
      // The Pen again: its panel, where the colour is.
      await page.click('#toolpill [data-tool="pen"]');
      await page.locator("#pen-pop").waitFor();
      await page.click('#pen-pop [data-pop-ink="red"]');
      assert(await pressed(page, '#pen-pop [data-pop-ink="red"]'), "the pen's panel did not pick red");
      await page.click('#pen-pop [data-pop-ink="ink"]');
      // "All pen settings": the menu opens at More › Pen (pressure, steadiness, a pad); closed, the row folds away again.
      await page.click('#pen-pop [data-act="pen-all"]');
      await page.locator("#pen-more .pen-pad").waitFor({ state: "visible" });
      assert(await page.locator("#pen-more").evaluate((d: HTMLDetailsElement) => d.open), "All pen settings did not open More › Pen");
      await page.locator("#pen-pop").waitFor({ state: "hidden" });
      await closeMenu(page);
      await openMore(page);
      // Pen and fingers is in More with the tools on the page too, folded again once the menu closed.
      assert(await page.locator("#pen-more").isVisible(), "with the tools on the page, More hides Pen and fingers");
      assert(!(await page.locator("#pen-more").evaluate((d: HTMLDetailsElement) => d.open)), "Pen and fingers stayed open after the menu closed");
      await closeMenu(page);
      await page.click('#toolpill [aria-label="Undo"]');
      await eventually("pill undo", async () => (await count(page)) === 3);
      await page.click('#toolpill [aria-label="Redo"]');
      await eventually("pill redo", async () => (await count(page)) === 4);
      await page.screenshot({ path: join(shots, name + "-notebook-pill.png") });
      await noSideways(page, "pill");
      await openMore(page);
      await page.click("#tools-switch");
      await closeMenu(page);
      assert(!(await page.locator("#toolpill").isVisible()), "zen did not take the pill away");
      // This page: clear asks first; keep keeps; clear clears; undo brings it back.
      await openRow(page, "page-more");
      await page.click("#clear-page");
      await page.click("#clear-keep");
      assert((await count(page)) === 4, "Keep cleared the page");
      await page.click("#clear-page");
      await page.click("#clear-yes");
      await eventually("cleared", async () => (await count(page)) === 0);
      await page.click("#undo");
      await eventually("undo brings the page back", async () => (await count(page)) === 4);
      await page.click("#convert-view");
      await eventually("convert all says why it cannot, with no reader", async () => ((await page.textContent("#message")) ?? "").includes("Reading handwriting is not set up on your Mac yet"));
      // Paper, on the first level: each ruling.
      await openRow(page, "paper");
      for (const k of ["grid", "dots", "lines", "plain"]) {
        await page.click('[data-paper="' + k + '"]');
        assert(await pressed(page, '[data-paper="' + k + '"]'), "paper " + k + " is not marked");
      }
      // Pen and fingers: each switch, each select. The expert two are in Settings › Advanced; what is kept is Storage's.
      await openRow(page, "settings");
      for (const gone of ["#measures-switch", "#pen-in-use", "#ink-keep"]) assert((await page.locator(gone).count()) === 0, gone + " is still in the notebook's menu");
      for (const id of ["finger-draws", "one-finger-pan", "snap-shapes"]) {
        const was = await page.getAttribute("#" + id, "aria-checked");
        await page.click("#" + id);
        assert((await page.getAttribute("#" + id, "aria-checked")) !== was, id + " did not switch");
        await page.click("#" + id);
      }
      await page.selectOption("#ink-level", "full");
      await eventually("the ink setting is kept by the server", async () => {
        const s = (await (await page.request.get(base + "/api/settings")).json()) as { ink?: { level?: string } };
        return s.ink?.level === "full";
      });
      await page.selectOption("#ink-level", "default");
      await page.screenshot({ path: join(shots, name + "-notebook-settings.png") });
      await noSideways(page, "settings");
      await closeMenu(page);
      noErrors(watch, "rows " + name);
    });

    await suite.step("notebook menu (" + name + "): the selection bar, a portal and Back", async () => {
      await chooseTool(page, "select");
      await tapAt(page, 180, 165);
      await page.locator("#select-bar").waitFor({ state: "visible" });
      await page.click("#select-more");
      await page.click("#select-smooth");
      await page.locator("#select-back").waitFor({ state: "visible" });
      await page.click("#select-back");
      await page.click("#select-done");
      assert(!(await page.locator("#select-bar").isVisible()), "Done left the selection bar");
      await tapAt(page, 180, 285);
      await page.locator("#select-bar").waitFor({ state: "visible" });
      await page.click("#select-delete");
      await eventually("deleted", async () => (await count(page)) === 3);
      await page.focus("#ink");
      await page.keyboard.press("Control+z");
      await eventually("back", async () => (await count(page)) === 4);
      await chooseTool(page, "portal");
      await tapAt(page, 300, 600);
      await page.locator("#portal-bar").waitFor({ state: "visible" });
      await page.click("#portal-cancel");
      assert(!(await page.locator("#portal-bar").isVisible()), "Cancel left the portal bar");
      await tapAt(page, 300, 600);
      await page.focus("#ink");
      for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
      await tapAt(page, 200, 300);
      await page.locator("#overlay .chip.portal").waitFor();
      for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowUp");
      await page.click("#overlay .chip.portal");
      await page.locator("#back-chip").waitFor({ state: "visible" });
      await page.click("#back-chip");
      await page.locator("#back-chip").waitFor({ state: "hidden" });
      await openRow(page, "page-more");
      await page.locator("#portal-list").getByRole("button", { name: /^Remove/ }).click();
      await eventually("the portal is gone, and so is its list", async () => (await page.locator("#overlay .chip.portal").count()) === 0 && !(await page.locator("#portal-list").isVisible()));
      await closeMenu(page);
      await chooseTool(page, "pen");
      noErrors(watch, "selection and portal " + name);
    });

    await suite.step("notebook menu (" + name + "): marking a section opens the convert sheet; a picture is kept, and its card switches views", async () => {
      await chooseTool(page, "select");
      await draw(page, [{ x: 40, y: 140, pressure: 0.4 }, { x: 330, y: 140, pressure: 0.4 }, { x: 330, y: 250, pressure: 0.4 }, { x: 40, y: 250, pressure: 0.4 }, { x: 40, y: 140, pressure: 0.4 }]);
      await page.locator("#select-bar").waitFor({ state: "visible" });
      // The first time ever the primary opens the sheet; once a kind was chosen (on any device: this server kept the
      // iPad's), the primary converts straight to it and says it, and its chevron, Other kinds, opens the sheet.
      if (await page.locator("#select-kinds").isVisible()) {
        assert((await page.textContent("#select-section")) === "Keep as a picture", "the primary does not say the kind chosen before: " + (await page.textContent("#select-section")));
        await page.click("#select-kinds");
      } else {
        assert((await page.textContent("#select-section")) === "Convert…", "the first convert does not open the sheet: " + (await page.textContent("#select-section")));
        await page.click("#select-section");
      }
      await page.locator("#region-menu").waitFor();
      // The sheet starts on the kind chosen before (Picture), or LaTeX the first time.
      await page.click('#region-menu [data-want="text"]');
      assert((await page.textContent('#region-menu [data-act="convert"]')) === "Convert to text", "the button does not follow the kind");
      await page.keyboard.press("ArrowDown");
      assert((await page.getAttribute('#region-menu [data-want="latex"]', "aria-checked")) === "true", "the arrow key did not move the kind");
      // No reader here: the button is off, the line under it says why, and a press sends nothing.
      assert((await page.getAttribute('#region-menu [data-act="convert"]', "aria-disabled")) === "true", "the convert button is on with no reader");
      assert(((await page.textContent("#region-menu-goes")) ?? "").includes("Reading handwriting is not set up on your Mac yet"), "the sheet does not say why");
      const sent: string[] = [];
      const seen = (r: { url(): string }): void => {
        if (r.url().includes("/convert")) sent.push(r.url());
      };
      page.on("request", seen);
      await page.locator('#region-menu [data-act="convert"]').dispatchEvent("click");
      await page.waitForTimeout(200);
      page.off("request", seen);
      assert(sent.length === 0, "a convert was sent with no reader");
      await page.screenshot({ path: join(shots, name + "-notebook-sheet.png") });
      await noSideways(page, "sheet");
      await page.click('#region-menu [data-want="image"]');
      await page.click('#region-menu [data-act="convert"]');
      // Converted, the picture stands in place of the ink (the ink drawn again, no ground) and the card stays closed until its dot is pressed.
      const plate = page.locator("#overlay [data-plate]", { has: page.locator("svg.picture-ink") }).first();
      await plate.waitFor({ timeout: 15_000 });
      assert((await page.locator("#overlay .result:not([hidden])").count()) === 0, "a card opened by itself");
      const rid = (await plate.getAttribute("data-plate")) ?? "";
      await openCard(page, rid);
      const card = page.locator("#card-" + rid);
      // One switch, on the section's frame (the card does not say it again): My ink brings the ink back and takes it
      // away again; Both puts them side by side.
      const sw = page.locator('#frame-switch[data-region="' + rid + '"]');
      assert((await card.locator('[data-act^="show-"]').count()) === 0, "the card repeats the frame's switch");
      await sw.locator('[data-act="show-ink"]').click();
      await eventually("show my ink", async () => (await sw.locator('[data-act="show-ink"]').getAttribute("aria-pressed")) === "true");
      await sw.locator('[data-act="show-ink"]').click();
      await eventually("the result again", async () => (await sw.locator('[data-act="show-ink"]').getAttribute("aria-pressed")) === "false");
      await sw.locator('[data-act="show-both"]').click();
      await eventually("side by side", async () => (await sw.locator('[data-act="show-both"]').getAttribute("aria-pressed")) === "true");
      await sw.locator('[data-act="show-both"]').click();
      await eventually("in place again", async () => (await sw.locator('[data-act="show-both"]').getAttribute("aria-pressed")) === "false");
      // A picture is read by no model: the card says so once.
      assert(((await card.locator(".read-by").textContent()) ?? "") === "Kept as a picture. No model read it.", "the picture's line: " + (await card.locator(".read-by").textContent()));
      await page.screenshot({ path: join(shots, name + "-notebook-picture.png") });
      // What the dot opened before converting is in the card's list: the convert sheet again, and its close.
      await card.locator('[data-act="convert-again"]').click();
      await page.locator("#region-menu").waitFor();
      assert(!(await card.isVisible()), "the card stayed open under the sheet");
      await page.click('#region-menu [data-act="close"]');
      assert((await page.locator("#region-menu").count()) === 0, "the sheet did not close");
      await chooseTool(page, "pen");
      noErrors(watch, "convert sheet " + name);
    });

    await suite.step("notebook menu (" + name + "): a LaTeX card checks its steps by keyboard, marks each line with a reason, and keeps the focus", async () => {
      const id = "lx-" + name;
      const lp = "latex-" + name;
      await page.request.put(base + "/api/canvas/region", { data: { page: lp, region: { id, rect: { x: 60, y: 120, w: 300, h: 140 }, strokeIds: ["ink-" + id] } } });
      await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: lp, result: { kind: "latex", latex: LATEX } } });
      const region = ((await (await page.request.get(base + "/api/canvas?page=" + lp)).json()) as { regions: Record<string, unknown>[] }).regions[0]!;
      const pairs = [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }];
      // No math service runs here: its verdicts are given; the page's part is what is checked.
      await page.route("**/region/" + id + "/check-steps", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ pairs, lines: ["2x + 2 = 2(x + 1)", "2x + 2 = 2x + 1", "2x + 2 = 3"], region: { ...region, result: { ...(region.result as object), steps: pairs } } }) }),
      );
      await fresh(page, base, lp);
      // The card opens from its dot by keyboard.
      await page.focus('#overlay .handle[aria-controls="card-' + id + '"]');
      await page.keyboard.press("Enter");
      await page.locator("#card-" + id).waitFor({ state: "visible" });
      await page.focus('#overlay .result [data-act="check-steps"]');
      await page.keyboard.press("Enter");
      await page.locator("#overlay .lines .between").nth(1).waitFor();
      const labels = await page.locator("#overlay .lines .between").evaluateAll((l) => l.map((m) => m.getAttribute("aria-label")));
      assert(labels.join("|") === "Line 2 follows from line 1|Line 3 does not follow from line 2", "marks: " + labels.join("|"));
      assert(((await page.textContent("#overlay .lines li.bad .why")) ?? "").includes("line 2"), "the line that does not follow has no reason");
      assert((await page.textContent("#overlay .result-foot .k")) === "1 of 2 steps follow. Line 3 does not.", "the summary is wrong");
      await eventually("the focus stays on the primary", async () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.act === "check-steps"));
      await page.click('#overlay .result .card-acts [data-act="edit"]');
      await page.locator("#overlay .fix textarea").waitFor();
      await page.locator("#overlay .fix").getByRole("button", { name: "Cancel" }).click();
      await page.screenshot({ path: join(shots, name + "-notebook-checked.png") });
      await noSideways(page, "checked card");
      await page.unroute("**/region/" + id + "/check-steps");
      noErrors(watch, "check my steps " + name);
    });

    await suite.step("notebook menu (" + name + "): the button's corner is kept, and the panel's search finds a typed block", async () => {
      await chooseTool(page, "text");
      // A card left open: the first press on the paper only puts it away; the next places the block.
      if ((await page.locator("#overlay .result:not([hidden])").count()) > 0) {
        await tapAt(page, 200, 500);
        await eventually("the card put away", async () => (await page.locator("#overlay .result:not([hidden])").count()) === 0);
      }
      await tapAt(page, 200, 500);
      await page.locator("#new-text").fill("Pythagoras with $a^2 + b^2 = c^2$");
      await page.locator(".new-text").getByRole("button", { name: "Save" }).click();
      await page.locator("#overlay [data-plate]", { hasText: "Pythagoras" }).waitFor();
      await openMenu(page);
      await page.fill(PANEL + ' input[type="search"]', "Pythagoras");
      await page.press(PANEL + ' input[type="search"]', "Enter");
      await page.locator(PANEL + " .menu-hits a").first().waitFor();
      await closeMenu(page);
      // Left then up reaches the top left from any corner; right then takes it back to the top right.
      const corner = async (): Promise<string | undefined> => ((await (await page.request.get(base + "/api/settings")).json()) as { chrome?: { corner?: string } }).chrome?.corner;
      await page.focus(MENU);
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowUp");
      await eventually("the corner goes to the server", async () => (await corner()) === "tl");
      await page.keyboard.press("ArrowRight");
      await eventually("and back to the top right", async () => (await corner()) === "tr");
      await chooseTool(page, "pen");
      noErrors(watch, "search and corner " + name);
    });

    await suite.step("notebook menu (" + name + "): a stroke the Mac refuses is said; Copy stroke data gives it; Dismiss puts the notice away", async () => {
      const rp = "refused-" + name;
      await fresh(page, base, rp);
      // The Mac's answer to the next write, turned into a refusal (the stroke itself is real, and so is the call).
      const ops = "**/api/ops*";
      await page.route(ops, async (route) => {
        const real = await route.fetch();
        const body = (await real.json()) as { results?: { id: string }[] };
        await route.fulfill({ response: real, json: { results: (body.results ?? []).map((r) => ({ id: r.id, ok: false, error: "too-large", message: "the stroke is too large to keep" })) } });
      });
      await chooseTool(page, "pen");
      await draw(page, penLine([80, 320], [260, 330]));
      await page.locator("#refused-actions").waitFor({ state: "visible" });
      assert(((await page.textContent("#refused-text")) ?? "").startsWith("1 stroke was not saved"), "the notice reads " + (await page.textContent("#refused-text")));
      await page.unroute(ops);
      await page.click("#refused-copy");
      await eventually("Copy stroke data copied it, or showed it to copy", async () => ((await page.textContent("#refused-copy-status")) ?? "") !== "");
      if (await page.locator("#refused-data").isVisible()) assert((await page.inputValue("#refused-data")).includes("too large"), "the stroke data box does not hold the refused stroke");
      await page.screenshot({ path: join(shots, name + "-notebook-refused.png") });
      await page.click("#refused-dismiss");
      await page.locator("#refused-actions").waitFor({ state: "hidden" });
      noErrors(watch, "refused " + name);
    });
    await ctx.close();
  }
}
