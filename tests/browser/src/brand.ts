/**
 * Lära's icon on the page, at iPad (1180x820) and phone (390x844) sizes, light and dark: every icon
 * link and the web app manifest answer 200 with their types, the manifest's icons too, the touch icon
 * is 180x180 and opaque, the theme-color metas follow a theme chosen in Settings, and the voice pages
 * show the module-grid mark and serve their favicon.
 */
import type { Browser, Page } from "playwright";
import { assert, noErrors, type Suite, watchPage } from "./harness.ts";
import { startRost } from "./voices.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const PAGES = ["/", "/paj.html", "/course.html", "/tutor.html", "/hand.html", "/settings.html"];

async function headLinks(page: Page): Promise<{ rel: string; href: string; type: string }[]> {
  return page.$$eval("head link[rel=icon], head link[rel=apple-touch-icon], head link[rel=manifest]", (els) =>
    els.map((e) => ({ rel: e.getAttribute("rel") ?? "", href: (e as HTMLLinkElement).href, type: e.getAttribute("type") ?? "" })),
  );
}

/** The image's size and whether every pixel is opaque, read in the page. */
async function imageFacts(page: Page, url: string): Promise<{ width: number; height: number; opaque: boolean }> {
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let opaque = true;
    for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) opaque = false;
    return { width: img.naturalWidth, height: img.naturalHeight, opaque };
  }, url);
}

export async function brandSteps(suite: Suite, browser: Browser, base: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    for (const scheme of ["light", "dark"] as const) {
      await suite.step("brand " + name + " " + scheme + ": icons and the web app manifest resolve on every page", async () => {
        const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        try {
          for (const path of PAGES) {
            // Each page settles before the next: leaving mid-load would cancel its own API reads.
            await page.goto(base + path, { waitUntil: "networkidle" });
            const links = await headLinks(page);
            const rels = links.map((l) => l.rel + (l.type === "" ? "" : " " + l.type)).sort();
            assert(JSON.stringify(rels) === JSON.stringify(["apple-touch-icon", "icon image/png", "icon image/svg+xml", "manifest"]), path + ": the icon links are " + JSON.stringify(rels));
            for (const l of links) {
              const r = await page.request.get(l.href);
              assert(r.status() === 200, path + ": " + l.href + " answered " + r.status());
            }
          }
          const manifestUrl = base + "/brand/lara.webmanifest";
          const m = await page.request.get(manifestUrl);
          assert((m.headers()["content-type"] ?? "") === "application/manifest+json", "the manifest's type is " + m.headers()["content-type"]);
          const manifest = (await m.json()) as { name: string; icons: { src: string; purpose: string }[] };
          assert(manifest.name === "Lära", "the manifest's name is " + manifest.name);
          for (const icon of manifest.icons) {
            const r = await page.request.get(base + icon.src);
            assert(r.status() === 200, icon.src + " answered " + r.status());
          }
          const touch = await imageFacts(page, base + "/brand/apple-touch-icon.png");
          assert(touch.width === 180 && touch.height === 180 && touch.opaque, "the touch icon is " + JSON.stringify(touch));
          const maskable = await imageFacts(page, base + "/brand/icon-maskable-512.png");
          assert(maskable.width === 512 && maskable.opaque, "the maskable icon is " + JSON.stringify(maskable));
          // theme-color: each meta keeps its own scheme's ground until a theme is chosen; then both hold to it.
          const metas = () => page.$$eval('meta[name="theme-color"]', (els) => els.map((e) => (e as HTMLMetaElement).content));
          await page.goto(base + "/settings.html", { waitUntil: "networkidle" });
          const system = await metas();
          assert(JSON.stringify(system) === JSON.stringify(["#faf9f6", "#111214"]), "theme-color with the system's theme: " + JSON.stringify(system));
          await page.evaluate((choice) => localStorage.setItem("lara-theme", choice), scheme === "light" ? "dark" : "light");
          await page.reload({ waitUntil: "networkidle" });
          const chosen = await metas();
          const want = scheme === "light" ? "#111214" : "#faf9f6";
          assert(chosen.every((c) => c === want), "theme-color with a chosen theme: " + JSON.stringify(chosen));
          await page.evaluate(() => localStorage.removeItem("lara-theme"));
          noErrors(watch, "brand " + name + " " + scheme);
        } finally {
          await ctx.close();
        }
      });
    }
  }
  await suite.step("brand: the voice pages show the module-grid mark and serve their favicon (iPad and phone)", async () => {
    const rost = await startRost();
    try {
      for (const [name, viewport] of SIZES) {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        for (const path of ["/", "/make"]) {
          await page.goto(rost.base + path, { waitUntil: "networkidle" });
          const mark = page.locator(".h-brand-mark svg");
          const box = await mark.boundingBox();
          assert(box !== null && Math.round(box.width) === 24 && Math.round(box.height) === 24, name + " " + path + ": the mark is " + JSON.stringify(box));
          assert((await page.locator(".h-brand-mark circle").count()) === 12, name + " " + path + ": the mark has not twelve dots");
          for (const l of await headLinks(page)) {
            const r = await page.request.get(l.href);
            assert(r.status() === 200, name + " " + path + ": " + l.href + " answered " + r.status());
          }
        }
        noErrors(watch, "voice pages brand " + name);
        await ctx.close();
      }
    } finally {
      await rost.stop();
    }
  });
}
