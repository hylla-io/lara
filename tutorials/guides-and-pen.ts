import { tutorial } from "./format.ts";
import { handwritten, line } from "./handwriting.ts";
import { madePage, strokesShown } from "./seed.ts";

/** The page this tutorial writes on (made in setup). */
let PAGE = "";

/** How far a row of strokes leans: the slope of their middles, left to right, as stored on the Mac. */
async function leanOf(kit: { page: { request: { get(u: string): Promise<{ json(): Promise<unknown> }> } }; base: string }, ids: ReadonlySet<string> | null): Promise<{ slope: number; ids: Set<string>; n: number }> {
  const all = ((await (await kit.page.request.get(kit.base + "/api/strokes?page=" + PAGE)).json()) as { strokes: { id: string; xy: number[] }[] }).strokes;
  const row = all.filter((s) => ids === null || ids.has(s.id));
  const mids = row.map((s) => {
    let x = 0;
    let y = 0;
    for (let i = 0; i < s.xy.length; i += 2) {
      x += s.xy[i]!;
      y += s.xy[i + 1]!;
    }
    return { x: x / (s.xy.length / 2), y: y / (s.xy.length / 2) };
  });
  const mx = mids.reduce((a, p) => a + p.x, 0) / Math.max(1, mids.length);
  const my = mids.reduce((a, p) => a + p.y, 0) / Math.max(1, mids.length);
  const sxy = mids.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0);
  const sxx = mids.reduce((a, p) => a + (p.x - mx) ** 2, 0);
  return { slope: sxx === 0 ? 0 : sxy / sxx, ids: new Set(row.map((s) => s.id)), n: row.length };
}

/** A formula written leaning down to the right by some degrees, about its left end. */
function leaning(latex: string, at: { x: number; y: number }, degrees: number) {
  const w = handwritten(latex, at, 44);
  const a = (degrees * Math.PI) / 180;
  return w.strokes.map((s) => s.map((p) => ({ ...p, x: at.x + (p.x - at.x) * Math.cos(a) - (p.y - at.y) * Math.sin(a), y: at.y + (p.x - at.x) * Math.sin(a) + (p.y - at.y) * Math.cos(a) })));
}

export default tutorial({
  id: "guides-and-pen",
  title: "Guides and your pen",
  summary: "Lines, a grid or dots for one part of the page, lines kept straight, and the pen's tip and width.",
  device: "ipad",
  poster: 4,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Guides");
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      say: "Want neat lines in one part of the page? Open the menu, tap Paper, then Guides for a part.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#paper > summary");
        await kit.tap("#guides-ask");
        await page.locator(".guides-capture").waitFor();
        await page.locator("#shell-menu").waitFor({ state: "hidden" });
      },
    },
    {
      say: "Drag a box with your Pencil. The lines show only inside it.",
      do: async (page, kit) => {
        await kit.write([line([170, 230], [900, 520], 30)], { on: ".guides-capture" });
        await page.locator(".guide-box").waitFor();
        await kit.see(".guide-box");
      },
    },
    {
      say: "Choose lines, a grid or dots. Wider and Closer change the spacing.",
      hold: 300,
      do: async (page, kit) => {
        const bar = page.locator(".guide-bar");
        await kit.tap(bar.getByRole("button", { name: "Grid", exact: true }));
        await kit.tap(bar.getByRole("button", { name: "Dots", exact: true }));
        await kit.tap(bar.getByRole("button", { name: "Lines", exact: true }));
        kit.check((await bar.getByRole("button", { name: "Lines", exact: true }).getAttribute("aria-pressed")) === "true", "Lines is not pressed");
        const p0 = await page.textContent(".guide-pitch");
        await kit.tap('[data-guide="wider"]');
        await kit.until("the spacing wider", async () => (await page.textContent(".guide-pitch")) !== p0);
      },
    },
    {
      say: "Turn on Keep my lines straight, and write. When you pause, a line that leans settles onto its guide.",
      hold: 600,
      do: async (page, kit) => {
        await kit.tap("#guides-straight");
        kit.check((await page.getAttribute("#guides-straight", "aria-checked")) === "true", "Keep my lines straight is off");
        const before = await strokesShown(kit);
        const strokes = leaning("a + b = c", { x: 250, y: 330 }, 5);
        await kit.write(strokes);
        await kit.until("the line on the page", async () => (await strokesShown(kit)) === before + strokes.length);
        let row: Awaited<ReturnType<typeof leanOf>> | null = null;
        await kit.until("the line stored", async () => (row = await leanOf(kit, null)).n === strokes.length);
        const leant = row!.slope;
        kit.check(leant > 0.05, "the line was not written leaning: " + leant.toFixed(3));
        await kit.until("the line settled on its guide", async () => Math.abs((await leanOf(kit, row!.ids)).slope) < leant / 3, 10_000);
      },
    },
    {
      say: "Tap Done. The guides go, and only your writing stays.",
      do: async (page, kit) => {
        const n = await strokesShown(kit);
        await kit.tap("#guides-done");
        await page.locator(".guide-box").waitFor({ state: "hidden" });
        kit.check((await strokesShown(kit)) === n, "Done took ink away");
      },
    },
    {
      say: "Tap the Pen on the tools, then tap it again, then All pen settings. Choose its tip, its width, how much pressure counts, and how steady the line is.",
      hold: 400,
      do: async (page, kit) => {
        // With the tools on the page, the Pen's panel leads there; with them off, the menu's More, then Pen.
        if (await page.locator("#toolpill").isVisible()) {
          const pen = '#toolpill [data-tool="pen"]';
          if ((await page.locator(pen).getAttribute("aria-pressed")) !== "true") await kit.tap(pen);
          await kit.tap(pen);
          await kit.tap('#pen-pop [data-act="pen-all"]');
        } else {
          await kit.menu();
          if (!(await page.locator("#nb-more").evaluate((d) => (d as HTMLDetailsElement).open))) await kit.tap("#nb-more > summary");
          await kit.tap("#pen-more > summary");
        }
        await page.locator("#nb-pen .pen-pad").waitFor();
        const fine = page.locator("#nb-pen").getByRole("button", { name: "Fineliner", exact: true });
        await kit.tap(fine);
        await kit.until("Fineliner chosen", async () => (await fine.getAttribute("aria-pressed")) === "true");
      },
    },
    {
      say: "A choice is saved for all your devices. Only on this device keeps it here.",
      hold: 400,
      do: async (page, kit) => {
        await kit.see("#nb-pen .writing-said p", "Saved for all your devices.");
        await kit.tap(page.locator("#nb-pen").getByRole("button", { name: "Only on this device" }));
        await kit.see("#nb-pen .writing-said p", "Kept on this device only.");
      },
    },
  ],
});
