import { tutorial } from "./format.ts";
import { handwritten } from "./handwriting.ts";
import { strokesShown } from "./seed.ts";

const PAGE = "undo-and-fingers";

export default tutorial({
  id: "undo-and-fingers",
  title: "Undo, redo, fingers and Pencil",
  summary: "Two fingers undo, three redo; only the Pencil writes, and two fingers move the page.",
  device: "ipad",
  poster: 2,
  async setup(page, kit) {
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      say: "Write a few lines with your Pencil.",
      do: async (_page, kit) => {
        const lines = [handwritten("y = 2x", { x: 140, y: 150 }, 44), handwritten("y = x + 1", { x: 140, y: 240 }, 44), handwritten("x = 1", { x: 140, y: 330 }, 44)];
        for (const l of lines) await kit.write(l.strokes);
        // Every stroke, not just most: a count read while the last one lands would make the next step's sums wrong.
        const all = lines.reduce((n, l) => n + l.strokes.length, 0);
        await kit.until("every stroke on the page", async () => (await strokesShown(kit)) === all);
      },
    },
    {
      say: "Made a mistake? Tap the screen with two fingers. The last stroke is undone.",
      hold: 400,
      do: async (_page, kit) => {
        const before = await strokesShown(kit);
        await kit.fingers([[620, 560], [700, 570]], { label: "Two-finger tap" });
        await kit.until("one stroke undone", async () => (await strokesShown(kit)) === before - 1);
      },
    },
    {
      say: "Tap again to undo more. Tap with three fingers to bring it back.",
      hold: 400,
      do: async (_page, kit) => {
        const before = await strokesShown(kit);
        await kit.fingers([[620, 560], [700, 570]], { label: "Two-finger tap" });
        await kit.until("undone again", async () => (await strokesShown(kit)) === before - 1);
        await kit.fingers([[600, 560], [680, 575], [760, 565]], { label: "Three-finger tap" });
        await kit.until("redone", async () => (await strokesShown(kit)) === before);
      },
    },
    {
      say: "Undo and Redo are in the menu too.",
      do: async (page, kit) => {
        const before = await strokesShown(kit);
        await kit.menu();
        await kit.tap("#undo");
        await kit.until("undone from the menu", async () => (await strokesShown(kit)) === before - 1);
        await kit.tap("#redo");
        await kit.until("redone from the menu", async () => (await strokesShown(kit)) === before);
        await kit.key("Escape");
        await page.locator("#shell-menu").waitFor({ state: "hidden" });
      },
    },
    {
      say: "With a keyboard, Command Z undoes, and Shift Command Z redoes.",
      do: async (page, kit) => {
        const before = await strokesShown(kit);
        await page.focus("#ink");
        await kit.key("Meta+z", "⌘ Z");
        await kit.until("undone by the keyboard", async () => (await strokesShown(kit)) === before - 1);
        await kit.key("Meta+Shift+z", "⇧ ⌘ Z");
        await kit.until("redone by the keyboard", async () => (await strokesShown(kit)) === before);
        // The keyboard is put away: the page's focus ring would frame the next steps, which are about fingers.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      },
    },
    {
      say: "The Pencil writes. Fingers never write: two fingers drag the page.",
      do: async (page, kit) => {
        const view = await page.getAttribute("#ink", "data-view");
        const before = await strokesShown(kit);
        await kit.fingers([[600, 600], [690, 610]], { move: [-160, -120], label: "Two fingers drag" });
        await kit.until("the page moved", async () => (await page.getAttribute("#ink", "data-view")) !== view);
        kit.check((await strokesShown(kit)) === before, "a finger wrote on the page");
      },
    },
    {
      say: "A hand resting on the glass while you write is left alone. Only the Pencil makes ink.",
      hold: 400,
      do: async (page, kit) => {
        const before = await strokesShown(kit);
        await kit.label("A palm on the glass");
        await page.evaluate(() => {
          const t = document.querySelector("#ink")!;
          const o = t.getBoundingClientRect();
          const ev = (type: string, id: number, kind: string, x: number, y: number, b: number) =>
            t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: kind, isPrimary: true, button: 0, buttons: b, pressure: b ? 0.5 : 0, width: 12, height: 12, clientX: o.left + x, clientY: o.top + y }));
          ev("pointerdown", 7001, "pen", 420, 520, 1);
          ev("pointerdown", 7002, "touch", 520, 600, 1);
          ev("pointerdown", 7003, "touch", 560, 640, 1);
          ev("pointerup", 7002, "touch", 520, 600, 0);
          ev("pointerup", 7003, "touch", 560, 640, 0);
          ev("pointerup", 7001, "pen", 420, 520, 0);
        });
        await kit.until("nothing undone by the palm", async () => (await strokesShown(kit)) >= before);
      },
    },
  ],
});
