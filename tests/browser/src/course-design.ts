/**
 * The design rules on the course, the tutor, Explainers and Help, measured at iPad (1180x820) and phone (390x844)
 * sizes, light and dark: one primary action a screen; the place said by the trail and the heading only; no raw model
 * id, key name, test name, four-place price or raw LaTeX in what a person reads; nothing cut off at the phone's edge;
 * no two controls on top of each other; text at 4.5:1 against what it sits on; controls 44 px; a heading the page
 * focused shows no ring. Screenshots named <size>-<light|dark>-design-<screen>.png.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { courseServer, fillCourse } from "./course.ts";
import { assert, noErrors, type Suite, watchPage } from "./harness.ts";

/** What a person must never read: a model's route id, a key's name, a test fake, a price to four places, raw maths. */
export const RAW_WORDS = /\b(qwen|anthropic|openai|google|meta-llama|mistralai|moonshotai|deepseek)\/[\w.-]+|\bLARA_[A-Z_]+|_API_KEY\b|\bfake-|\$0\.0{3}|\$\$|\\\(|\\frac|\$[^$\s][^$\n]{0,40}\$/;

/** Each finding of the measures below, as lines; none is right. */
export async function designFindings(page: Page, opts: { primaries: number }): Promise<string[]> {
  return page.evaluate((want) => {
    const out: string[] = [];
    const main = document.querySelector("main:not([hidden])") ?? document.body;
    const seen = (e: Element): boolean => {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const s = getComputedStyle(e);
      return s.visibility !== "hidden" && s.display !== "none" && !e.closest("[hidden], details:not([open]) > :not(summary)");
    };
    // One primary.
    const prim = [...main.querySelectorAll(".btn.primary, .play-btn")].filter(seen);
    const primaries = [...main.querySelectorAll(".btn.primary")].filter(seen);
    if (primaries.length > want) out.push("primary actions: " + primaries.map((p) => (p.textContent ?? "").trim()).join(" | "));
    void prim;
    // The heading said once: the H1's words are not said again in the page (an eyebrow, a tab, a card's title).
    const h1 = main.querySelector("h1");
    const words = (h1?.textContent ?? "").trim();
    if (words.length > 3) {
      const all = (main as HTMLElement).innerText;
      const times = (all.match(new RegExp("(?<![\\w])" + words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "g")) ?? []).length;
      if (times > 1) out.push("the heading is said " + times + " times: " + words);
    }
    // A heading focused on arrival shows no ring.
    const f = document.activeElement;
    if (f instanceof HTMLElement && /^H[1-3]$/.test(f.tagName) && getComputedStyle(f).outlineStyle !== "none") out.push("the focused heading shows a ring");
    // Cut off at the edge: what is drawn past the window's right edge, unless it sits in a box that scrolls sideways.
    const scrolls = (e: Element): boolean => {
      for (let a = e.parentElement; a !== null && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
      }
      return false;
    };
    for (const e of main.querySelectorAll("p, h1, h2, h3, a, button, summary, li, label, input, textarea, select, .card, .row")) {
      if (!seen(e)) continue;
      const r = e.getBoundingClientRect();
      if ((r.right > innerWidth + 1 || r.left < -1) && !scrolls(e)) out.push("cut off at the edge: " + e.tagName.toLowerCase() + " " + (e.textContent ?? "").trim().slice(0, 40));
    }
    // No two controls on top of each other.
    const ctrls = [...main.querySelectorAll("a.btn, button, summary, input, select, textarea, a.row")].filter(seen).filter((e) => !scrolls(e));
    for (let i = 0; i < ctrls.length; i++)
      for (let j = i + 1; j < ctrls.length; j++) {
        const a = ctrls[i]!, b = ctrls[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
        const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
        if (w > 2 && h > 2) out.push("overlap: " + (a.textContent ?? "").trim().slice(0, 24) + " / " + (b.textContent ?? "").trim().slice(0, 24));
      }
    // Targets: 44 px high, for what is a button (an inline link in a sentence is text).
    for (const e of main.querySelectorAll(".btn, button, summary, a.row, .play-btn")) {
      if (!seen(e)) continue;
      const r = e.getBoundingClientRect();
      if (r.height < 43.5) out.push("a target " + Math.round(r.height) + " px high: " + (e.textContent ?? "").trim().slice(0, 30));
    }
    // Contrast of each line of words against what it sits on.
    const rgba = (c: string): number[] | null => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (m === null) return null;
      const v = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
      return [v[0]!, v[1]!, v[2]!, v[3] ?? 1];
    };
    const lum = (c: number[]): number => {
      const f2 = (x: number): number => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f2(c[0]!) + 0.7152 * f2(c[1]!) + 0.0722 * f2(c[2]!);
    };
    const under = (e: Element): number[] | null => {
      for (let a: Element | null = e; a !== null; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.backgroundImage !== "none") return null;
        const c = rgba(s.backgroundColor);
        if (c !== null && c[3]! >= 0.99) return c;
        if (c !== null && c[3]! > 0.05) return null;
      }
      return rgba(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    };
    const told = new Set<string>();
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      const t = (n.textContent ?? "").trim();
      const e = n.parentElement;
      if (t === "" || e === null || !seen(e) || e.closest("svg, .paj-player, [aria-hidden=true]")) continue;
      const s = getComputedStyle(e);
      const fg = rgba(s.color), bg = under(e);
      if (fg === null || bg === null || fg[3]! < 0.99 || Number(s.opacity) < 1) continue;
      const L1 = lum(fg), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
      const need = size >= 24 || (bold && size >= 18.6) ? 3 : 4.5;
      if (ratio < need && !told.has(t)) {
        told.add(t);
        out.push("contrast " + ratio.toFixed(2) + ": " + t.slice(0, 40));
      }
    }
    return out;
  }, opts.primaries);
}

/** The words a person reads: no raw id, key, fake, four-place price or raw maths. */
async function rawWords(page: Page): Promise<string | null> {
  const text = await page.locator("main:not([hidden])").first().innerText();
  const m = RAW_WORDS.exec(text);
  return m === null ? null : m[0] + " in: " + text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, " ");
}

interface Screen {
  readonly id: string;
  readonly url: string;
  readonly ready: string;
  readonly primaries: number;
  readonly before?: (page: Page) => Promise<void>;
}

const SCREENS: readonly Screen[] = [
  { id: "today", url: "/course.html#/?view=learn", ready: ".next-card", primaries: 1 },
  { id: "track", url: "/course.html#/track/calculus-1?view=learn", ready: ".units", primaries: 1 },
  { id: "concept", url: "/course.html#/concept/c%2Flimit?view=learn", ready: ".depth-seg", primaries: 1 },
  { id: "problem", url: "/course.html#/problem/p%2Flimit-1", ready: ".problem-card", primaries: 1 },
  {
    id: "problem-right", url: "/course.html#/problem/p%2Flimit-1", ready: ".problem-card", primaries: 1,
    before: async (page) => {
      await page.fill("input[name=answer]", "6");
      await page.click("button:text-is('Check')");
      await page.locator(".verdict", { hasText: "Right." }).waitFor();
    },
  },
  { id: "game", url: "/course.html#/game/game%2Fneed%2Fc%2Flimit", ready: ".opt", primaries: 1 },
  { id: "walk", url: "/course.html#/concept/c%2Flimit?view=walk", ready: ".walk-card", primaries: 1 },
  { id: "tutor-off", url: "/tutor.html#concept=c%2Flimit", ready: "#off-next:not([hidden])", primaries: 1 },
  { id: "explainers", url: "/paj.html", ready: "#my-explainers, #list-empty, main .lede", primaries: 1 },
  { id: "help", url: "/help.html", ready: "main h1", primaries: 1 },
];

export async function courseDesignSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  try {
    await fillCourse(server.data);
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      await suite.step("course design " + name + ": one primary, said once, no raw ids, nothing cut off or on top, contrast and targets, light and dark", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const found: string[] = [];
        try {
          for (const scheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            for (const s of SCREENS) {
              await page.goto("about:blank");
              await page.goto(server.base + s.url);
              await page.locator(s.ready).first().waitFor();
              await page.waitForLoadState("networkidle");
              if (s.before) await s.before(page);
              // Measured at rest: no colour half-way through its change.
              await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
              for (const f of await designFindings(page, { primaries: s.primaries })) found.push(scheme + " " + s.id + ": " + f);
              const raw = await rawWords(page);
              if (raw !== null) found.push(scheme + " " + s.id + ": raw words " + raw);
              await page.screenshot({ path: join(shots, name + "-" + scheme + "-design-" + s.id + ".png"), fullPage: true });
              // Help's videos are made by the tutorials script, not kept in the repository: their absence here is not this
              // test's matter (tutorials:help plays them).
              if (s.id === "help") watch.take();
            }
          }
          assert(found.length === 0, found.length + " findings:\n  " + found.join("\n  "));
          noErrors(watch, "course design " + name);
        } finally {
          await ctx.close();
        }
      });
    }
  } finally {
    await server.stop();
  }
}
