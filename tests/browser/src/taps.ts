/**
 * Taps, counted as a person makes them, on the iPad and the phone, in light and dark:
 * - converting: the first time Select, a loop, Convert…, a kind and Convert; after that Select, a loop and the primary,
 *   which says the kind (here "Keep as a picture") and converts at once; its chevron, Other kinds, opens the sheet. The
 *   kind is kept with the writing settings (on every device), and the pen is back in hand after; Select pressed twice
 *   stays on, and says so.
 * - My ink: a finger tap on a converted section shows its frame with the view switch; My ink is the second tap.
 * - dictating: the pill's Text, then the box's mic (two taps); with the tools off, ≡ and Dictate.
 * - Pen and fingers: ≡ › More › Pen and fingers, there with the tools on the page too.
 * And the pen's width: a width kept the old way ("bold", a hidden multiplier) is folded into the pen's own width once,
 * and the key goes; the notebook's stroke and the training's pen are then the same width.
 * Each place is photographed: the Select bar with its direct Convert and chevron, the frame with its switch, the pill
 * with Text and the tip's icon, the text box with its mic.
 */
import { join } from "node:path";
import type { Browser, Page, Request } from "playwright";
import { PALM_AFTER_MS } from "../../../apps/lara-sida/src/canvas-palm.ts";
import { ptOfPx } from "../../../apps/lara-sida/src/tool-sizes.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { SIZES } from "./look.ts";
import { chooseTool, draw, MENU, PANEL, pressDot } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine, penLoop } from "./strokes.ts";

interface Region {
  readonly id: string;
  readonly state: string;
  readonly show?: string;
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly result?: { kind: string };
}

const regions = async (page: Page, base: string, pg: string): Promise<Region[]> => ((await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: Region[] }).regions;
const writing = async (page: Page, base: string): Promise<Record<string, unknown>> => (((await (await page.request.get(base + "/api/settings")).json()) as { writing?: Record<string, unknown> }).writing ?? {});

function recordPenLifts(): void {
  for (const type of ["pointerup", "pointercancel"]) {
    addEventListener(type, (e) => {
      if ((e as PointerEvent).pointerType === "pen") (window as unknown as { penUpAt: number }).penUpAt = e.timeStamp;
    }, true);
  }
}

/** A finger's tap at a point of the screen, on the canvas. */
function fingerTap(args: { x: number; y: number; id: number }): void {
  const t = document.querySelector("#ink")!;
  for (const [type, buttons] of [["pointerdown", 1], ["pointerup", 0]] as const) {
    t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: args.id, pointerType: "touch", isPrimary: true, button: 0, buttons, pressure: buttons ? 0.5 : 0, width: 10, height: 10, clientX: args.x, clientY: args.y }));
  }
}

/** A few strokes of writing, in screen points from the canvas's corner. */
async function write(page: Page, x: number, y: number): Promise<void> {
  for (let k = 0; k < 3; k++) await draw(page, penLine([x + k * 30, y], [x + k * 30 + 20, y + 40], 10));
}

/**
 * A slow Mac: the next section's own write waits until let go, and the converts asked for meanwhile are counted. A
 * section just made must be on the Mac before its convert is asked for, or the Mac answers that it has none.
 */
async function holdNextSection(page: Page): Promise<{ held(): boolean; converts(): number; letGo(): Promise<void> }> {
  let held = false;
  let converts = 0;
  let go!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  const at = "**/api/canvas/region";
  const onRequest = (r: Request): void => {
    if (r.method() === "POST" && r.url().endsWith("/convert")) converts += 1;
  };
  page.on("request", onRequest);
  const passed: Promise<void>[] = [];
  await page.route(at, (route) => {
    held = true;
    const pass = gate.then(() => route.continue());
    passed.push(pass);
    return pass;
  });
  return {
    held: () => held,
    converts: () => converts,
    async letGo() {
      page.off("request", onRequest);
      go();
      await Promise.all(passed);
      await page.unroute(at);
    },
  };
}

/** One line per count, read into the report from the run's output. */
const said = (line: string): void => console.log("taps: " + line);

export async function tapSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  let pointer = 9000;
  for (const [name, viewport] of SIZES) {
    for (const scheme of ["light", "dark"] as const) {
      const tag = name + "-" + scheme;
      await suite.step("taps (" + tag + "): convert in two taps after the first; My ink in two; dictate in two; Pen and fingers with the tools on the page", async () => {
        // A server of its own: the kind chosen is kept with the writing settings, and this step starts with none.
        const server = await startServer();
        const base = server.base;
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
        await ctx.addInitScript(recordPenLifts);
        try {
          const page = await ctx.newPage();
          const watch = watchPage(page);
          const pg = "taps-" + tag;
          await page.goto(base + "/?page=" + pg);
          await page.locator("#ink").waitFor();
          // The tools are on the page on a tablet; on the phone they are off by default, and ≡ holds the same acts.
          const pillOn = await page.locator("#toolpill").isVisible();
          assert(pillOn === (name === "ipad"), "the tools on the page: " + pillOn + " on the " + name);
          let taps = 0;
          const tap = async (sel: string): Promise<void> => {
            await page.locator(sel).first().waitFor({ state: "visible" });
            assert(await page.locator(sel).first().isEnabled(), sel + " is not enabled");
            await page.click(sel);
            taps++;
          };
          const SELECT = '#toolpill [data-tool="select"]';
          const PEN = '#toolpill [data-tool="pen"]';
          const narrow = viewport.width < 600;
          const x1 = narrow ? 60 : 160;
          const x2 = narrow ? 60 : 560;
          const y1 = 200;
          const y2 = narrow ? 460 : 200;
          if (pillOn) {
            // The first convert ever: the primary says Convert… and opens the sheet.
            await write(page, x1, y1);
            await eventually("the ink kept", async () => ((await (await page.request.get(base + "/api/strokes?page=" + pg)).json()) as { strokes: unknown[] }).strokes.length === 3, 15_000);
            taps = 0;
            await tap(SELECT);
            await draw(page, penLoop(x1 - 20, y1 - 20, 130, 90));
            await page.locator("#select-section").waitFor({ state: "visible" });
            assert((await page.textContent("#select-section")) === "Convert…", "the first convert says " + (await page.textContent("#select-section")));
            assert(!(await page.locator("#select-kinds").isVisible()), "the chevron shows before any kind was chosen");
            await tap("#select-section");
            await page.locator("#region-menu").waitFor();
            await tap('#region-menu [data-want="image"]');
            await tap('#region-menu [data-act="convert"]');
            await eventually("the first section kept as a picture", async () => (await regions(page, base, pg)).some((r) => r.state === "converted"), 15_000);
            const first = taps;
            await eventually("the kind kept with the writing settings", async () => (await writing(page, base)).convertKind === "image", 15_000);
            await eventually("the pen back in hand after Convert", async () => (await page.getAttribute(PEN, "aria-pressed")) === "true");
            assert(await page.locator("#select-bar").isHidden(), "the Select bar stays after Convert");
            // Then: Select, a loop, and the primary, which names the kind and converts at once.
            await write(page, x2, y2);
            await eventually("the ink kept", async () => ((await (await page.request.get(base + "/api/strokes?page=" + pg)).json()) as { strokes: unknown[] }).strokes.length === 6, 15_000);
            taps = 0;
            await tap(SELECT);
            await draw(page, penLoop(x2 - 20, y2 - 20, 130, 90));
            await page.locator("#select-section").waitFor({ state: "visible" });
            assert((await page.textContent("#select-section")) === "Keep as a picture", "the primary does not name the kind kept: " + (await page.textContent("#select-section")));
            const chevron = page.locator("#select-kinds");
            assert(await chevron.isVisible(), "no chevron for the other kinds");
            assert((await chevron.getAttribute("aria-label")) === "Other kinds", "the chevron is named " + (await chevron.getAttribute("aria-label")));
            const cb = (await chevron.boundingBox())!;
            assert(cb.width >= 44 && cb.height >= 44, "the chevron is under 44 points: " + JSON.stringify(cb));
            await page.screenshot({ path: join(shots, tag + "-taps-select-bar-direct.png") });
            const slowMac = scheme === "dark" ? await holdNextSection(page) : null;
            await tap("#select-section");
            if (slowMac !== null) {
              // The newest section's dot turns: its picture is made, and the convert would be asked for now.
              await eventually("the section waits for its own write", async () => slowMac.held() && (await page.locator("#overlay .handle").last().getAttribute("data-state")) === "converting");
              assert(slowMac.converts() === 0, "the convert was asked for before the Mac held the section");
              await slowMac.letGo();
            }
            await eventually("the second section converted in two taps", async () => (await regions(page, base, pg)).filter((r) => r.state === "converted").length === 2, 15_000);
            const second = taps;
            assert(second === 2, "converting took " + second + " taps after the first");
            await eventually("the pen back in hand", async () => (await page.getAttribute(PEN, "aria-pressed")) === "true");
            said(tag + " convert: first " + first + " taps (Select, Convert…, a kind, Convert, and a loop), then " + second + " (Select, Keep as a picture, and a loop)");
          } else {
            // The phone, tools off: ≡ › Mark to convert, a box, then the sheet; it starts on the kind kept.
            for (const [x, y, n, firstTime] of [[x1, y1, 3, true], [x2, y2, 6, false]] as const) {
              await write(page, x, y);
              await eventually("the ink kept", async () => ((await (await page.request.get(base + "/api/strokes?page=" + pg)).json()) as { strokes: unknown[] }).strokes.length === n, 15_000);
              taps = 0;
              await tap(MENU);
              await tap(PANEL + ' [data-tool="section"]');
              await page.locator(PANEL).waitFor({ state: "hidden" });
              await draw(page, penLine([x - 20, y - 20], [x + 110, y + 70], 16));
              await page.locator("#region-menu").waitFor();
              if (firstTime) await tap('#region-menu [data-want="image"]');
              else assert((await page.getAttribute('#region-menu [data-want="image"]', "aria-checked")) === "true" || (await page.getAttribute('#region-menu [data-want="image"]', "aria-pressed")) === "true", "the sheet does not start on the kind kept");
              if (!firstTime) await page.screenshot({ path: join(shots, tag + "-taps-sheet-kept-kind.png") });
              await tap('#region-menu [data-act="convert"]');
              await eventually("converted", async () => (await regions(page, base, pg)).filter((r) => r.state === "converted").length === (firstTime ? 1 : 2), 15_000);
              // The picture stands on the page in place of the ink (no busy ring left behind).
              await eventually("the picture drawn", async () => (await page.locator("#overlay [data-plate] svg.picture-ink").count()) === (firstTime ? 1 : 2), 15_000);
              said(tag + " convert (tools off): " + (firstTime ? "first " : "then ") + taps + " taps (≡, Mark to convert, " + (firstTime ? "a kind, " : "") + "Convert, and a box)");
              if (firstTime) await eventually("the kind kept with the writing settings", async () => (await writing(page, base)).convertKind === "image", 15_000);
              await page.locator("#region-menu").waitFor({ state: "detached" });
              // Marking stays in hand after a convert (as it did): the pen again, for the next writing.
              await chooseTool(page, "pen");
            }
          }

          // Select pressed twice stays on, and says so; a Convert then leaves it in hand.
          if (name === "ipad" && scheme === "light") {
            await page.click(SELECT);
            await page.click(SELECT);
            assert((await page.getAttribute(SELECT, "aria-label")) === "Select, stays on", "Select twice is named " + (await page.getAttribute(SELECT, "aria-label")));
            assert((await page.getAttribute(SELECT, "data-stay")) !== null, "Select twice shows no lock");
            await page.click(SELECT);
            assert((await page.getAttribute(SELECT, "aria-label")) === "Select", "a third press does not let it go: " + (await page.getAttribute(SELECT, "aria-label")));
            await page.click(PEN);
          }

          // My ink: a finger tap on the section shows its frame and switch; My ink is the second tap.
          const sec = (await regions(page, base, pg)).find((r) => r.state === "converted")!;
          const plate = (await page.locator('#overlay [data-plate="' + sec.id + '"]').boundingBox())!;
          await page.waitForFunction((ms) => performance.now() - ((window as unknown as { penUpAt?: number }).penUpAt ?? -Infinity) > ms, PALM_AFTER_MS);
          taps = 0;
          await page.evaluate(fingerTap, { x: plate.x + plate.width / 2, y: plate.y + plate.height / 2, id: pointer++ });
          taps++;
          const sw = '#frame-switch[data-region="' + sec.id + '"]';
          await page.locator(sw).waitFor({ state: "visible" });
          const names = await page.locator(sw + " button").evaluateAll((bs) => bs.map((b) => b.textContent));
          assert(names.includes("My ink"), "the switch holds " + names.join(", "));
          await targets(page, sw + " button", "the frame's switch");
          await page.screenshot({ path: join(shots, tag + "-taps-frame-switch.png") });
          await tap(sw + ' [data-act="show-ink"]');
          await eventually("My ink kept", async () => (await regions(page, base, pg)).find((r) => r.id === sec.id)?.show === "ink", 15_000);
          assert(taps === 2, "My ink took " + taps + " taps");
          said(tag + " my ink: " + taps + " taps (a tap on the section, My ink)");
          await page.keyboard.press("Escape");

          // Dictating: the pill's Text opens a typed box with its mic; the mic is the second tap (not pressed here: no
          // microphone in a test; the speech unit presses it with its fake). With the tools off: ≡ › Dictate (the box
          // opens listening, so it is pressed only in the speech unit).
          taps = 0;
          if (!pillOn) {
            await tap(MENU);
            const dictate = page.locator(PANEL + " #dictate-here");
            await dictate.waitFor({ state: "visible" });
            assert((await dictate.textContent())?.trim() === "Dictate", "the row says " + (await dictate.textContent()));
            taps++;
            said(tag + " dictate (tools off): " + taps + " taps (≡, Dictate)");
            await page.keyboard.press("Escape");
            await page.locator(PANEL).waitFor({ state: "hidden" });
            // The typed box of ≡ › More › Text (a tap places it) has the same mic.
            await chooseTool(page, "text");
            await draw(page, [{ x: 200, y: 640, pressure: 0.4 }, { x: 200, y: 640, pressure: 0.4 }]);
          } else await tap("#pill-text");
          await page.locator("#new-text").waitFor({ state: "visible" });
          const mic = page.locator('.new-text [data-speech="mic"]');
          await mic.waitFor({ state: "visible" });
          assert(await mic.isEnabled(), "the text box's mic is off");
          const mb = (await mic.boundingBox())!;
          assert(mb.width >= 44 && mb.height >= 44, "the mic is under 44 points");
          taps++;
          await page.screenshot({ path: join(shots, tag + "-taps-text-box-mic.png") });
          if (pillOn) said(tag + " dictate: " + taps + " taps (Text on the pill, the box's mic)");
          await page.keyboard.press("Escape");
          await page.locator("#new-text").waitFor({ state: "hidden" });

          // The pill: Pen named and drawn by its tip, Text beside Select.
          if (pillOn) assert((await page.getAttribute(PEN, "aria-label")) === "Pen: pen", "the pill's Pen is named " + (await page.getAttribute(PEN, "aria-label")));
          if (pillOn) {
            assert((await page.locator(PEN + " svg.tip-icon").count()) === 1, "the pill's Pen shows no tip icon");
            await page.locator("#toolpill").screenshot({ path: join(shots, tag + "-taps-pill.png") });
          }

          // Pen and fingers, with the tools on the page or not.
          // From a fresh load, More closed, as a person comes to it.
          await page.reload();
          await page.locator("#ink").waitFor();
          // The preview sent as the page was left is on the server, whatever the browser said of it (harness.ts isLastSend).
          await eventually("the preview kept as the page was left", async () => ((await (await page.request.get(base + "/api/library")).json()) as { thumbs: Record<string, { strokes: number }> }).thumbs[pg]?.strokes === 6, 15_000);
          taps = 0;
          await tap(MENU);
          if (!(await page.locator("#nb-more").evaluate((d) => (d as HTMLDetailsElement).open))) await tap("#nb-more > summary");
          await tap("#pen-more > summary");
          await page.locator("#finger-draws").waitFor({ state: "visible" });
          said(tag + " pen and fingers: " + taps + " taps (≡, More, Pen and fingers)");
          if (!pillOn) {
            // The tools turned on on the phone (the switch is right there): the same two taps to convert, the pill with Text.
            await page.click("#tools-switch");
            await page.keyboard.press("Escape");
            await page.locator(PANEL).waitFor({ state: "hidden" });
            await page.locator("#toolpill").waitFor({ state: "visible" });
            await page.locator("#toolpill").screenshot({ path: join(shots, tag + "-taps-pill.png") });
            await write(page, 200, 620);
            await eventually("the ink kept", async () => ((await (await page.request.get(base + "/api/strokes?page=" + pg)).json()) as { strokes: unknown[] }).strokes.length === 9, 15_000);
            taps = 0;
            await tap(SELECT);
            await draw(page, penLoop(180, 600, 130, 90));
            await page.locator("#select-section").waitFor({ state: "visible" });
            assert((await page.textContent("#select-section")) === "Keep as a picture", "the phone's primary says " + (await page.textContent("#select-section")));
            assert(await page.locator("#select-kinds").isVisible(), "no chevron on the phone");
            await page.screenshot({ path: join(shots, tag + "-taps-select-bar-direct.png") });
            await tap("#select-section");
            await eventually("converted in two taps on the phone", async () => (await regions(page, base, pg)).filter((r) => r.state === "converted").length === 3, 15_000);
            said(tag + " convert (tools on): " + taps + " taps (Select, Keep as a picture, and a loop)");
          } else {
            await page.keyboard.press("Escape");
            await page.locator(PANEL).waitFor({ state: "hidden" });
          }
          noErrors(watch, "taps " + tag);
        } finally {
          await ctx.close();
          await server.stop();
        }
      });
    }
  }

  await suite.step("card hints: Ask about this and Explain this to me each carry a one-line hint until first used, then never again", async () => {
    const server = await startServer();
    const base = server.base;
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 });
    try {
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const pg = "hints";
      const id = "h1";
      await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 300, y: 260, w: 320, h: 120 }, strokeIds: ["ink-h1"] } } });
      await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text: "The mean of the sample" } } });
      const openCard = async (): Promise<void> => {
        await page.goto(base + "/?page=" + pg);
        await page.locator('#overlay [data-plate="' + id + '"]').waitFor();
        await pressDot(page, '#overlay .handle[aria-controls="card-' + id + '"]');
        await page.locator("#card-" + id).waitFor({ state: "visible" });
      };
      await openCard();
      const ask = "#hint-ask-" + id;
      const explain = "#hint-explain-" + id;
      assert(await page.locator(ask).isVisible(), "no hint under Ask about this the first time");
      assert(await page.locator(explain).isVisible(), "no hint under Explain this to me the first time");
      // Each hint is the act's description, read with its name.
      const askBtn = page.locator("#card-" + id + ' [data-act="ask"]');
      assert(((await askBtn.getAttribute("aria-describedby")) ?? "").includes("hint-ask-" + id), "Ask about this is not described by its hint");
      await askBtn.click();
      // The tutor opens beside the page (here it says no model is set up: the hint is used all the same).
      await page.locator("#note-tutor").waitFor({ state: "visible" });
      await openCard();
      assert((await page.locator(ask).count()) === 0, "the Ask hint shows again after Ask was used");
      assert(await page.locator(explain).isVisible(), "the Explain hint went though Explain was never used");
      noErrors(watch, "card hints");
    } finally {
      await ctx.close();
      await server.stop();
    }
  });

  await suite.step("pen width: a width kept the old way (bold) is folded into the pen once; the notebook's stroke and the training's pen are the same width", async () => {
    const server = await startServer();
    const base = server.base;
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 });
    try {
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.goto(base + "/?page=width");
      await page.locator("#ink").waitFor();
      const w0 = Number(((await writing(page, base)).pen as { width?: number } | undefined)?.width ?? 3);
      // As an older Lära kept it: "bold" beside the pen, drawn 1.8 times as wide with nothing saying so.
      await page.evaluate(() => localStorage.setItem("lara-canvas-width", "bold"));
      await page.reload();
      await page.locator("#ink").waitFor();
      const want = Math.round(w0 * 1.8 * 10) / 10;
      await eventually("the old width folded into the pen", async () => ((await writing(page, base)).pen as { width?: number } | undefined)?.width === want, 15_000);
      assert((await page.evaluate(() => localStorage.getItem("lara-canvas-width"))) === null, "the old key is still kept");
      await draw(page, penLine([300, 300], [500, 340], 12));
      const strokes = async (): Promise<{ baseWidth: number }[]> => ((await (await page.request.get(base + "/api/strokes?page=width")).json()) as { strokes: { baseWidth: number }[] }).strokes;
      await eventually("the stroke kept", async () => (await strokes()).length === 1, 15_000);
      const drawn = (await strokes())[0]!.baseWidth;
      assert(Math.abs(drawn - want) < 0.01, "the notebook draws " + drawn + " where the pen says " + want);
      // A second load folds nothing more.
      await page.reload();
      await page.locator("#ink").waitFor();
      await page.waitForLoadState("networkidle");
      assert(((await writing(page, base)).pen as { width?: number }).width === want, "the width was folded twice");
      // The training's pen: the same width, from the same settings.
      await page.goto(base + "/hand.html#walk");
      await page.locator(".walk-pen").waitFor();
      await page.click(".walk-pen");
      await page.locator("#walk-pen-panel").waitFor();
      // Both panels show the width in points; the notebook's own panel says the same.
      const shown = Number(await page.getAttribute("#walk-pen-width", "aria-valuenow"));
      assert(Math.abs(shown - ptOfPx(drawn)) < 0.05, "the training's pen is " + shown + " pt where the notebook drew " + ptOfPx(drawn) + " pt");
      said("pen width: bold folded " + w0 + " → " + want + " px; notebook stroke " + drawn + " px (" + ptOfPx(drawn) + " pt), training pen " + shown + " pt");
      noErrors(watch, "pen width");
    } finally {
      await ctx.close();
      await server.stop();
    }
  });
}

async function targets(page: Page, sel: string, where: string): Promise<void> {
  const small = await page.locator(sel).evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).filter((r) => r.width < 43.5 || r.height < 43.5).length);
  assert(small === 0, small + " targets under 44 points in " + where);
}
