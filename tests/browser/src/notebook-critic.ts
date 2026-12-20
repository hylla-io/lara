/**
 * The notebook as a demanding designer saw it (the critic's pass), on a lara-server of its own, at iPad (1180 by 820)
 * and phone (390 by 844) sizes, light and dark:
 * - a section's stepped lines stay on the paper once checked (they were fitted to nothing: an empty dashed box);
 * - the section card: one view switch (Typed · My ink · Both), exactly one primary action, one plain list with Remove in
 *   red, every target 44 points, wholly on the screen on a phone, no raw id, env-var name, "fake-" or "$0.0000" in it;
 * - the convert sheet: one primary, its foot a list with icons; a toast never says again what the sheet says, and a
 *   toast never sits on an open sheet or the ≡ panel;
 * - the ≡ sheet is solid over the ink; More's rows have no subtitles that list contents; Recently deleted is the
 *   Library's alone; fingers and the pen are in one row; Erased ink never shows two rows that read the same;
 * - every destructive action is red words, never a filled red button;
 * - the finger hint offers "Draw with a finger" and "Got it", and waits while the menu is open;
 * - the tool pill moves off writing that lies under it.
 * Contrast is computed (4.5:1 for text).
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { closeMenu, draw, openMenu, openMore, openRow, PANEL, pressDot } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const SCHEMES = ["light", "dark"] as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
/** Words no person should read at the top of a screen: a model slug, an env-var name, a test fake, four-place dollars. */
const RAW = /\b[a-z0-9-]+\/[a-z0-9.:-]+\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|fake-|\$0\.0{3}/u;

/** Once nothing moves: a picture or a measure of what is drawn, never mid-fade. */
const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

async function region(page: Page, base: string, pg: string, id: string, rect: { x: number; y: number; w: number; h: number }, result: Record<string, unknown> | null): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect, strokeIds: ["ink-" + id] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  if (result === null) return;
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result } });
  assert(res.ok(), "POST result answered " + res.status() + " " + (await res.text()));
}

/** Runs in the page: the contrast of an element's text on what is really behind it (the first painted ground up the tree). */
function contrastOf(sel: string): { ratio: number; text: string } | null {
  const e = document.querySelector<HTMLElement>(sel);
  if (!e) return null;
  const rgb = (c: string): [number, number, number, number] => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return [0, 0, 0, 0];
    const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0]!, p[1]!, p[2]!, p.length > 3 ? p[3]! : 1];
  };
  const lum = ([r, g, b]: number[]): number => {
    const f = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const fg = rgb(getComputedStyle(e).color);
  let bg: [number, number, number, number] = [255, 255, 255, 1];
  for (let n: HTMLElement | null = e; n; n = n.parentElement) {
    const c = rgb(getComputedStyle(n).backgroundColor);
    if (c[3] > 0.9) {
      bg = c;
      break;
    }
    if (n === document.body) bg = rgb(getComputedStyle(document.documentElement).backgroundColor);
  }
  const a = lum(fg);
  const b = lum(bg);
  return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), text: (e.textContent ?? "").trim().slice(0, 40) };
}

async function contrastAtLeast(page: Page, sel: string, least: number, where: string): Promise<void> {
  const c = await page.evaluate(contrastOf, sel);
  assert(c !== null, where + ": nothing at " + sel);
  assert(c.ratio >= least, where + ": " + sel + " (" + c.text + ") has contrast " + c.ratio.toFixed(2) + ", under " + least);
}

/** Every visible button and link inside, at least 44 by 44 points. */
async function targets44(page: Page, scope: string, where: string): Promise<void> {
  const small = await page.evaluate((s) => {
    const out: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>(s + " button, " + s + " a[href], " + s + " summary")) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(e).visibility === "hidden") continue;
      // A switch draws its 52 by 32 track and takes presses on a wider frame (its ::before), as lara.css sets it.
      if (e.classList.contains("switch")) {
        const hit = getComputedStyle(e, "::before");
        if (hit.content !== "none" && r.height - parseFloat(hit.top) - parseFloat(hit.bottom) >= 43.5) continue;
      }
      if (r.height < 43.5 || r.width < 43.5) out.push((e.textContent ?? e.getAttribute("aria-label") ?? "").trim().slice(0, 30) + " " + Math.round(r.width) + "x" + Math.round(r.height));
    }
    return out;
  }, scope);
  assert(small.length === 0, where + ": targets under 44 points: " + small.join(", "));
}

/** The visible text of an element, as a person reads it. */
const seen = (page: Page, sel: string): Promise<string> => page.locator(sel).first().innerText();

export async function notebookCriticSteps(suite: Suite, browser: Browser, shots: string | null): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of SCHEMES) {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const tag = name + ", " + scheme;
        const shot = async (what: string): Promise<void> => {
          if (shots === null) return;
          await still(page);
          await page.screenshot({ path: join(shots, "critic-" + what + "-" + name + "-" + scheme + ".png") });
        };
        const pg = "critic-" + name + "-" + scheme;
        const x0 = name === "ipad" ? 80 : 30;
        const w = name === "ipad" ? 260 : 200;
        const lines = "ln-" + name + "-" + scheme;
        const words = "tx-" + name + "-" + scheme;
        const raw = "rw-" + name + "-" + scheme;
        const card = (id: string): string => "#card-" + id;
        const dot = (id: string): string => '#overlay .handle[aria-controls="card-' + id + '"]';
        const plate = (id: string): string => '#overlay [data-plate="' + id + '"]';

        await suite.step("critic (" + tag + "): checked lines stay on the paper; the card has one switch, one primary and a plain list", async () => {
          await region(page, base, pg, lines, { x: x0, y: 110, w, h: 170 }, { kind: "latex", latex: "2x + 3 = 7\n2x = 4\nx = 2" });
          await region(page, base, pg, words, { x: x0, y: 420, w, h: 90 }, { kind: "text", text: "x squared plus one is five" });
          const stored = ((await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: { id: string; result: Record<string, unknown> }[] }).regions.find((r) => r.id === lines)!;
          const steps = [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }];
          await page.route("**/api/canvas/region/" + lines + "/check-steps", (route) =>
            route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ pairs: steps, lines: ["2x + 3 = 7", "2x = 4", "x = 2"], region: { ...stored, result: { ...stored.result, steps } } }) }),
          );
          await page.goto(base + "/?page=" + pg);
          await page.locator(plate(lines) + " svg.math").waitFor();
          await pressDot(page, dot(lines));
          await page.locator(card(lines)).waitFor({ state: "visible" });
          await page.click(card(lines) + ' [data-act="check-steps"]');
          await page.locator(plate(lines) + " .lines li").nth(2).waitFor();
          // The bug: a stepped list kept 16 px of overflow at any width, so its fit came out near zero.
          const sec = await page.locator(plate(lines)).boundingBox();
          const tex = await page.locator(plate(lines) + " .lines li svg.math").first().boundingBox();
          assert(sec && tex, "no plate or no line drawn");
          assert(tex.height >= 12 && tex.width >= 40, "the checked lines are drawn too small to read: " + JSON.stringify(tex));
          const inner = await page.locator(plate(lines) + " .plate-inner").evaluate((e) => e.getBoundingClientRect().height);
          assert(inner >= sec.height * 0.4, "the checked lines fill " + Math.round(inner) + " of the section's " + Math.round(sec.height) + " points");
          // One switch, one primary, one list; Remove in red.
          const c = card(lines);
          const views = await page.locator(c + " .view-seg button").allInnerTexts();
          assert(views.join("|") === "Typed|My ink|Both", "the view switch: " + views.join("|"));
          const primaries = await page.locator(c + " .btn.primary").evaluateAll((l) => l.filter((e) => (e as HTMLElement).offsetParent !== null).length);
          assert(primaries === 1, "the card has " + primaries + " primary actions");
          const rows = await page.locator(c + " .card-acts .card-act").allInnerTexts();
          assert(rows.some((r) => r.startsWith("Ask about this")) && rows.some((r) => r.startsWith("Convert again")) && rows.some((r) => r.startsWith("Remove")), "the list: " + rows.join(" | "));
          assert((await page.locator(c + " details.more").count()) === 0, "the card still has a More row");
          const red = await page.locator(c + ' [data-act="remove"]').evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
          const bad = await page.evaluate(() => {
            const p = document.createElement("i");
            p.style.color = "var(--bad)";
            document.body.append(p);
            const v = getComputedStyle(p).color;
            p.remove();
            return v;
          });
          assert(red[0] === bad && /rgba\(0, 0, 0, 0\)|transparent/.test(red[1]!), "Remove is not red words: " + red.join(" "));
          const text = await seen(page, c);
          assert(!RAW.test(text), "the card shows a raw id or price: " + (RAW.exec(text)?.[0] ?? ""));
          assert(!/Section \d+ ·|More\s+(source|ask|edit)/.test(text), "the card's head names its section or lists More: " + text.slice(0, 80));
          await targets44(page, c, "the card");
          const box = await page.locator(c).boundingBox();
          assert(box && box.y >= 0 && box.y + box.height <= viewport.height + 0.5 && box.x >= 0 && box.x + box.width <= viewport.width + 0.5, "the card is not wholly on the screen: " + JSON.stringify(box));
          for (const sel of [c + " .result-foot .k", c + " .card-act", c + ' .view-seg button[aria-pressed="false"]', c + " .card-act .small"]) await contrastAtLeast(page, sel, 4.5, tag);
          // The finger hint never shows over an open card.
          assert(!(await page.locator("#finger-hint").isVisible()), "the finger hint shows over the card");
          await shot("card-checked");
          await page.keyboard.press("Escape");
          noErrors(watch, "critic card " + tag);
        });

        await suite.step("critic (" + tag + "): the view switch is one row of toggles; the text card offers Typed, My ink and Both", async () => {
          await pressDot(page, dot(words));
          const c = card(words);
          await page.locator(c).waitFor({ state: "visible" });
          const views = await page.locator(c + " .view-seg button").allInnerTexts();
          // No hand is stored on this server: "In my hand" is not offered.
          assert(views.join("|") === "Typed|My ink|Both", "the text card's switch: " + views.join("|"));
          await page.click(c + ' [data-act="show-ink"]');
          await eventually("My ink pressed", async () => (await page.getAttribute(c + ' [data-act="show-ink"]', "aria-pressed")) === "true");
          await page.click(c + ' [data-act="show-ink"]');
          await eventually("Typed again", async () => (await page.getAttribute(c + ' [data-act="show-result"]', "aria-pressed")) === "true");
          const one = await page.locator(c + " .btn.primary").count();
          assert(one === 1 && (await page.innerText(c + " .btn.primary")) === "Edit", "the text card's one primary is not Edit");
          await shot("card-text");
          await page.keyboard.press("Escape");
          noErrors(watch, "critic switch " + tag);
        });

        await suite.step("critic (" + tag + "): the convert sheet has one primary; a toast never repeats it or covers an open sheet", async () => {
          await region(page, base, pg, raw, { x: x0, y: 560, w, h: 80 }, null);
          await page.goto(base + "/?page=" + pg);
          const h = '#overlay .handle[aria-controls="region-menu"]';
          await page.locator(h).first().waitFor({ state: "attached" });
          await pressDot(page, h);
          const sheet = "#region-menu";
          await page.locator(sheet).waitFor({ state: "visible" });
          const primaries = await page.locator(sheet + " .btn.primary").count();
          assert(primaries === 1, "the convert sheet has " + primaries + " primaries");
          assert((await page.innerText(sheet + " h2")) === "Turn this into", "the sheet's title: " + (await page.innerText(sheet + " h2")));
          assert((await page.locator(sheet + " .card-acts .card-act").count()) === 2, "the sheet's foot is not a list of two");
          const text = await seen(page, sheet);
          assert(!RAW.test(text), "the sheet shows a raw id: " + (RAW.exec(text)?.[0] ?? ""));
          await targets44(page, sheet, "the convert sheet");
          await contrastAtLeast(page, sheet + " .btn.primary", 4.5, tag);
          await shot("convert-sheet");
          await page.keyboard.press("Escape");
          await page.locator(sheet).waitFor({ state: "hidden" });
          // A toast while the ≡ panel is open stands clear of it: a rename the Mac turns down.
          await page.route("**/api/pages/*/rename", (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
          await openMenu(page);
          await page.click("#page-rename");
          await page.fill("#rename-input", "Another name");
          await page.press("#rename-input", "Enter");
          await page.locator("#message").waitFor({ state: "visible" });
          await eventually("the toast's words", async () => ((await page.textContent("#message")) ?? "") !== "");
          await still(page);
          const toast = await page.locator("#message").boundingBox();
          const panel = await page.locator(PANEL).boundingBox();
          assert(toast && panel, "no toast or panel");
          assert(!overlap(toast, panel), "the toast sits on the ≡ panel: " + JSON.stringify([toast, panel]));
          const menuBtn = await page.locator(".menu-btn").boundingBox();
          assert(menuBtn !== null && !overlap(toast, menuBtn), "the toast sits on the ≡ button: " + JSON.stringify([toast, menuBtn]));
          assert(toast.x >= 0 && toast.x + toast.width <= viewport.width + 0.5 && toast.y >= 0 && toast.y + toast.height <= viewport.height + 0.5, "the toast is cut off: " + JSON.stringify(toast));
          await shot("toast-beside-menu");
          await page.unrouteAll({ behavior: "ignoreErrors" });
          await closeMenu(page);
          // The rename turned down on purpose is the only error.
          const left = watch.take().filter((l) => !/rename|status of 500/.test(l));
          assert(left.length === 0, "critic sheet " + tag + ": " + left.join("; "));
        });

        await suite.step("critic (" + tag + "): the ≡ sheet is solid over the ink; More lists no contents; one place each for pen, fingers and erased ink", async () => {
          await draw(page, penLine([viewport.width / 2 - 100, viewport.height - 120], [viewport.width / 2 + 100, viewport.height - 110]));
          await openMore(page);
          await still(page);
          const look = await page.locator(PANEL).evaluate((e) => [getComputedStyle(e).opacity, getComputedStyle(e).backgroundColor]);
          assert(look[0] === "1" && !/rgba\([^)]*, 0(\.\d+)?\)/.test(look[1]!), "the sheet is not solid: " + look.join(" "));
          const btn = await page.locator(".menu-btn").evaluate((e) => getComputedStyle(e).backgroundColor);
          assert(!/rgba\([^)]*, 0(\.\d+)?\)/.test(btn), "the ≡ button lets ink through: " + btn);
          for (const [sel, said] of [["#nb-more > summary", "More"], ["#page-more > summary", "This page"], ["#erased-ink > summary", "Erased ink"]] as const) {
            const t = (await page.innerText(sel)).replace(/\s+/g, " ").trim();
            assert(t === said, sel + " says " + JSON.stringify(t));
          }
          assert((await page.locator("#deleted-pages").count()) === 0, "Recently deleted is in the menu as well as in the Library");
          const fingers = await page.evaluate(() => [...document.querySelectorAll("b, label")].filter((e) => e.textContent?.trim() === "Finger draws").length);
          assert(fingers === 1, "Finger draws is in " + fingers + " places");
          // Clear and Delete: red words, no fill.
          await openRow(page, "page-more");
          for (const sel of ["#clear-page", "#page-delete-here"]) {
            const bg = await page.locator(sel).evaluate((e) => getComputedStyle(e).backgroundColor);
            assert(/rgba\(0, 0, 0, 0\)|transparent/.test(bg), sel + " is a filled button: " + bg);
            await contrastAtLeast(page, sel, 4.5, tag);
          }
          await targets44(page, PANEL, "the ≡ menu");
          await shot("menu-more");
          await closeMenu(page);
          noErrors(watch, "critic menu " + tag);
        });

        await suite.step("critic (" + tag + "): Erased ink never shows two rows that read the same", async () => {
          for (let i = 0; i < 2; i++) {
            await draw(page, penLine([120 + i * 10, 200 + i * 40], [220 + i * 10, 205 + i * 40]));
            await page.focus("#ink");
            await page.keyboard.press("Meta+z");
          }
          await openRow(page, "erased-ink");
          await page.locator("#erased-list li").first().waitFor();
          const rows = (await page.locator("#erased-list li b").allInnerTexts()).map((t) => t.trim());
          assert(new Set(rows).size === rows.length, "two rows read the same: " + rows.join(" | "));
          await shot("erased-ink");
          await closeMenu(page);
          noErrors(watch, "critic erased " + tag);
        });

        await ctx.close();
      }

      await suite.step("critic (" + name + "): the finger hint offers Draw with a finger and Got it, and waits while the menu is open", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        await page.goto(base + "/?page=hint-" + name);
        await page.locator("#ink").waitFor();
        // A finger slides on the paper: the page moves, nothing is drawn.
        await page.evaluate(() => {
          const ink = document.querySelector("#ink")!;
          const at = (type: string, x: number, y: number, buttons: number): boolean => ink.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 41, pointerType: "touch", isPrimary: true, buttons, clientX: x, clientY: y, width: 10, height: 10, pressure: buttons ? 0.5 : 0 }));
          at("pointerdown", 200, 400, 1);
          for (let i = 1; i <= 6; i++) at("pointermove", 200 + i * 12, 400 + i * 6, 1);
          at("pointerup", 272, 436, 0);
        });
        await page.locator("#finger-hint").waitFor({ state: "visible" });
        await still(page);
        const acts = await page.locator("#finger-hint button").allInnerTexts();
        assert(acts.join("|") === "Draw with a finger|Got it", "the hint offers: " + acts.join("|"));
        const hb = await page.locator("#finger-hint").boundingBox();
        assert(hb && hb.x >= 0 && hb.x + hb.width <= viewport.width + 0.5, "the hint is cut off at this width: " + JSON.stringify(hb));
        await targets44(page, "#finger-hint", "the finger hint");
        await contrastAtLeast(page, "#finger-hint-words", 4.5, name);
        if (shots !== null) {
          await still(page);
          await page.screenshot({ path: join(shots, "critic-finger-hint-" + name + "-light.png") });
        }
        await openMenu(page);
        assert(!(await page.locator("#finger-hint").isVisible()), "the hint shows over the open menu");
        await closeMenu(page);
        await page.locator("#finger-hint").waitFor({ state: "visible" });
        await page.click('#finger-hint [data-act="finger-on"]');
        await page.locator("#finger-hint").waitFor({ state: "hidden" });
        await openRow(page, "settings");
        assert((await page.getAttribute("#finger-draws", "aria-checked")) === "true", "Draw with a finger did not turn Finger draws on");
        await closeMenu(page);
        noErrors(watch, "critic hint " + name);
        await ctx.close();
      });
    }

    await suite.step("critic (ipad): at rest the tool pill covers no writing", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const pg = "critic-pill";
      await region(page, base, pg, "under-pill", { x: 20, y: 330, w: 380, h: 160 }, { kind: "text", text: "the absolute value of a number is never negative" });
      await page.goto(base + "/?page=" + pg);
      await page.locator('#overlay [data-plate="under-pill"]').waitFor();
      if (await page.locator("#toolpill").isHidden()) {
        await openMore(page);
        await page.click("#tools-switch");
        await closeMenu(page);
      }
      await page.locator("#toolpill").waitFor({ state: "visible" });
      await eventually("the pill clear of the writing", async () => {
        const p = await page.locator("#toolpill").boundingBox();
        const t = await page.locator('#overlay [data-plate="under-pill"] .plate-inner').boundingBox();
        return p !== null && t !== null && !overlap(p, t);
      });
      if (shots !== null) {
        await still(page);
        await page.screenshot({ path: join(shots, "critic-pill-clear-ipad-light.png") });
      }
      noErrors(watch, "critic pill");
      await ctx.close();
    });
  } finally {
    await server.stop();
  }
}
