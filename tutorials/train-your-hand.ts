import { tutorial } from "./format.ts";
import { line } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import type { Locator } from "./pw.ts";
import { palmOnNext, promptStrokes, promptText } from "./walk-writing.ts";

type Stored = { progress?: { entries?: Record<string, { status?: string }>; walk?: { patches?: Record<string, unknown[]> } } | null };
const stored = async (kit: Kit): Promise<Stored> => (await (await kit.page.request.get(kit.base + "/api/hand")).json()) as Stored;
const patchesOf = async (kit: Kit, letter: string): Promise<unknown[]> => (await stored(kit)).progress?.walk?.patches?.[letter] ?? [];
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
      say: "First, two choices. Say which hand you write with: the buttons keep out of its way. If you write in capitals, turn on I write in all caps.",
      hold: 400,
      do: async (page, kit) => {
        await kit.see(page.locator("#start .hand-choice .seg"));
        kit.check((await page.getAttribute('#start [data-handed="right"]', "aria-pressed")) === "true", "right hand is not the default");
        await kit.see(page.locator("#start .hand-switch"));
      },
    },
    {
      say: "Tap Start training. The page fills the screen, with lines to write on, and asks for one word.",
      do: async (page, kit) => {
        await kit.tap("#start-train");
        await page.locator("#walk:not([hidden])").waitFor();
        await kit.see("#walk-text");
      },
    },
    {
      say: "Write the word with your Pencil, as you always do.",
      hold: 500,
      do: async (_page, kit) => {
        await writeWord(kit);
      },
    },
    {
      say: "Tap Next. Lära takes in each letter, and asks for the next word.",
      do: async (_page, kit) => {
        const word = await next(kit);
        // Kept on the Mac. A letter the walk was unsure of is asked again alone later, so not every one need be taken yet.
        await kit.until("the letters taken in", async () => {
          const e = (await stored(kit)).progress?.entries ?? {};
          return [...word].some((k) => e[k]?.status === "accepted");
        });
      },
    },
    {
      say: "A palm that lands on Next while you write never presses it. Again clears what you wrote.",
      hold: 400,
      do: async (page, kit) => {
        const before = await promptText(page);
        await kit.label("A palm on Next, while the Pencil writes");
        await page.evaluate(palmOnNext, { penId: 4101, palmId: 4102 });
        await page.locator(".walk-again:visible").waitFor();
        kit.check((await promptText(page)) === before, "a palm pressed Next");
        await kit.tap(".walk-again");
        await kit.until("the writing cleared", async () => (await page.locator(".walk-ink path").count()) === 0);
      },
    },
    {
      say: "Turn the page with two fingers, as you turn paper. Write on it turned: your letters are kept upright.",
      hold: 500,
      do: async (_page, kit) => {
        await kit.fingers([[300, 420], [500, 420]], { moves: [[0, 0], [-10, 120]], label: "Two fingers turn the page", on: ".walk-stage" });
        await kit.until("the page turned", async () => (await turned(kit)) > 20);
        await writeWord(kit);
      },
    },
    {
      say: "Tap Next to keep the word. Upright puts the page straight again.",
      do: async (_page, kit) => {
        await next(kit);
        await kit.tap(".walk-upright");
        await kit.until("upright", async () => (await turned(kit)) === 0);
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
    {
      say: "Pen and tip sets how the pen writes: its tip, width and pressure. Try it on the pad.",
      hold: 600,
      do: async (page, kit) => {
        await row(kit, "#pen", "Pen and tip");
        await kit.tap(page.getByRole("button", { name: "Pencil", exact: true }));
        await kit.tap(page.getByRole("button", { name: "Firm press" }));
        await page.locator(".pen-pad").scrollIntoViewIfNeeded();
        await across(kit, ".pen-pad", [0.2, 0.6], [0.7, 0.45]);
        await kit.until("the pad draws", async () => (await page.locator(".pen-pad path").count()) === 1);
      },
    },
  ],
});
