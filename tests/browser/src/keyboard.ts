/**
 * Keyboard reach and names: every visible, enabled control on the page must be reached by Tab,
 * and each must have an accessible name.
 */
import type { Page } from "playwright";
import { assert } from "./harness.ts";

interface Control {
  readonly key: string;
  readonly name: string;
}

/** Runs in the page: the visible, focusable controls, each with a key and a computed name. */
function listControls(): Control[] {
  const SELECTOR = "a[href], button, input, select, textarea, summary, [tabindex]";
  const visible = (e: Element): boolean => {
    const r = e.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const s = getComputedStyle(e);
    return s.visibility !== "hidden" && s.display !== "none" && !e.closest("[hidden], [inert]");
  };
  const nameOf = (e: Element): string => {
    const label = e.getAttribute("aria-label");
    if (label) return label.trim();
    const by = e.getAttribute("aria-labelledby");
    if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    const labels = (e as HTMLInputElement).labels;
    if (labels && labels.length > 0) return [...labels].map((l) => l.textContent ?? "").join(" ").trim();
    return (e.textContent ?? "").trim() || (e.getAttribute("title") ?? "").trim();
  };
  const all = [...document.querySelectorAll(SELECTOR)].filter((e) => {
    const t = e.getAttribute("tabindex");
    if (t !== null && Number(t) < 0) return false;
    if ((e as HTMLButtonElement).disabled) return false;
    if (e.tagName === "SUMMARY" && e.parentElement?.tagName !== "DETAILS") return false;
    return visible(e);
  });
  return all.map((e, i) => {
    const key = e.getAttribute("data-kb") ?? "kb" + i;
    e.setAttribute("data-kb", key);
    return { key, name: nameOf(e) };
  });
}

/**
 * WebKit, like Safari, skips links on a plain Tab unless the person turns on "Press Tab to
 * highlight each item"; Option-Tab reaches every control, links included.
 */
const TAB = "Alt+Tab";

/** Tabs through the page from the top; fails on any control not reached or without a name. */
export async function checkKeyboard(page: Page, where: string): Promise<void> {
  const controls = await page.evaluate(listControls);
  const unnamed = controls.filter((c) => c.name === "");
  assert(unnamed.length === 0, where + ": controls without a name: " + unnamed.map((c) => c.key).join(", "));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const reached = new Set<string>();
  for (let i = 0; i < controls.length * 2 + 10; i++) {
    await page.keyboard.press(TAB);
    const key = await page.evaluate(() => document.activeElement?.getAttribute("data-kb") ?? "");
    if (key !== "") reached.add(key);
    if (reached.size === controls.length) break;
  }
  const missed = controls.filter((c) => !reached.has(c.key));
  assert(missed.length === 0, where + ": not reached by Tab: " + missed.map((c) => c.name).join(", "));
}
