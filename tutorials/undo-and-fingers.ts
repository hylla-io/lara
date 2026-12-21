import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import { madePage, seedStroke, strokesShown } from "./seed.ts";

/** The page this tutorial writes on (made in setup). */
let PAGE = "";

/** The line on the page before the tutorial starts (written earlier, not undone here). */
const FIRST = handwritten("y = 2x", { x: 140, y: 150 }, 44).strokes;
/** How many strokes the hold took back: three fingers held bring them all again. */
let heldBack = 0;

const viewOf = (kit: { page: { getAttribute(s: string, a: string): Promise<string | null> } }) => kit.page.getAttribute("#ink", "data-view");
const turnOf = async (kit: { page: { getAttribute(s: string, a: string): Promise<string | null> } }) => Number((await kit.page.getAttribute("#sheet", "data-turn")) ?? "0");

export default tutorial({
  id: "undo-and-fingers",
  title: "Fingers and Pencil",
  summary: "The Pencil writes, fingers move the page; two fingers undo, three redo; pinch to zoom, twist to turn.",
  tryIt: { href: "/", label: "Open the Library" },
  device: "ipad",
  poster: 2,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Algebra");
    for (const [i, s] of FIRST.entries()) await seedStroke(kit, PAGE, "first-" + i, s.map((p) => [p.x, p.y] as const));
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
    await kit.until("the first line on the page", async () => (await strokesShown(kit)) === FIRST.length);
  },
  steps: [
    {
      beats: [
        { say: "Fingers never draw." },
        {
          say: "One finger moves the page.",
          do: async (_page, kit) => {
            const view = await viewOf(kit);
            const before = await strokesShown(kit);
            await kit.fingers([[700, 560]], { move: [-60, -40], label: "One finger drags" });
            await kit.until("the page moved", async () => (await viewOf(kit)) !== view);
            kit.check((await strokesShown(kit)) === before, "a finger wrote on the page");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "The Pencil writes.",
          do: async (_page, kit) => {
            const before = await strokesShown(kit);
            const l = handwritten("x = 1", { x: 140, y: 240 }, 44);
            await kit.write(l.strokes);
            await kit.until("the line on the page", async () => (await strokesShown(kit)) === before + l.strokes.length);
          },
        },
        {
          say: "While it writes, a hand resting on the glass is left alone.",
          hold: 300,
          do: async (_page, kit) => {
            const before = await strokesShown(kit);
            const view = await viewOf(kit);
            const l = handwritten("y = x + 1", { x: 140, y: 330 }, 44);
            await kit.palm([330, 470], () => kit.write(l.strokes), { label: "A hand resting" });
            // Every stroke, not just most: a count read while the last one lands would make the next step's sums wrong.
            await kit.until("every stroke on the page", async () => (await strokesShown(kit)) === before + l.strokes.length);
            kit.check((await viewOf(kit)) === view, "the resting hand moved the page");
          },
        },
      ],
    },
    {
      beats: [
        { say: "Made a mistake?" },
        {
          say: "Tap with two fingers, and the last stroke is undone.",
          do: async (page, kit) => {
            const before = await strokesShown(kit);
            await kit.fingers([[620, 560], [700, 570]], { label: "Two-finger tap" });
            await kit.until("one stroke undone", async () => (await strokesShown(kit)) === before - 1);
            // The word goes by itself; it stays in the page, hidden, with what it said.
            await page.locator("#tap-toast").waitFor({ state: "hidden" });
          },
        },
        {
          say: "Each tap takes one more, and a small word at the top says so.",
          hold: 200,
          do: async (page, kit) => {
            const before = await strokesShown(kit);
            // Two more taps: the small word stays up while the sentence names it.
            await kit.fingers([[620, 560], [700, 570]]);
            await kit.until("one more stroke undone", async () => (await strokesShown(kit)) === before - 1);
            await kit.fingers([[620, 560], [700, 570]]);
            await kit.until("one more stroke undone again", async () => (await strokesShown(kit)) === before - 2);
            kit.check(((await page.textContent("#tap-toast")) ?? "") === "Undone", "no small Undone word: " + (await page.textContent("#tap-toast")));
            if (kit.paced) await kit.see("#tap-toast", "Undone");
            await page.locator("#tap-toast").waitFor({ state: "hidden" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Hold two fingers down, and it keeps undoing, faster and faster, until you lift.",
          hold: 300,
          do: async (page, kit) => {
            const n = await strokesShown(kit);
            // What was written here is taken back; the line from before stays.
            heldBack = n - FIRST.length;
            await kit.hold([[620, 560], [700, 570]], "every new stroke undone by the hold", async () => (await strokesShown(kit)) <= FIRST.length, { label: "Two fingers held" });
            kit.check(((await page.textContent("#tap-toast")) ?? "") === (heldBack > 1 ? "Undid " + heldBack + " steps" : "Undone"), "the word is not Undid " + heldBack + " steps: " + (await page.textContent("#tap-toast")));
            kit.check((await strokesShown(kit)) === FIRST.length, "the hold took back the line from before");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Three fingers bring it back: a tap for one stroke, a hold for many.",
          hold: 300,
          do: async (page, kit) => {
            await kit.fingers([[600, 560], [680, 575], [760, 565]], { label: "Three-finger tap" });
            await kit.until("one stroke back", async () => (await strokesShown(kit)) === FIRST.length + 1);
            await kit.hold([[600, 560], [680, 575], [760, 565]], "every stroke back", async () => (await strokesShown(kit)) >= FIRST.length + heldBack, { label: "Three fingers held" });
            kit.check(/^Redid \d+ steps$|^Redone$/.test((await page.textContent("#tap-toast")) ?? ""), "no Redid count: " + (await page.textContent("#tap-toast")));
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Pinch with two fingers to zoom in or out.",
          do: async (_page, kit) => {
            const view = await viewOf(kit);
            await kit.fingers([[160, 300], [460, 300]], { moves: [[70, 0], [-70, 0]], label: "Pinch" });
            await kit.until("the page zoomed", async () => (await viewOf(kit)) !== view);
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Twist two fingers to turn the page, as you turn paper.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.fingers([[200, 440], [420, 440]], { moves: [[0, 0], [-30, 110]], label: "Twist" });
            await kit.until("the page turned", async () => (await turnOf(kit)) !== 0);
          },
        },
        {
          say: "Tap Upright to stand it straight again.",
          do: async (page, kit) => {
            await kit.tap("#upright");
            await kit.until("the page upright", async () => (await turnOf(kit)) === 0);
            await page.locator("#upright").waitFor({ state: "hidden" });
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "With a keyboard, Command Z undoes, and Shift Command Z redoes.",
          do: async (page, kit) => {
            const before = await strokesShown(kit);
            // The keys go to the page as a whole: nothing is focused, so no focus frame is drawn round the page.
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await kit.key("Meta+z", "⌘ Z");
            await kit.until("undone by the keyboard", async () => (await strokesShown(kit)) === before - 1);
            await kit.key("Meta+Shift+z", "⇧ ⌘ Z");
            await kit.until("redone by the keyboard", async () => (await strokesShown(kit)) === before);
          },
        },
        {
          say: "The square brackets turn the page, and backslash stands it up.",
          do: async (page, kit) => {
            await kit.key("]", "]");
            await kit.until("turned by the key", async () => (await turnOf(kit)) !== 0);
            await kit.key("\\", "\\");
            await kit.until("upright by the key", async () => (await turnOf(kit)) === 0);
            kit.check(await page.evaluate(() => document.activeElement === document.body || document.activeElement === null), "something on the page took the focus");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "To draw with a finger, tap the Pen, then All pen settings.",
          do: async (page, kit) => {
            // Fingers and the pen are in one row, Pen and fingers: the Pen's panel opens it; with no tools on the page, the menu's More does.
            const pen = '#toolpill [data-tool="pen"]';
            if (await page.locator(pen).isVisible()) {
              if ((await page.getAttribute(pen, "aria-pressed")) !== "true") await kit.tap(pen);
              await kit.tap(pen);
              await kit.tap('#pen-pop [data-act="pen-all"]');
            } else {
              await kit.menu();
              if (!(await page.locator("#nb-more").evaluate((d) => (d as HTMLDetailsElement).open))) await kit.tap("#nb-more > summary");
              await kit.tap("#pen-more > summary");
            }
            await page.locator("#pen-more[open]").waitFor();
          },
        },
        {
          say: "Draw with a finger stays off until you turn it on.",
          hold: 400,
          do: async (page, kit) => {
            await page.locator("#finger-draws").evaluate((e) => e.scrollIntoView({ block: "center" }));
            await kit.see("#finger-draws");
            kit.check((await page.getAttribute("#finger-draws", "aria-checked")) === "false", "Draw with a finger is on");
          },
        },
      ],
    },
  ],
});
