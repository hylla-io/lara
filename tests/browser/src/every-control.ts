/**
 * Every control, pressed: on each surface a person can open, every visible, enabled control (by role: buttons, links,
 * disclosures, switches, radios, checkboxes, tabs, sliders, menu items, fields) is found, then pressed once from a fresh
 * state (a new browser context, the surface opened again on throwaway data of its own), and something a person or a
 * screen reader could notice must change: the page (its DOM, attributes included), the address, a request to the Mac,
 * the focus, what is kept on the device, a new window, a file chooser or a dialog. A control that changes nothing is
 * dead, and fails the step by name. A control that throws fails it too.
 * Surfaces: the notebook (≡ with More and every row under it opened, the tools on the page, both of their panels, the
 * Select bar for ink, for a section and for an empty box, a section's card and its frame's switch); the Library (at
 * rest with a project and a note, a note's options, a project's options, Recently deleted); Settings, with every row's
 * Details open; My hand's hub and its walk. On the iPad's size. Nothing leaves this Mac: every request not to the test
 * server is refused, and the microphone is a stub that says no.
 */
import type { Browser, BrowserContext, Page } from "playwright";
import { assert, type Suite } from "./harness.ts";
import { draw, MENU, PANEL, pressDot } from "./notebook.ts";
import { ensureProject } from "./projects.ts";
import { startServer } from "./server.ts";
import { penLine, penLoop } from "./strokes.ts";

const IPAD = { width: 1180, height: 820 };
const CONTROL = 'button, a[href], summary, [role="button"], [role="switch"], [role="radio"], [role="checkbox"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="slider"], [role="option"], input:not([type="hidden"]), select, textarea';

interface Found {
  readonly label: string;
  readonly kind: string;
}

/** A surface: where it is, and how a person opens it; scope is where its controls are. */
interface Surface {
  readonly name: string;
  readonly scope: string;
  /** Opens the surface in a fresh page; n is new for each press, for throwaway data. */
  open(page: Page, base: string, n: number): Promise<void>;
}

/** Runs in the page: the visible, enabled controls in the scope, each marked with its place in the list. */
function listControls(args: { scope: string; control: string }): Found[] {
  const out: Found[] = [];
  const seen = new Set<Element>();
  document.querySelectorAll("[data-sweep]").forEach((e) => e.removeAttribute("data-sweep"));
  for (const s of document.querySelectorAll(args.scope)) {
    for (const e of s.querySelectorAll<HTMLElement>(args.control)) {
      if (seen.has(e)) continue;
      seen.add(e);
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      if (r.width === 0 || r.height === 0 || cs.visibility === "hidden" || cs.pointerEvents === "none" || Number(cs.opacity) === 0) continue;
      if (e.closest("[hidden], [inert]") !== null) continue;
      if ((e as HTMLButtonElement).disabled || e.getAttribute("aria-disabled") === "true") continue;
      // A summary inside a closed details is a details' own; a control inside a closed details does not show.
      const closed = e.parentElement?.closest("details:not([open])");
      if (closed && !(e.tagName === "SUMMARY" && e.parentElement === closed)) continue;
      const by = e.getAttribute("aria-labelledby");
      const label = (e.getAttribute("aria-label") ?? (by ? by.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "") ?? "").trim() || (e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || e.getAttribute("title") || e.getAttribute("placeholder") || e.getAttribute("name") || e.id || e.tagName.toLowerCase();
      const kind = e.tagName === "INPUT" ? "input:" + ((e as HTMLInputElement).type || "text") : e.tagName === "SELECT" || e.tagName === "TEXTAREA" ? e.tagName.toLowerCase() : e.getAttribute("role") ?? e.tagName.toLowerCase();
      e.dataset.sweep = String(out.length);
      out.push({ label, kind });
    }
  }
  return out;
}

/** Runs in the page: what a person or a screen reader could notice, as one string. */
function snapshot(sel: string): string {
  const h = document.documentElement.outerHTML.replace(/ data-sweep="\d+"/g, "") + [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((e) => e.value + (e.checked ? "!" : "")).join("|");
  let x = 0;
  for (let i = 0; i < h.length; i++) x = (x * 31 + h.charCodeAt(i)) | 0;
  let ls = "";
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      ls += k + "=" + localStorage.getItem(k) + ";";
    }
  } catch {
    ls = "none";
  }
  let y = 0;
  for (let i = 0; i < ls.length; i++) y = (y * 31 + ls.charCodeAt(i)) | 0;
  const a = document.activeElement;
  // The press itself may put the focus on the control (a click does): only the focus going somewhere else is a change.
  const self = document.querySelector(sel);
  const focus = a && self && (a === self || self.contains(a)) ? "self" : a ? a.tagName + "#" + a.id + "." + (a.getAttribute("aria-label") ?? "") + "@" + [...(a.parentElement?.children ?? [])].indexOf(a) : "none";
  return [location.href, x, h.length, y, focus, scrollX, scrollY].join("|");
}

const frames = (page: Page): Promise<unknown> => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined)))));

async function freshContext(browser: Browser, base: string): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true, deviceScaleFactor: 1 });
  // Nothing leaves this Mac; the microphone says no.
  await ctx.route("**/*", (route) => (route.request().url().startsWith(base) || route.request().url().startsWith("data:") || route.request().url().startsWith("blob:") ? route.continue() : route.abort()));
  await ctx.addInitScript(() => {
    const no = (): Promise<never> => Promise.reject(new DOMException("No microphone in a test.", "NotAllowedError"));
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = no;
  });
  return ctx;
}

/** Presses one control the way a person uses its kind. */
async function press(page: Page, sel: string, kind: string): Promise<void> {
  const el = page.locator(sel);
  if (kind === "input:range" || kind === "slider") {
    await el.focus();
    const v0 = await el.evaluate((e) => (e as HTMLInputElement).value ?? e.getAttribute("aria-valuenow"));
    await page.keyboard.press("ArrowRight");
    const v1 = await el.evaluate((e) => (e as HTMLInputElement).value ?? e.getAttribute("aria-valuenow"));
    if (v0 === v1) await page.keyboard.press("ArrowLeft");
    return;
  }
  if (kind === "select") {
    const other = await el.evaluate((e) => [...(e as HTMLSelectElement).options].find((o) => !o.selected && !o.disabled)?.value ?? null);
    if (other !== null) await el.selectOption(other);
    return;
  }
  if (kind === "input:color") {
    await el.fill("#123456");
    return;
  }
  if (["input:text", "input:search", "input:email", "input:url", "input:password", "input:number", "input:tel", "textarea", "textbox"].includes(kind)) {
    await el.click({ timeout: 3000 });
    await page.keyboard.type(kind === "input:number" ? "7" : "x");
    return;
  }
  try {
    await el.click({ timeout: 3000 });
  } catch (e) {
    // A control that shows only to the keyboard (a skip link, off the screen until focused): pressed by the keyboard.
    const off = await el.evaluate((x) => {
      const r = x.getBoundingClientRect();
      return r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight || r.width <= 1 || r.height <= 1 || getComputedStyle(x).clipPath !== "none";
    });
    if (!off) throw e;
    await el.focus();
    await page.keyboard.press("Enter");
  }
}

export interface SweepResult {
  readonly pressed: number;
  readonly dead: string[];
  readonly threw: string[];
  readonly missed: string[];
}

/** Every control of one surface, each pressed from a fresh state. */
export async function sweep(browser: Browser, base: string, surface: Surface): Promise<SweepResult> {
  let n = 0;
  const dead: string[] = [];
  const threw: string[] = [];
  const missed: string[] = [];
  // The list, from the surface opened once.
  const first = await freshContext(browser, base);
  let list: Found[];
  try {
    const page = await first.newPage();
    await surface.open(page, base, n++);
    list = await page.evaluate(listControls, { scope: surface.scope, control: CONTROL });
  } finally {
    await first.close();
  }
  const settings0 = (await (await fetch(base + "/api/settings")).json()) as Record<string, unknown>;
  const keyOf = (all: readonly Found[], i: number): string => all[i]!.label + " #" + all.slice(0, i).filter((f) => f.label === all[i]!.label && f.kind === all[i]!.kind).length;
  const keys = list.map((_, i) => keyOf(list, i));
  for (let k = 0; k < list.length; k++) {
    const want = keys[k]!;
    const ctx = await freshContext(browser, base);
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await surface.open(page, base, n++);
      const now = await page.evaluate(listControls, { scope: surface.scope, control: CONTROL });
      // Found again by its name; a name that tells the time or a count ("Changed just now", "3") by its place.
      let at = now.findIndex((_, i) => keyOf(now, i) === want);
      if (at < 0 && now[k]?.kind === list[k]!.kind && now[k]!.label.replace(/[\d,.:]+.*$/, "") === list[k]!.label.replace(/[\d,.:]+.*$/, "")) at = k;
      if (at < 0) {
        missed.push(want);
        continue;
      }
      const sel = '[data-sweep="' + at + '"]';
      let requests = 0;
      let events = 0;
      page.on("request", (r) => {
        if (!r.url().startsWith("data:")) requests++;
      });
      ctx.on("page", () => events++);
      page.on("filechooser", () => events++);
      page.on("dialog", (d) => {
        events++;
        void d.dismiss();
      });
      page.on("download", () => events++);
      await frames(page);
      const before = await page.evaluate(snapshot, sel);
      requests = 0;
      try {
        await press(page, sel, now[at]!.kind);
      } catch (e) {
        dead.push(want + " (" + now[at]!.kind + "): could not be pressed: " + (e as Error).message.split("\n")[0]);
        continue;
      }
      let changed = false;
      for (let tries = 0; tries < 40 && !changed; tries++) {
        if (requests > 0 || events > 0) changed = true;
        else {
          const after = await page.evaluate(snapshot, sel).catch(() => "navigated");
          changed = after !== before;
          if (!changed) await frames(page).catch(() => undefined);
        }
      }
      if (!changed) dead.push(want + " (" + now[at]!.kind + ")");
      if (errors.length > 0) threw.push(want + ": " + errors.join("; "));
    } finally {
      await ctx.close();
      // What a press kept on the Mac goes back to how the surface started, so the next press starts the same.
      const s = (await (await fetch(base + "/api/settings")).json()) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const key of Object.keys(settings0)) if (JSON.stringify(s[key]) !== JSON.stringify(settings0[key])) patch[key] = settings0[key];
      if (Object.keys(patch).length > 0) await fetch(base + "/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ patch }) });
    }
  }
  return { pressed: list.length, dead, threw, missed };
}

/** Opens every closed disclosure under the scope until none is left closed. */
async function openAll(page: Page, scope: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const closed = page.locator(scope + " details:not([open]) > summary").filter({ visible: true });
    if ((await closed.count()) === 0) return;
    await closed.first().click();
  }
}

// ---- the surfaces ------------------------------------------------------------------------------------------

const notebookAt = async (page: Page, base: string, pg: string): Promise<void> => {
  await page.goto(base + "/?page=" + pg);
  await page.locator("#ink").waitFor();
  await page.waitForLoadState("networkidle");
};

/** A converted text section on its own page. */
async function sectionPage(page: Page, base: string, pg: string): Promise<void> {
  await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id: "sw-" + pg, rect: { x: 300, y: 260, w: 320, h: 120 }, strokeIds: ["ink-" + pg] } } });
  await page.request.post(base + "/api/canvas/region/sw-" + pg + "/result", { data: { page: pg, result: { kind: "text", text: "The mean of the sample" } } });
  await notebookAt(page, base, pg);
  await page.locator('#overlay [data-plate="sw-' + pg + '"]').waitFor();
}

const SELECT = '#toolpill [data-tool="select"]';

export const NOTEBOOK: readonly Surface[] = [
  {
    name: "≡ with More and every row under it",
    scope: PANEL,
    async open(page, base, n) {
      await notebookAt(page, base, "sw-menu-" + n);
      await page.click(MENU);
      await page.locator(PANEL).waitFor({ state: "visible" });
      await openAll(page, PANEL);
    },
  },
  {
    name: "the tools on the page",
    scope: "#toolpill",
    async open(page, base, n) {
      await notebookAt(page, base, "sw-pill-" + n);
      // Something to undo, so Undo is there to press.
      await draw(page, penLine([400, 300], [520, 340], 10));
      await page.waitForFunction(() => document.querySelector("#ink")?.getAttribute("aria-label")?.startsWith("Canvas, 1 stroke") ?? false);
    },
  },
  {
    name: "the Pen's panel",
    scope: "#pen-pop",
    async open(page, base, n) {
      await notebookAt(page, base, "sw-pen-" + n);
      await page.click('#toolpill [data-tool="pen"]');
      await page.locator("#pen-pop").waitFor({ state: "visible" });
    },
  },
  {
    name: "the Eraser's panel",
    scope: "#eraser-pop",
    async open(page, base, n) {
      await notebookAt(page, base, "sw-eraser-" + n);
      await page.click('#toolpill [data-tool="eraser"]');
      await page.click('#toolpill [data-tool="eraser"]');
      await page.locator("#eraser-pop").waitFor({ state: "visible" });
    },
  },
  {
    name: "the Select bar for ink",
    scope: "#select-bar",
    async open(page, base, n) {
      await notebookAt(page, base, "sw-ink-" + n);
      for (let k = 0; k < 3; k++) await draw(page, penLine([400 + k * 30, 300], [420 + k * 30, 340], 10));
      await page.waitForFunction(() => document.querySelector("#ink")?.getAttribute("aria-label")?.startsWith("Canvas, 3 strokes") ?? false);
      await page.click(SELECT);
      await draw(page, penLoop(370, 280, 150, 90));
      await page.locator("#select-section").waitFor({ state: "visible" });
    },
  },
  {
    name: "the Select bar for a section",
    scope: "#select-bar",
    async open(page, base, n) {
      await sectionPage(page, base, "sw-sec-" + n);
      await page.click(SELECT);
      await draw(page, penLoop(280, 240, 360, 160));
      await page.waitForFunction(() => document.querySelector("#select-count")?.textContent === "1 section selected");
    },
  },
  {
    name: "the Select bar for an empty box",
    scope: "#select-bar",
    async open(page, base, n) {
      await notebookAt(page, base, "sw-empty-" + n);
      await page.click(SELECT);
      await page.focus("#ink");
      await page.keyboard.press("Enter");
      await page.locator("#select-guides").waitFor({ state: "visible" });
    },
  },
  {
    name: "a section's card",
    scope: "#overlay .result:not([hidden])",
    async open(page, base, n) {
      const pg = "sw-card-" + n;
      await sectionPage(page, base, pg);
      await pressDot(page, '#overlay .handle[aria-controls="card-sw-' + pg + '"]');
      await page.locator("#card-sw-" + pg).waitFor({ state: "visible" });
    },
  },
  {
    name: "the frame's switch",
    scope: "#frame-switch",
    async open(page, base, n) {
      const pg = "sw-switch-" + n;
      await sectionPage(page, base, pg);
      await pressDot(page, '#overlay .handle[aria-controls="card-sw-' + pg + '"]');
      await page.locator("#frame-switch").waitFor({ state: "visible" });
    },
  },
];

const READY = "html[data-library-ready]";

async function note(page: Page, base: string, title: string): Promise<string> {
  const r = await page.request.post(base + "/api/pages", { headers: { "Content-Type": "application/json" }, data: JSON.stringify({ title }) });
  return ((await r.json()) as { page: { id: string } }).page.id;
}

export const LIBRARY: readonly Surface[] = [
  {
    name: "the Library at rest (toolbar, projects, a note)",
    scope: "body",
    async open(page, base, n) {
      if (n === 0) {
        const id = await note(page, base, "Limits");
        await ensureProject(page, base, "Analysis", id);
      }
      await page.goto(base + "/");
      await page.locator(READY).waitFor({ state: "attached" });
    },
  },
  {
    name: "a note's options",
    scope: "#lib-menu",
    async open(page, base, n) {
      const id = await note(page, base, "Throwaway " + n);
      await page.goto(base + "/");
      await page.locator(READY).waitFor({ state: "attached" });
      await page.locator('.lib-tile[data-note="' + id + '"] .lib-more').click();
      await page.locator("#lib-menu:not([hidden])").waitFor();
    },
  },
  {
    name: "a project's options",
    scope: "#lib-menu",
    async open(page, base, n) {
      const id = await note(page, base, "In a project " + n);
      const p = await ensureProject(page, base, "Project " + n, id);
      await page.goto(base + "/?project=" + p);
      await page.locator(READY).waitFor({ state: "attached" });
      await page.click('.lib-proj-row.here [data-act="project-options"]');
      await page.locator("#lib-menu:not([hidden])").waitFor();
    },
  },
  {
    name: "Recently deleted",
    scope: "body",
    async open(page, base, n) {
      const id = await note(page, base, "Gone " + n);
      await page.goto(base + "/");
      await page.locator(READY).waitFor({ state: "attached" });
      await page.locator('.lib-tile[data-note="' + id + '"] .lib-more').click();
      await page.click('#lib-menu [data-act="delete"]');
      await page.locator('.lib-tile[data-note="' + id + '"]').waitFor({ state: "detached" });
      await page.goto(base + "/?deleted");
      await page.locator(READY).waitFor({ state: "attached" });
      await page.locator('#lib-deleted-list [data-act="note-restore"]').first().waitFor();
    },
  },
];

export const SETTINGS: readonly Surface[] = [
  {
    name: "Settings, every row's Details open",
    scope: "body",
    async open(page, base) {
      await page.goto(base + "/settings.html");
      await page.waitForLoadState("networkidle");
      await openAll(page, "body");
    },
  },
];

export const HAND: readonly Surface[] = [
  {
    name: "My hand's hub",
    scope: "body",
    async open(page, base) {
      await page.goto(base + "/hand.html");
      await page.waitForLoadState("networkidle");
    },
  },
  {
    name: "My hand's walk",
    scope: "body",
    async open(page, base) {
      await page.goto(base + "/hand.html#walk");
      await page.locator(".walk-pen").waitFor();
      await page.waitForLoadState("networkidle");
    },
  },
];

/** One step per surface: every control there does something. */
export async function everyControlSteps(suite: Suite, browser: Browser, surfaces: readonly Surface[], what: string): Promise<void> {
  const server = await startServer();
  try {
    for (const s of surfaces) {
      await suite.step("every control (" + what + "): " + s.name + ": each press changes something a person can notice", async () => {
        const r = await sweep(browser, server.base, s);
        console.log("every-control: " + what + " › " + s.name + ": " + r.pressed + " controls, dead " + JSON.stringify(r.dead) + ", threw " + JSON.stringify(r.threw) + ", not found again " + JSON.stringify(r.missed));
        assert(r.pressed > 0, "no controls found on " + s.name);
        assert(r.dead.length === 0 && r.threw.length === 0, s.name + ": dead " + JSON.stringify(r.dead) + "; threw " + JSON.stringify(r.threw));
      });
    }
  } finally {
    await server.stop();
  }
}
