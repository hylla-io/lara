/**
 * Keyboard reach and names: every visible, enabled control on the page must be reached by Tab,
 * and each must have an accessible name. A group of radios is one Tab stop, as in every browser:
 * Tab reaches the group and the arrow keys move through it, so the check does the same. A control
 * inside a closed details is not shown until its summary (which Tab reaches) opens it.
 */
import type { Page } from "playwright";
import { assert } from "./harness.ts";

interface Control {
  readonly key: string;
  readonly name: string;
  /** For a radio in a named group: the keys of every radio of its group, in order. */
  readonly group?: readonly string[];
  /** For a radio: its name and value, which still say which radio it is when the page draws it again. */
  readonly radio?: string;
}

/** Runs in the page: the visible, focusable controls, each with a key and a computed name. */
function listControls(): Control[] {
  const SELECTOR = "a[href], button, input, select, textarea, summary, [tabindex]";
  const visible = (e: Element): boolean => {
    const r = e.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const s = getComputedStyle(e);
    if (s.visibility === "hidden" || s.display === "none" || e.closest("[hidden], [inert]")) return false;
    // A closed details shows only its summary. WebKit may still give its other content a box.
    for (let d = e.closest("details"); d !== null; d = d.parentElement?.closest("details") ?? null) {
      if (d.open) continue;
      const summary = d.querySelector(":scope > summary");
      if (summary === null || !summary.contains(e)) return false;
    }
    return true;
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
  // A control that appeared since an earlier listing gets a key no other control holds (a key is never reused).
  const used = new Set(all.map((e) => e.getAttribute("data-kb")).filter((k): k is string => k !== null));
  let next = 0;
  const fresh = (): string => {
    while (used.has("kb" + next)) next++;
    used.add("kb" + next);
    return "kb" + next;
  };
  const keyed = all.map((e) => {
    const key = e.getAttribute("data-kb") ?? fresh();
    e.setAttribute("data-kb", key);
    return { e, key, name: nameOf(e) };
  });
  const groupOf = (e: Element): string | null => {
    const r = e as HTMLInputElement;
    if (e.tagName !== "INPUT" || r.type !== "radio" || r.name === "") return null;
    return JSON.stringify([r.form?.id ?? "", r.name]);
  };
  const groups = new Map<string, string[]>();
  for (const k of keyed) {
    const g = groupOf(k.e);
    if (g !== null) groups.set(g, [...(groups.get(g) ?? []), k.key]);
  }
  return keyed.map((k) => {
    const g = groupOf(k.e);
    const members = g === null ? undefined : groups.get(g);
    const r = k.e as HTMLInputElement;
    return members !== undefined && members.length > 1 ? { key: k.key, name: k.name, group: members, radio: JSON.stringify([r.name, r.value]) } : { key: k.key, name: k.name };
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
  const focused = (): Promise<string> => page.evaluate(() => document.activeElement?.getAttribute("data-kb") ?? "");
  // One Tab stop for each control, and one for each group of radios.
  const stopOf = (c: Control): string => c.group?.[0] ?? c.key;
  const stops = new Set(controls.map(stopOf));
  const byKey = new Map(controls.map((c) => [c.key, c] as const));
  const reached = new Set<string>();
  const entered = new Map<string, string>();
  for (let i = 0; i < stops.size * 2 + 10; i++) {
    await page.keyboard.press(TAB);
    const c = byKey.get(await focused());
    if (c === undefined) continue;
    reached.add(stopOf(c));
    if (c.group !== undefined && !entered.has(stopOf(c))) entered.set(stopOf(c), c.key);
    if (reached.size === stops.size) break;
  }
  const missed = controls.filter((c) => !reached.has(stopOf(c)));
  assert(missed.length === 0, where + ": not reached by Tab: " + missed.map((c) => c.name).join(", "));
  // Inside a group the arrow keys reach each radio; as many presses as radios come back to the start.
  // Choosing a radio may draw its part of the page again, so a radio is known by its name and value.
  const focusedRadio = (): Promise<string> =>
    page.evaluate(() => {
      const r = document.activeElement as HTMLInputElement | null;
      return r?.tagName === "INPUT" && r.type === "radio" ? JSON.stringify([r.name, r.value]) : "";
    });
  for (const [stop, start] of entered) {
    const members = byKey.get(stop)!.group!.map((k) => byKey.get(k)!);
    const [name, value] = JSON.parse(byKey.get(start)!.radio!) as [string, string];
    const found = await page.evaluate(
      ([n, v]) => {
        const r = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((x) => x.name === n && x.value === v);
        r?.focus();
        return r !== undefined;
      },
      [name, value] as const,
    );
    assert(found, where + ": the radio " + byKey.get(start)!.name + " is gone");
    const seen = new Set([byKey.get(start)!.radio]);
    for (let i = 0; i < members.length; i++) {
      await page.keyboard.press("ArrowDown");
      seen.add(await focusedRadio());
    }
    const unseen = members.filter((m) => !seen.has(m.radio)).map((m) => m.key);
    assert(unseen.length === 0, where + ": not reached by the arrow keys in its group: " + unseen.map((k) => byKey.get(k)!.name).join(", "));
  }
}
