import { tutorial } from "./format.ts";
import { across, acrossAt, alongFit, next, patchesOf, row, stored, undoIn, writeWord } from "./hand-kit.ts";
import { createKit } from "./kit.ts";
import { madePage } from "./seed.ts";

/** The letter shown: one written at least twice before the tutorial starts. */
let letter = "";
let letterHref = "";
/** The part of the letter's curve rubbed out and drawn again, in fractions of the figure. */
let part: [number, number][] = [];

/** Words written in the walk before the recording starts, so most letters have been written more than once. */
const WORDS_BEFORE = 6;

export default tutorial({
  id: "your-hand",
  title: "Your hand, letter by letter",
  summary: "See each letter Lära fitted from your writing, change its shape, fix one part, and try your hand.",
  tryIt: { href: "/hand.html#hand", label: "Open Your hand" },
  device: "ipad",
  poster: 2,
  async setup(page, kit) {
    const id = await madePage(kit, "Handwriting");
    await kit.go("/?page=" + id);
    await page.evaluate(() => localStorage.setItem("lara-hand-pen-seen", "1"));
    // Some training, written off camera and at once: the walk's first words, then the cross.
    const quick = createKit(page, { base: kit.base, device: kit.device, paced: false });
    await quick.go("/hand.html");
    await quick.until("the hand loaded", async () => !((await page.textContent("#start-gist")) ?? "Loading").startsWith("Loading"));
    await quick.tap("#start-train");
    await page.locator("#walk:not([hidden])").waitFor();
    for (let i = 0; i < WORDS_BEFORE; i++) {
      await writeWord(quick);
      await next(quick);
    }
    await quick.until("the walk saved on the Mac", async () => page.evaluate(() => (JSON.parse(localStorage.getItem("lara-hand") ?? "{}") as { unsaved?: boolean }).unsaved === false));
    await quick.tap(".walk-close");
    await page.locator("#walk").waitFor({ state: "hidden" });
    await page.locator(".glyph-chip").first().waitFor();
    // The letter with the most writings, so its page shows several thin grey lines.
    const entries = (await stored(kit)).progress?.entries ?? {};
    const chips = await page.locator(".glyph-chip").evaluateAll((list) => list.map((a) => ({ text: a.textContent ?? "", href: a.getAttribute("href") ?? "" })));
    const count = (c: { text: string }) => entries[c.text]?.samples?.length ?? 0;
    const best = [...chips].sort((a, b) => count(b) - count(a))[0];
    kit.check(best !== undefined && count(best) >= 2, "no letter was written twice: " + JSON.stringify(chips.map((c) => c.text + count(c))));
    letter = best!.text;
    letterHref = best!.href;
  },
  steps: [
    {
      beats: [
        {
          say: "Your hand shows each letter Lära fitted from your writing.",
          hold: 300,
          do: async (page, kit) => {
            await kit.see(page.locator(".glyph-chip").first().locator(".."));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap a letter to open it.",
          do: async (page, kit) => {
            await kit.tap(page.locator('.glyph-chip[href="' + letterHref + '"]'));
            await kit.until("the letter open", async () => ((await page.textContent("#place-h")) ?? "") === "Your " + letter);
          },
        },
        {
          say: "Thin grey lines are your writings.",
          do: async (page, kit) => {
            kit.check(/writings/.test((await page.getAttribute(".glyph-fig", "aria-label")) ?? ""), "fewer than two writings: " + (await page.getAttribute(".glyph-fig", "aria-label")));
            await kit.see(".glyph-fig");
          },
        },
        {
          say: "The dark line is the shape Lära fitted.",
          hold: 500,
          do: async (_page, kit) => {
            await kit.see(".glyph-fig");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Lean, Roundness and Size change it.",
          do: async (_page, kit) => {
            await kit.slide("#glyph-slant", 0.8);
            await kit.until("the lean kept", async () => (await patchesOf(kit, letter)).length > 0);
          },
        },
        {
          say: "Undo takes each change back.",
          hold: 400,
          do: async (_page, kit) => {
            const undo = undoIn(kit, ".hand-letter");
            while (await undo.isVisible()) await kit.tap(undo);
            await kit.until("the lean undone", async () => (await patchesOf(kit, letter)).length === 0);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "To fix one part, tap Rub out and redraw.",
          do: async (page, kit) => {
            await kit.tap(page.getByRole("button", { name: "Rub out and redraw" }));
            await page.locator(".glyph-redraw:not([hidden])").waitFor();
            // The whole of the redraw in sight, Use this too: the page moves up just enough.
            await page.locator(".glyph-redraw .btns").evaluate((e) => e.scrollIntoView({ block: "nearest", behavior: "instant" as ScrollBehavior }));
          },
        },
        {
          say: "Rub out the part that is wrong.",
          do: async (page, kit) => {
            // One part of the letter's curve is rubbed out, then drawn again along the same curve, so the letter stays whole.
            part = await alongFit(kit, 0.3, 0.55);
            kit.check(part.length > 2, "no fitted line to rub out");
            await across(kit, ".glyph-fig", ...part);
            await kit.until("rubbed out", async () => (await page.locator(".glyph-rub circle").count()) > 2);
          },
        },
        {
          say: "Draw it again, and tap Use this.",
          do: async (page, kit) => {
            await kit.tap(page.getByRole("button", { name: "Draw", exact: true }));
            // Played faster: the same curve as the rub, drawn while nothing is said.
            await acrossAt(kit, 2, ".glyph-fig", ...part);
            await kit.until("drawn again", async () => (await page.locator(".glyph-drawn path").count()) === 1);
            await kit.tap(page.getByRole("button", { name: "Use this" }));
            await kit.until("the fix kept", async () => (await patchesOf(kit, letter)).some((p) => typeof p === "object" && p !== null && "rubbed" in p));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Try it shows a line, a paragraph and maths in your hand.",
          do: async (page, kit) => {
            await row(kit, "#try", "Try it");
            await page.locator(".try-fig svg").nth(2).waitFor();
            await kit.see(page.locator(".try-figs"));
          },
        },
        {
          say: "The spacing beside them changes them, with Undo.",
          hold: 600,
          do: async (page, kit) => {
            const figs = (): Promise<string> => page.locator(".try-figs").innerHTML();
            const before = await figs();
            // A little wider: the hand takes at most 0.2 em of change at a time.
            await kit.slide("#try-wordGap", 0.42);
            await kit.until("the word gap changed", async () => (await figs()) !== before);
            await kit.tap(undoIn(kit, "#try"));
          },
        },
      ],
    },
  ],
});
