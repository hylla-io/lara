/**
 * The one set of look checks for every surface's browser steps (the notebook, the Library, My hand, Settings, the
 * course, the tutor, Explainers, Help): each the kind of fault a designer finds in a screenshot, made a test so it
 * cannot come back. Two parts that overlap, a part cut off at the screen's edge, a phrase said twice, more than one
 * primary action, text too faint for its ground, a target under 44 points or with no name, a raw id or a figure no
 * person should read, and a ring on a heading the page focused. Each check has a finder (the faults, as lines) and an
 * assert (throws with them).
 */
import type { Page } from "playwright";
import { assert } from "./harness.ts";

/** The two sizes every look is taken at, and the two schemes. */
export const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
export const SCHEMES = ["light", "dark"] as const;

/** The shot's file name: device, light or dark, and what it shows ("ipad-light-hand-walk.png"). */
export const shotName = (viewport: { readonly width: number }, scheme: "light" | "dark", what: string): string => (viewport.width < 600 ? "phone" : "ipad") + "-" + scheme + "-" + what + ".png";

/** Once nothing moves: a picture or a measure of what is drawn, never mid-fade. */
export const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

// ---- raw words ------------------------------------------------------------------------------------------------

/** What must never be on screen: a model slug ("qwen/qwen3.8-27b"), a key's name, a test fixture's name, a price to four places. */
export const RAW: readonly RegExp[] = [/\b[a-z][a-z0-9-]*\/[a-z0-9][a-z0-9.:_-]*\b/i, /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/, /\bfake-/i, /\$0\.0\d{2,}/, /\bopenrouter:/i, /\bopenrouter\b(?!\.ai)/];
/** Maths no person should read as source: "$$", "\\(", "\\frac", "$x^2$" (for pages that draw no prices). */
export const RAW_MATHS: readonly RegExp[] = [/\$\$/, /\\\(/, /\\frac/, /\$[^$\s][^$\n]{0,40}\$/];

/** The raw words found in a text, each with a little around it. */
export function rawIn(text: string, opts: { readonly maths?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const re of opts.maths === true ? [...RAW, ...RAW_MATHS] : RAW) {
    const m = re.exec(text);
    if (m) out.push(JSON.stringify(text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30)));
  }
  return out;
}

/** No raw words in what is seen in scope (innerText: a closed disclosure's inside is not seen). */
export async function noRawWords(page: Page, where: string, scope = "body", opts: { readonly maths?: boolean } = {}): Promise<void> {
  const raw = rawIn(await page.locator(scope).first().innerText(), opts);
  assert(raw.length === 0, where + ": raw words on the screen: " + raw.join(", "));
}

/** The visible text of a part of the page; a select says only its chosen option, as it shows. */
export async function shownText(page: Page, scope: string): Promise<string> {
  return page.locator(scope).first().evaluate((root) => {
    const copy = root.cloneNode(true) as HTMLElement;
    const live = [...root.querySelectorAll("select")];
    copy.querySelectorAll("select").forEach((s, i) => s.replaceWith(document.createTextNode(live[i]?.selectedOptions[0]?.textContent ?? "")));
    copy.style.position = "absolute";
    copy.style.left = "-99999px";
    copy.style.width = root.getBoundingClientRect().width + "px";
    root.parentElement!.append(copy);
    copy.querySelectorAll("details").forEach((d, i) => ((d as HTMLDetailsElement).open = (root.querySelectorAll("details")[i] as HTMLDetailsElement).open));
    const t = copy.innerText;
    copy.remove();
    return t;
  });
}

/** A phrase appears exactly n times in what is seen. */
export async function seenTimes(page: Page, phrase: string | RegExp, n: number, where: string, scope = "body"): Promise<void> {
  const text = await page.locator(scope).first().innerText();
  const count = typeof phrase === "string" ? text.split(phrase).length - 1 : (text.match(new RegExp(phrase.source, "g")) ?? []).length;
  assert(count === n, where + ": " + JSON.stringify(String(phrase)) + " is seen " + count + " times, not " + n);
}

// ---- layout ---------------------------------------------------------------------------------------------------

/**
 * Each visible element of the first selector that overlaps a visible element of the second (none inside the other) by
 * more than slack px each way (0.5 by default). With inFlow, a part inside a box that scrolls or clips is let be (a
 * row that scrolls sideways lays its parts under its own edge on purpose).
 */
export async function findOverlaps(page: Page, a: string, b: string, opts: { readonly slack?: number; readonly inFlow?: boolean } = {}): Promise<string[]> {
  return page.evaluate(
    ([sa, sb, slack, inFlow]) => {
      const scrolls = (e: Element): boolean => {
        for (let p = e.parentElement; p !== null && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
        }
        return false;
      };
      const boxes = (s: string) =>
        [...document.querySelectorAll(s)]
          .filter((e) => e.closest("[hidden], details:not([open]) > :not(summary)") === null && getComputedStyle(e).visibility !== "hidden" && !(inFlow && scrolls(e)))
          .map((e) => ({ e, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && r.height > 0);
      const name = (e: Element) => (e.id ? "#" + e.id : e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : (e.textContent ?? "").trim().slice(0, 24) || e.tagName);
      const out: string[] = [];
      for (const x of boxes(sa!))
        for (const y of boxes(sb!)) {
          if (x.e === y.e || x.e.contains(y.e) || y.e.contains(x.e)) continue;
          const w = Math.min(x.r.right, y.r.right) - Math.max(x.r.left, y.r.left);
          const h = Math.min(x.r.bottom, y.r.bottom) - Math.max(x.r.top, y.r.top);
          if (w > (slack as number) && h > (slack as number) && !out.includes(name(y.e) + " over " + name(x.e)) && !out.includes(name(x.e) + " over " + name(y.e))) out.push(name(x.e) + " over " + name(y.e));
        }
      return out;
    },
    [a, b, opts.slack ?? 0.5, opts.inFlow === true] as const,
  );
}

export async function noOverlap(page: Page, a: string, b: string, where: string): Promise<void> {
  const hits = await findOverlaps(page, a, b);
  assert(hits.length === 0, where + ": parts overlap: " + hits.slice(0, 6).join(", "));
}

/**
 * Each visible element named that is not whole inside the viewport. With sideways: only the left and right edges, and
 * an element inside a box that scrolls sideways (or clips) is let be.
 */
export async function findCut(page: Page, selector: string, opts: { readonly sideways?: boolean } = {}): Promise<string[]> {
  return page.evaluate(
    ([sel, sideways]) => {
      const scrolls = (e: Element): boolean => {
        for (let a = e.parentElement; a !== null && a !== document.body; a = a.parentElement) {
          const ox = getComputedStyle(a).overflowX;
          if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
        }
        return false;
      };
      return [...document.querySelectorAll(sel as string)]
        .filter((e) => e.closest("[hidden], details:not([open]) > :not(summary)") === null && getComputedStyle(e).visibility !== "hidden")
        .map((e) => ({ e, r: e.getBoundingClientRect() }))
        .filter(({ e, r }) => r.width > 0 && r.height > 0 && (sideways ? (r.right > innerWidth + 1 || r.left < -1) && !scrolls(e) : r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5))
        .map(({ e, r }) => (e.id || e.tagName.toLowerCase() + ":" + (e.textContent ?? "").trim().slice(0, 30)) + " " + Math.round(r.left) + ".." + Math.round(r.right) + " x " + Math.round(r.top) + ".." + Math.round(r.bottom) + " of " + innerWidth + " x " + innerHeight);
    },
    [selector, opts.sideways === true] as const,
  );
}

export async function wholeOnScreen(page: Page, selector: string, where: string): Promise<void> {
  const cut = await findCut(page, selector);
  assert(cut.length === 0, where + ": cut off at the screen's edge: " + cut.join(", "));
}

// ---- actions --------------------------------------------------------------------------------------------------

/** The words of each visible primary button in scope. */
export async function findPrimaries(page: Page, scope = "body"): Promise<string[]> {
  return (await page.locator(scope + " .btn.primary:visible").allTextContents()).map((t) => t.trim());
}

/** Exactly n visible primary buttons in scope. */
export async function primaries(page: Page, n: number, where: string, scope = "body"): Promise<void> {
  const shown = await findPrimaries(page, scope);
  assert(shown.length === n, where + ": " + shown.length + " primary actions, not " + n + ": " + shown.join(" | "));
}

/**
 * Each visible control in scope with no name, or under 44 by 44 points. A range is let be narrow; a radio or a
 * checkbox counts by its row; a switch by its wider hit frame (its ::before, as lara.css sets it). With links, every
 * a[href] counts as a control too (on a sheet or a card, where links are buttons); else only a.btn and a.row.
 */
export async function findBadTargets(page: Page, scope: string, opts: { readonly links?: boolean } = {}): Promise<string[]> {
  return page.locator(scope).first().evaluate((root, links) => {
    const out: string[] = [];
    for (const n of root.querySelectorAll<HTMLElement>("button, select, input:not([type=hidden]), summary, a.btn, a.row, .play-btn" + (links ? ", a[href]" : ""))) {
      if (n.getClientRects().length === 0 || getComputedStyle(n).visibility === "hidden" || n.closest("[hidden]") !== null) continue;
      const shut = n.closest("details:not([open])");
      if (shut !== null && !(n.tagName === "SUMMARY" && n.parentElement === shut)) continue;
      const label = n.getAttribute("aria-label") ?? (n.id ? document.querySelector("label[for='" + n.id + "']")?.textContent : null) ?? (n.getAttribute("aria-labelledby") ? document.getElementById(n.getAttribute("aria-labelledby")!.split(" ")[0]!)?.textContent : null) ?? n.closest("label")?.textContent ?? n.getAttribute("title") ?? n.textContent ?? "";
      if (label.trim() === "") out.push("no name: " + n.outerHTML.slice(0, 90));
      const box = (n instanceof HTMLInputElement && (n.type === "radio" || n.type === "checkbox") ? ((n.closest("li, label") as HTMLElement | null) ?? n) : n).getBoundingClientRect();
      let h = box.height;
      if (n.classList.contains("switch")) {
        const hit = getComputedStyle(n, "::before");
        if (hit.content !== "none") h = Math.max(h, box.height - parseFloat(hit.top) - parseFloat(hit.bottom));
      }
      const narrowOk = n instanceof HTMLInputElement && n.type === "range";
      if (h < 43.5 || (box.width < 43.5 && !narrowOk && !n.classList.contains("switch"))) out.push("small " + Math.round(box.width) + "x" + Math.round(h) + ": " + (label.trim().slice(0, 40) || n.tagName));
    }
    return out;
  }, opts.links === true);
}

export async function targets44(page: Page, scope: string, where: string, opts: { readonly links?: boolean } = {}): Promise<void> {
  const bad = await findBadTargets(page, scope, opts);
  assert(bad.length === 0, where + ": targets: " + bad.join(", "));
}

// ---- contrast -------------------------------------------------------------------------------------------------

/**
 * Each visible line of words inside the elements named whose colour on the ground it really sits on is under the line:
 * 4.5:1, or 3:1 for large text (24 px, or 18.6 px bold); min, when given, for every size. Words on a picture or a
 * see-through ground are not measured (their ground is not known); a disabled control's faded words are let be.
 */
export async function findLowContrast(page: Page, selector: string, min?: number): Promise<string[]> {
  return page.evaluate(
    ([sel, least]) => {
      const rgba = (c: string): number[] | null => {
        const m = /rgba?\(([^)]+)\)/.exec(c);
        if (m === null) return null;
        const v = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
        return [v[0]!, v[1]!, v[2]!, v[3] ?? 1];
      };
      const lum = (c: number[]): number => {
        const f = (x: number): number => {
          const s = x / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
      };
      const under = (e: Element): number[] | null => {
        for (let a: Element | null = e; a !== null; a = a.parentElement) {
          const s = getComputedStyle(a);
          if (s.backgroundImage !== "none") return null;
          const c = rgba(s.backgroundColor);
          if (c !== null && c[3]! >= 0.9) return c;
          if (c !== null && c[3]! > 0.05) return null;
        }
        return rgba(getComputedStyle(document.documentElement).backgroundColor) ?? rgba(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1];
      };
      const out: string[] = [];
      const told = new Set<Element>();
      for (const root of document.querySelectorAll(sel as string)) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
          const t = (n.textContent ?? "").trim();
          const e = n.parentElement;
          if (t === "" || e === null || told.has(e) || e.getClientRects().length === 0 || e.closest("[hidden], svg, [aria-hidden=true]") !== null) continue;
          const shut = e.closest("details:not([open])");
          if (shut !== null && e.closest("summary")?.parentElement !== shut) continue;
          if (e.closest(":disabled, [aria-disabled=true]") !== null) continue;
          const s = getComputedStyle(e);
          if (s.visibility === "hidden" || Number(s.opacity) < 0.5) continue;
          told.add(e);
          const fg = rgba(s.color);
          const bg = under(e);
          if (fg === null || bg === null || fg[3]! < 0.99) continue;
          const L1 = lum(fg), L2 = lum(bg);
          const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
          const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
          const need = least ?? (size >= 24 || (bold && size >= 18.6) ? 3 : 4.5);
          if (ratio < need) out.push(ratio.toFixed(2) + ": " + t.slice(0, 50));
        }
      }
      return out;
    },
    [selector, min ?? null] as const,
  );
}

export async function contrastAtLeast(page: Page, selector: string, where: string, min?: number): Promise<void> {
  const low = await findLowContrast(page, selector, min);
  assert(low.length === 0, where + ": text under the contrast line: " + low.join(", "));
}

// ---- focus ----------------------------------------------------------------------------------------------------

/** A heading the page focused that shows a ring: a heading is not a control. Null when none does. */
export async function ringOnFocusedHeading(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const f = document.activeElement;
    if (!(f instanceof HTMLElement) || !/^H[1-3]$/.test(f.tagName)) return null;
    const s = getComputedStyle(f);
    return s.outlineStyle !== "none" || (s.boxShadow !== "none" && s.boxShadow !== "") ? (f.textContent ?? "").trim().slice(0, 40) : null;
  });
}

/** The heading named is the one focused, and shows no ring. */
export async function noRingOnFocusedHeading(page: Page, selector: string, where: string): Promise<void> {
  const focused = await page.locator(selector).evaluate((e) => document.activeElement === e);
  assert(focused, where + ": " + selector + " is not focused");
  const ring = await ringOnFocusedHeading(page);
  assert(ring === null, where + ": the heading the page focused shows a ring: " + ring);
}
