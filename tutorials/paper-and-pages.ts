import { tutorial } from "./format.ts";
import { handwritten, loop } from "./handwriting.ts";
import { madePage, strokesShown } from "./seed.ts";

/** The page this tutorial writes on (made in setup). */
let PAGE = "";
/** The strokes on the page before the guides: only what is written on the guides is measured. */
let before = new Set<string>();

const strokeIds = async (kit: { page: { request: { get(u: string): Promise<{ json(): Promise<unknown> }> } }; base: string }): Promise<Set<string>> =>
  new Set(((await (await kit.page.request.get(kit.base + "/api/strokes?page=" + PAGE)).json()) as { strokes: { id: string }[] }).strokes.map((s) => s.id));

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
  id: "paper-and-pages",
  title: "Paper, guides and pages",
  summary: "Choose the paper, put guides on one part, and make and name a new page.",
  device: "ipad",
  tryIt: { href: "/", label: "Open the Library" },
  poster: 6,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Limits");
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
    await kit.write(handwritten("2x + 3 = 9", { x: 160, y: 150 }, 44).strokes);
    await kit.until("the ink on the page", async () => (await strokesShown(kit)) > 0);
  },
  steps: [
    {
      say: "Each page has its own paper. Open the menu and tap Paper.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#paper > summary");
        await page.locator('[data-paper-colour="cream"]').waitFor({ state: "visible" });
      },
    },
    {
      say: "Pick a colour and a ruling. Here, cream paper with a grid.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap('[data-paper-colour="cream"]');
        await kit.tap('[data-paper="grid"]');
        kit.check((await page.getAttribute('[data-paper-colour="cream"]', "aria-pressed")) === "true", "cream is not marked");
      },
    },
    {
      say: "Tap Use for new pages, and every new page starts on this paper.",
      do: async (page, kit) => {
        await kit.tap("#paper-for-new");
        await kit.see("#paper-said", "New pages start on this paper");
        await kit.key("Escape");
        await page.locator("#shell-menu").waitFor({ state: "hidden" });
      },
    },
    {
      say: "Want guides on one part only? Tap Select, and draw a loop round an empty part. Then tap Guides.",
      do: async (page, kit) => {
        before = await strokeIds(kit);
        await kit.tap('#toolpill [data-tool="select"]');
        await kit.write([loop(200, 250, 680, 260)]);
        await kit.see("#select-bar");
        await kit.tap("#select-guides");
        await page.locator(".guide-box").waitFor();
        await kit.see(".guide-box");
      },
    },
    {
      say: "Choose lines, a grid or dots. Wider and Closer change the spacing.",
      hold: 300,
      do: async (page, kit) => {
        const bar = page.locator(".guide-bar");
        await kit.tap(bar.getByRole("button", { name: "Dots", exact: true }));
        await kit.tap(bar.getByRole("button", { name: "Lines", exact: true }));
        kit.check((await bar.getByRole("button", { name: "Lines", exact: true }).getAttribute("aria-pressed")) === "true", "Lines is not pressed");
        const p0 = await page.textContent(".guide-pitch");
        await kit.tap('[data-guide="wider"]');
        await kit.until("the spacing wider", async () => (await page.textContent(".guide-pitch")) !== p0);
      },
    },
    {
      say: "Turn on Keep my lines straight. Tap the Pen, and write. When you pause, a line that leans settles onto its guide.",
      hold: 600,
      do: async (page, kit) => {
        await kit.tap("#guides-straight");
        kit.check((await page.getAttribute("#guides-straight", "aria-checked")) === "true", "Keep my lines straight is off");
        await kit.tap('#toolpill [data-tool="pen"]');
        const shown = await strokesShown(kit);
        const strokes = leaning("a + b = c", { x: 280, y: 340 }, 5);
        await kit.write(strokes);
        await kit.until("the line on the page", async () => (await strokesShown(kit)) === shown + strokes.length);
        const mine = async (): Promise<Set<string>> => new Set([...(await strokeIds(kit))].filter((id) => !before.has(id)));
        let row: Awaited<ReturnType<typeof leanOf>> | null = null;
        await kit.until("the line stored", async () => (row = await leanOf(kit, await mine())).n === strokes.length);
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
      say: "A new page is one tap away. Open the menu, and tap New page.",
      do: async (page, kit) => {
        const was = page.url();
        await kit.menu();
        await kit.tap("#page-new");
        await page.waitForURL((u) => u.toString() !== was);
        await page.waitForLoadState("networkidle");
        await page.locator("#ink").waitFor();
      },
    },
    {
      say: "Give it a name. Tap its name at the top of the menu, type, and press Return.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#page-rename");
        await kit.type("#rename-input", "Derivatives");
        await kit.key("Enter", "Return");
        await kit.until("the new name", async () => (await page.title()) === "Lära: Derivatives");
      },
    },
  ],
});
