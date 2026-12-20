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
import { findBadTargets, findCut, findLowContrast, findOverlaps, findPrimaries, rawIn, ringOnFocusedHeading, SCHEMES, SIZES, still } from "./look.ts";

/**
 * Each finding of the shared look checks (look.ts) on the page's main part, as lines; none is right: at most the
 * screen's primaries, the heading said once, no ring on a focused heading, nothing cut off sideways, no two controls on
 * top of each other, 44-point targets, contrast, and no raw ids or raw maths.
 */
export async function designFindings(page: Page, opts: { primaries: number }): Promise<string[]> {
  const MAIN = "main:not([hidden])";
  const out: string[] = [];
  const prim = await findPrimaries(page, MAIN);
  if (prim.length > opts.primaries) out.push("primary actions: " + prim.join(" | "));
  const h1 = ((await page.locator(MAIN + " h1").first().textContent().catch(() => null)) ?? "").trim();
  if (h1.length > 3) {
    const all = await page.locator(MAIN).first().innerText();
    const times = (all.match(new RegExp("(?<![\\w])" + h1.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "g")) ?? []).length;
    if (times > 1) out.push("the heading is said " + times + " times: " + h1);
  }
  const ring = await ringOnFocusedHeading(page);
  if (ring !== null) out.push("the focused heading shows a ring: " + ring);
  for (const c of await findCut(page, MAIN + " :is(p, h1, h2, h3, a, button, summary, li, label, input, textarea, select, .card, .row)", { sideways: true })) out.push("cut off at the edge: " + c);
  const CONTROLS = MAIN + " :is(a.btn, button, summary, input, select, textarea, a.row)";
  for (const o of await findOverlaps(page, CONTROLS, CONTROLS, { slack: 2, inFlow: true })) out.push("overlap: " + o);
  for (const b of await findBadTargets(page, MAIN)) out.push("a target: " + b);
  for (const c of await findLowContrast(page, MAIN)) out.push("contrast " + c);
  for (const r of rawIn(await page.locator(MAIN).first().innerText(), { maths: true })) out.push("raw words " + r);
  return out;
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
    for (const [name, viewport] of SIZES) {
      await suite.step("course design " + name + ": one primary, said once, no raw ids, nothing cut off or on top, contrast and targets, light and dark", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const found: string[] = [];
        try {
          for (const scheme of SCHEMES) {
            await page.emulateMedia({ colorScheme: scheme });
            for (const s of SCREENS) {
              await page.goto("about:blank");
              await page.goto(server.base + s.url);
              await page.locator(s.ready).first().waitFor();
              await page.waitForLoadState("networkidle");
              if (s.before) await s.before(page);
              // Measured at rest: no colour half-way through its change.
              await still(page);
              for (const f of await designFindings(page, { primaries: s.primaries })) found.push(scheme + " " + s.id + ": " + f);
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
