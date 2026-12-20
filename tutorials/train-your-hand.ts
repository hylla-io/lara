import { tutorial } from "./format.ts";
import { next, stored, turned, viewOf, writeWord } from "./hand-kit.ts";
import { line } from "./handwriting.ts";
import { madePage } from "./seed.ts";
import { promptStrokes } from "./walk-writing.ts";
import { walkPlan, type WalkSetup } from "../apps/lara-sida/src/hand-walk.ts";

/** The word Next took in, its strokes, and the ink before the rub. */
let word = "";
let strokes: Awaited<ReturnType<typeof promptStrokes>> = [];
let before = "";

export default tutorial({
  id: "train-your-hand",
  title: "Train your hand",
  summary: "Teach Lära your handwriting, word by word, so typed math can be shown in your own hand.",
  tryIt: { href: "/hand.html", label: "Open My hand" },
  device: "ipad",
  poster: 4,
  async setup(page, kit) {
    const id = await madePage(kit, "Handwriting");
    await kit.go("/?page=" + id);
    await page.locator("#ink").waitFor();
    // A person who has used the Pencil here before: the walk knows it, and fingers never draw. (On a first visit the
    // walk learns it from the first stroke, and re-attaches the pen while that stroke is still being written.)
    await page.evaluate(() => localStorage.setItem("lara-hand-pen-seen", "1"));
  },
  steps: [
    {
      beats: [
        { say: "Lära can learn your handwriting, and write in it." },
        {
          say: "Open the menu, and tap My hand.",
          do: async (page, kit) => {
            await kit.menu();
            await kit.tap('#shell-menu a[href="/hand.html"]');
            await page.waitForURL(/\/hand\.html/);
            await kit.until("the hand loaded", async () => !((await page.textContent("#start-gist")) ?? "Loading").startsWith("Loading"));
            await kit.see("#start-h");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Lära starts with the right hand and ordinary letters.",
          do: async (page, kit) => {
            kit.check((await page.getAttribute('[data-handed="right"]', "aria-pressed")) === "true", "right hand is not the default");
          },
        },
        {
          say: "Change them any time under Letters.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see('#start a.row[href="#hand"]');
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Start training.",
          do: async (page, kit) => {
            await kit.tap("#start-train");
            await page.locator("#walk:not([hidden])").waitFor();
          },
        },
        {
          say: "The page fills the screen, with lines at a natural writing size.",
          do: async (_page, kit) => {
            await kit.see(".walk-stage");
          },
        },
        {
          say: "It asks for one word.",
          do: async (_page, kit) => {
            await kit.see("#walk-text");
          },
        },
      ],
    },
    {
      beats: [
        { say: "Fingers move this page as they move a note." },
        {
          say: "One finger pans, and a pinch zooms.",
          do: async (_page, kit) => {
            const v0 = await viewOf(kit);
            await kit.fingers([[520, 520]], { move: [-80, -40], label: "One finger drags", on: ".walk-stage" });
            await kit.until("the page moved", async () => (await viewOf(kit))[0] !== v0[0]);
            await kit.fingers([[420, 460], [620, 460]], { moves: [[-70, 0], [70, 0]], label: "Pinch", on: ".walk-stage" });
            await kit.until("the page zoomed", async () => ((await viewOf(kit))[2] ?? 1) > 1.05);
          },
        },
        {
          say: "Two fingers turn it.",
          do: async (_page, kit) => {
            await kit.fingers([[300, 420], [500, 420]], { moves: [[0, 0], [-10, 120]], label: "Two fingers turn the page", on: ".walk-stage" });
            await kit.until("the page turned", async () => (await turned(kit)) > 20);
          },
        },
        {
          say: "Upright puts it straight again.",
          do: async (_page, kit) => {
            await kit.tap(".walk-upright");
            await kit.until("upright", async () => (await turned(kit)) === 0);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Write the word with your Pencil, as you always do.",
          hold: 300,
          do: async (_page, kit) => {
            await writeWord(kit);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap Next.",
          do: async (_page, kit) => {
            word = await next(kit);
          },
        },
        {
          say: "Lära takes in each letter, and asks for the next word.",
          do: async (_page, kit) => {
            // Kept on the Mac. A letter the walk was unsure of is asked again alone later, so not every one need be taken yet.
            await kit.until("the letters taken in", async () => {
              const e = (await stored(kit)).progress?.entries ?? {};
              return [...word].some((k) => e[k]?.status === "accepted");
            });
            await kit.see("#walk-text");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Write the next word.",
          do: async (page, kit) => {
            strokes = await promptStrokes(page);
            await kit.write(strokes, { on: ".walk-stage" });
            await page.locator(".walk-again:visible").waitFor();
          },
        },
        { say: "Made a slip?" },
        {
          say: "Tap Eraser, and rub it out.",
          do: async (page, kit) => {
            // What the ink draws: a rub cuts or takes strokes, so the drawing changes even when the count does not.
            before = await page.locator(".walk-ink").innerHTML();
            const xs = strokes.flat().map((p) => p.x);
            const ys = strokes.flat().map((p) => p.y);
            const x = (Math.min(...xs) + Math.max(...xs)) / 2;
            await kit.tap(".walk-eraser");
            await kit.write([line([x, Math.min(...ys) - 12], [x + 4, Math.max(...ys) + 12], 12)], { on: ".walk-stage" });
            await kit.until("rubbed out", async () => (await page.locator(".walk-ink").innerHTML()) !== before);
          },
        },
        {
          say: "Undo brings it back.",
          hold: 300,
          do: async (page, kit) => {
            await kit.tap(".walk-undo");
            await kit.until("back again", async () => (await page.locator(".walk-ink").innerHTML()) === before);
            await kit.tap(".walk-pen");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "The Pen, tapped once more, opens its tips here too.",
          do: async (page, kit) => {
            await kit.tap(".walk-pen");
            await page.locator("#walk-pen-panel").waitFor({ state: "visible" });
            await kit.see(page.locator("#walk-pen-panel .tip").first());
          },
        },
        {
          say: "Writing size makes the lines bigger or smaller.",
          hold: 400,
          do: async (page, kit) => {
            const z0 = Number(await page.inputValue("#walk-zoom"));
            await kit.slide("#walk-zoom", 0.8);
            await kit.until("the lines bigger", async () => Number(await page.inputValue("#walk-zoom")) > z0);
            await kit.tap(".walk-pen");
            await page.locator("#walk-pen-panel").waitFor({ state: "hidden" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "When every word is written, the walk says so.",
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
            await kit.see(".walk-done");
          },
        },
        {
          say: "Keep writing asks for more lines.",
          do: async (_page, kit) => {
            await kit.see(".walk-keep");
          },
        },
        {
          say: "Write my own text takes words you type or say, and asks for them one at a time.",
          hold: 600,
          do: async (page, kit) => {
            await kit.tap(".walk-own-open");
            await kit.type("#walk-own-say", "Limits come first.");
            await kit.tap(page.locator("#walk-own button[type=submit]"));
            await kit.see("#walk-say", "Your own text");
            await kit.see("#walk-text", /Limits\s+come\s+first/);
            // Three words are one line, even with the writing made big: never one word to a line.
            kit.check((await page.locator(".walk-line").count()) === 1 && ((await page.textContent("#walk-text")) ?? "") === "Limits come first.", "the prompt is not one line: " + JSON.stringify(await page.textContent("#walk-text")));
          },
        },
      ],
    },
    {
      beats: [
        { say: "Stop whenever you like." },
        {
          say: "The cross at the top left stops here, and shows your hand, built from what you wrote.",
          hold: 600,
          do: async (page, kit) => {
            await kit.tap(".walk-close");
            await page.locator("#walk").waitFor({ state: "hidden" });
            await kit.see(".glyph-chip");
          },
        },
      ],
    },
  ],
});
