import { tutorial } from "./format.ts";
import { line } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import type { Locator } from "./pw.ts";
import { promptStrokes, promptText } from "./walk-writing.ts";
import { walkPlan, type WalkSetup } from "../apps/lara-sida/src/hand-walk.ts";

type Stored = { progress?: { entries?: Record<string, { status?: string }>; walk?: { patches?: Record<string, unknown[]> } } | null };
const stored = async (kit: Kit): Promise<Stored> => (await (await kit.page.request.get(kit.base + "/api/hand")).json()) as Stored;
const patchesOf = async (kit: Kit, letter: string): Promise<unknown[]> => (await stored(kit)).progress?.walk?.patches?.[letter] ?? [];
const viewOf = async (kit: Kit): Promise<number[]> => ((await kit.page.getAttribute(".walk-stage", "data-view")) ?? "0,0,1").split(",").map(Number);
const turned = async (kit: Kit): Promise<number> => Number(await kit.page.getAttribute(".walk-handle", "aria-valuenow"));

/** Writes the word the walk asks for, with the Pencil, on its lines. */
async function writeWord(kit: Kit): Promise<void> {
  await kit.write(await promptStrokes(kit.page), { on: ".walk-stage" });
  await kit.page.locator(".walk-again:visible").waitFor();
}

/** Next, and the walk asks for another word. */
async function next(kit: Kit): Promise<string> {
  const was = await promptText(kit.page);
  await kit.tap(".walk-next");
  await kit.until("the next word", async () => (await promptText(kit.page)) !== was);
  return was;
}

/** A pen stroke through points on an element, given in fractions of its box. */
async function across(kit: Kit, selector: string, ...through: readonly (readonly [number, number])[]): Promise<void> {
  const box = await kit.page.locator(selector).boundingBox();
  if (box === null) throw new Error("no " + selector + " to draw on");
  const at = (p: readonly [number, number]): [number, number] => [box.width * p[0], box.height * p[1]];
  const stroke = through.slice(1).flatMap((p, i) => line(at(through[i]!), at(p), 10).slice(i === 0 ? 0 : 1));
  await kit.write([stroke], { on: selector });
}

/** Back to the start of My hand by the trail, then one of its rows. */
async function row(kit: Kit, href: string, heading: string): Promise<void> {
  await kit.tap(kit.page.locator(".bar .crumbs a", { hasText: "My hand" }));
  await kit.page.locator("#start:not([hidden])").waitFor();
  await kit.tap('#start a.row[href="' + href + '"]');
  await kit.until("the place " + heading, async () => ((await kit.page.textContent("#place-h")) ?? "") === heading);
}

let letter = "";
const undoIn = (kit: Kit, scope: string): Locator => kit.page.locator(scope + " .btn", { hasText: /^Undo$/ });

export default tutorial({
  id: "train-your-hand",
  title: "Train your hand",
  summary: "Teach Lära your handwriting, so typed math can be shown in your own hand.",
  tryIt: { href: "/hand.html", label: "Open My hand" },
  device: "ipad",
  poster: 4,
  async setup(page, kit) {
    await kit.go("/?page=train-your-hand");
    await page.locator("#ink").waitFor();
    // A person who has used the Pencil here before: the walk knows it, and fingers never draw. (On a first visit the
    // walk learns it from the first stroke, and re-attaches the pen while that stroke is still being written.)
    await page.evaluate(() => localStorage.setItem("lara-hand-pen-seen", "1"));
  },
  steps: [
    {
      say: "Lära can learn your handwriting, and write in it. Open the menu, and tap My hand.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap('#shell-menu a[href="/hand.html"]');
        await page.waitForURL(/\/hand\.html/);
        await kit.until("the hand loaded", async () => !((await page.textContent("#start-gist")) ?? "Loading").startsWith("Loading"));
        await kit.see("#start-h");
      },
    },
    {
      say: "Lära starts with the right hand and ordinary letters. Change them any time under Your hand, in Settings for your hand.",
      hold: 400,
      do: async (page, kit) => {
        // Which hand and all caps are said once, under Your hand › Settings for your hand (not on the start).
        await kit.see("#start-train");
        kit.check((await page.getAttribute('[data-handed="right"]', "aria-pressed")) === "true", "right hand is not the default");
      },
    },
    {
      say: "Tap Start training. The page fills the screen, with lines at a natural writing size. It asks for one word.",
      do: async (page, kit) => {
        await kit.tap("#start-train");
        await page.locator("#walk:not([hidden])").waitFor();
        await kit.see("#walk-text");
      },
    },
    {
      say: "Fingers move this page as they move a note. One finger pans, a pinch zooms, and two fingers turn it.",
      hold: 400,
      do: async (_page, kit) => {
        const v0 = await viewOf(kit);
        await kit.fingers([[520, 520]], { move: [-80, -40], label: "One finger drags", on: ".walk-stage" });
        await kit.until("the page moved", async () => (await viewOf(kit))[0] !== v0[0]);
        await kit.fingers([[420, 460], [620, 460]], { moves: [[-70, 0], [70, 0]], label: "Pinch", on: ".walk-stage" });
        await kit.until("the page zoomed", async () => ((await viewOf(kit))[2] ?? 1) > 1.05);
        await kit.fingers([[300, 420], [500, 420]], { moves: [[0, 0], [-10, 120]], label: "Two fingers turn the page", on: ".walk-stage" });
        await kit.until("the page turned", async () => (await turned(kit)) > 20);
      },
    },
    {
      say: "Write the word with your Pencil, as you always do. On a turned page your letters are kept upright.",
      hold: 500,
      do: async (_page, kit) => {
        await writeWord(kit);
      },
    },
    {
      say: "Tap Next. Lära takes in each letter, and asks for the next word. Upright puts the page straight again.",
      do: async (_page, kit) => {
        const word = await next(kit);
        // Kept on the Mac. A letter the walk was unsure of is asked again alone later, so not every one need be taken yet.
        await kit.until("the letters taken in", async () => {
          const e = (await stored(kit)).progress?.entries ?? {};
          return [...word].some((k) => e[k]?.status === "accepted");
        });
        await kit.tap(".walk-upright");
        await kit.until("upright", async () => (await turned(kit)) === 0);
      },
    },
    {
      say: "Made a slip? Tap Eraser, and rub it out. Undo brings it back.",
      hold: 400,
      do: async (page, kit) => {
        const strokes = await promptStrokes(page);
        await kit.write(strokes, { on: ".walk-stage" });
        await page.locator(".walk-again:visible").waitFor();
        // What the ink draws: a rub cuts or takes strokes, so the drawing changes even when the count does not.
        const ink = (): Promise<string> => page.locator(".walk-ink").innerHTML();
        const before = await ink();
        const xs = strokes.flat().map((p) => p.x);
        const ys = strokes.flat().map((p) => p.y);
        const x = (Math.min(...xs) + Math.max(...xs)) / 2;
        await kit.tap(".walk-eraser");
        await kit.write([line([x, Math.min(...ys) - 12], [x + 4, Math.max(...ys) + 12], 12)], { on: ".walk-stage" });
        await kit.until("rubbed out", async () => (await ink()) !== before);
        await kit.tap(".walk-undo");
        await kit.until("back again", async () => (await ink()) === before);
        await kit.tap(".walk-pen");
      },
    },
    {
      say: "The Pen, tapped once more, opens its tips here too. Writing size makes the lines bigger or smaller.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap(".walk-pen");
        await page.locator("#walk-pen-panel").waitFor({ state: "visible" });
        await kit.see(page.locator("#walk-pen-panel .tip").first());
        await kit.see("#walk-zoom");
        await kit.tap(".walk-pen");
        await page.locator("#walk-pen-panel").waitFor({ state: "hidden" });
      },
    },
    {
      say: "When every word is written, the walk says so. Keep writing asks for more lines. Write my own text takes words you type or say, and asks for them one at a time.",
      hold: 600,
      do: async (page, kit) => {
        // The rest of the walk, written off camera: every prompt marked done on the Mac, then the walk opened again.
        // First the page's own save of the walk (its zoom, from the step before) is answered, so it cannot land after.
        await kit.until("the walk saved on the Mac", async () => page.evaluate(() => (JSON.parse(localStorage.getItem("lara-hand") ?? "{}") as { unsaved?: boolean }).unsaved === false));
        const kept = (await (await page.request.get(kit.base + "/api/hand")).json()) as { hand: unknown; progress: { walk?: { setup: WalkSetup; done: string[]; again: unknown[] } } | null };
        const walk = kept.progress?.walk;
        kit.check(walk !== undefined && kept.hand !== null, "no walk kept on the Mac");
        const done = { ...kept.progress, walk: { ...walk!, done: walkPlan(walk!.setup).map((p) => p.id), again: [] } };
        const put = await page.request.put(kit.base + "/api/hand", { data: { hand: kept.hand, progress: done } });
        kit.check(put.ok(), "the walk was not kept: " + put.status());
        await kit.go("/hand.html#walk");
        await page.locator("#walk:not([hidden])").waitFor();
        await kit.see(".walk-keep");
        await kit.tap(".walk-own-open");
        await kit.type("#walk-own-say", "Limits come first.");
        await kit.tap(page.locator("#walk-own button[type=submit]"));
        await kit.see("#walk-say", "Your own text");
        await kit.see("#walk-text", /Limits\s+come\s+first/);
      },
    },
    {
      say: "Stop whenever you like. The cross under Next stops here, and shows your hand, built from what you wrote.",
      hold: 600,
      do: async (page, kit) => {
        await kit.tap(".walk-close");
        await page.locator("#walk").waitFor({ state: "hidden" });
        await kit.see(".glyph-chip");
      },
    },
    {
      say: "Tap a letter to open it. Thin grey lines are your writings. The dark line is the shape Lära fitted.",
      hold: 500,
      do: async (page, kit) => {
        const chip = page.locator(".glyph-chip").first();
        letter = (await chip.textContent()) ?? "";
        await kit.tap(chip);
        await kit.until("the letter open", async () => ((await page.textContent("#place-h")) ?? "") === "Your " + letter);
        await kit.see(".glyph-fig");
      },
    },
    {
      say: "Lean, Roundness and Size change it. Undo takes each change back.",
      hold: 400,
      do: async (_page, kit) => {
        await kit.slide("#glyph-slant", 0.8);
        await kit.until("the lean kept", async () => (await patchesOf(kit, letter)).length > 0);
        const undo = undoIn(kit, ".hand-letter");
        while (await undo.isVisible()) await kit.tap(undo);
        await kit.until("the lean undone", async () => (await patchesOf(kit, letter)).length === 0);
      },
    },
    {
      say: "To fix one part, tap Rub out and redraw. Rub out what is wrong, draw it again, and tap Use this.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap(page.getByRole("button", { name: "Rub out and redraw" }));
        await page.locator(".glyph-redraw:not([hidden])").waitFor();
        // The left of the bowl: rubbed out, then drawn again a little rounder.
        await across(kit, ".glyph-fig", [0.356, 0.42], [0.343, 0.56]);
        await kit.until("rubbed out", async () => (await page.locator(".glyph-rub circle").count()) > 2);
        await kit.tap(page.getByRole("button", { name: "Draw", exact: true }));
        await across(kit, ".glyph-fig", [0.362, 0.4], [0.336, 0.5], [0.356, 0.61]);
        await kit.until("drawn again", async () => (await page.locator(".glyph-drawn path").count()) === 1);
        await kit.tap(page.getByRole("button", { name: "Use this" }));
        await kit.until("the fix kept", async () => (await patchesOf(kit, letter)).some((p) => typeof p === "object" && p !== null && "rubbed" in p));
      },
    },
    {
      say: "Try it shows a line, a paragraph and maths in your hand. The spacing beside them changes them, with Undo.",
      hold: 600,
      do: async (page, kit) => {
        await row(kit, "#try", "Try it");
        await page.locator(".try-fig svg").nth(2).waitFor();
        const figs = (): Promise<string> => page.locator(".try-figs").innerHTML();
        const before = await figs();
        // A little wider: the hand takes at most 0.2 em of change at a time.
        await kit.slide("#try-wordGap", 0.42);
        await kit.until("the word gap changed", async () => (await figs()) !== before);
        await kit.see(page.locator(".try-figs"));
        await kit.tap(undoIn(kit, "#try"));
      },
    },
  ],
});
