/**
 * Checks of how "My hand" looks, each the kind of fault a designer finds in a screenshot, made a test so it cannot come
 * back: two parts that overlap, a part cut off at the screen's edge, a phrase said twice, more than one primary action,
 * text too faint for its ground, a raw id or a figure no person should read, and a ring on a heading the page focused.
 */
import type { Page } from "playwright";
import { assert } from "./harness.ts";

/** The shot's file name: device, light or dark, and what it shows ("ipad-light-hand-walk.png"). */
export const shotName = (viewport: { readonly width: number }, scheme: "light" | "dark", what: string): string => (viewport.width < 600 ? "phone" : "ipad") + "-" + scheme + "-" + what + ".png";

/** No visible element of the first selector overlaps a visible element of the second. */
export async function noOverlap(page: Page, a: string, b: string, where: string): Promise<void> {
  const hits = await page.evaluate(
    ([sa, sb]) => {
      const boxes = (s: string) => [...document.querySelectorAll(s)].filter((e) => e.closest("[hidden]") === null).map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
      const name = (e: Element) => (e.id ? "#" + e.id : e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : e.tagName);
      const out: string[] = [];
      for (const x of boxes(sa!)) for (const y of boxes(sb!)) {
        if (x.e === y.e || x.e.contains(y.e) || y.e.contains(x.e)) continue;
        if (x.r.left < y.r.right - 0.5 && y.r.left < x.r.right - 0.5 && x.r.top < y.r.bottom - 0.5 && y.r.top < x.r.bottom - 0.5) out.push(name(x.e) + " over " + name(y.e));
      }
      return out;
    },
    [a, b] as const,
  );
  assert(hits.length === 0, where + ": parts overlap: " + hits.slice(0, 6).join(", "));
}

/** Every visible element named lies whole inside the viewport. */
export async function wholeOnScreen(page: Page, selector: string, where: string): Promise<void> {
  const cut = await page.evaluate((sel) =>
    [...document.querySelectorAll(sel)]
      .filter((e) => e.closest("[hidden]") === null)
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5))
      .map(({ e, r }) => (e.id || e.tagName + ":" + (e.textContent ?? "").trim().slice(0, 20)) + " " + Math.round(r.left) + ".." + Math.round(r.right) + " × " + Math.round(r.top) + ".." + Math.round(r.bottom) + " of " + innerWidth + " × " + innerHeight), selector);
  assert(cut.length === 0, where + ": cut off at the screen's edge: " + cut.join(", "));
}

/** Exactly n visible primary buttons (within scope: the walk covers the page under it, which still lays its own out). */
export async function primaries(page: Page, n: number, where: string, scope = "body"): Promise<void> {
  const shown = await page.locator(scope + " .btn.primary:visible").allTextContents();
  assert(shown.length === n, where + ": " + shown.length + " primary actions, not " + n + ": " + shown.join(" | "));
}

/** A phrase appears exactly n times in what is seen (innerText: a closed disclosure's inside is not seen). */
export async function seenTimes(page: Page, phrase: string | RegExp, n: number, where: string): Promise<void> {
  const text = await page.locator("body").innerText();
  const count = typeof phrase === "string" ? text.split(phrase).length - 1 : (text.match(new RegExp(phrase.source, "g")) ?? []).length;
  assert(count === n, where + ": " + JSON.stringify(String(phrase)) + " is seen " + count + " times, not " + n);
}

/** What no person should read at the top of a page: a model's slug, an environment variable's name, a test's fake, a price to four places. */
export async function noRawWords(page: Page, where: string): Promise<void> {
  const text = await page.locator("body").innerText();
  const raw = [/\b[a-z][a-z0-9-]*\/[a-z0-9][a-z0-9.:-]*[a-z]/gi, /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g, /fake-/g, /\$0\.0\d{2,}/g].flatMap((r) => text.match(r) ?? []);
  assert(raw.length === 0, where + ": raw words on the screen: " + raw.join(", "));
}

/** Each visible element named has text at least 4.5:1 against the ground it sits on. */
export async function contrastAtLeast(page: Page, selector: string, where: string, min = 4.5): Promise<void> {
  const low = await page.evaluate(
    ([sel, m]) => {
      const rgb = (c: string): number[] | null => {
        const v = c.match(/[\d.]+/g)?.map(Number) ?? [];
        return v.length >= 3 ? [v[0]!, v[1]!, v[2]!, v[3] ?? 1] : null;
      };
      const lum = (c: number[]) => {
        const f = (x: number) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
      };
      const ground = (e: Element | null): number[] => {
        for (let n = e; n; n = n.parentElement) {
          const c = rgb(getComputedStyle(n).backgroundColor);
          if (c && c[3]! > 0.5) return c;
        }
        return rgb(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1];
      };
      return [...document.querySelectorAll(sel)]
        .filter((e) => e.closest("[hidden]") === null && (e as HTMLElement).offsetParent !== null && (e.textContent ?? "").trim() !== "")
        .map((e) => {
          const fg = rgb(getComputedStyle(e).color)!;
          const a = lum(fg);
          const b = lum(ground(e));
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          return { what: (e.textContent ?? "").trim().slice(0, 30), ratio };
        })
        .filter((x) => x.ratio < (m as number))
        .map((x) => x.what + " " + x.ratio.toFixed(2));
    },
    [selector, min] as const,
  );
  assert(low.length === 0, where + ": text under " + min + ":1: " + low.join(", "));
}

/** The element the page focused shows no ring: a heading is not a control. */
export async function noRingOnFocusedHeading(page: Page, selector: string, where: string): Promise<void> {
  const s = await page.locator(selector).evaluate((e) => ({ focused: document.activeElement === e, outline: getComputedStyle(e).outlineStyle, shadow: getComputedStyle(e).boxShadow }));
  assert(s.focused, where + ": " + selector + " is not focused");
  assert(s.outline === "none" && (s.shadow === "none" || s.shadow === ""), where + ": the heading the page focused shows a ring: " + JSON.stringify(s));
}
