/**
 * What two devices, a device's explainers, proof practice and the last two days' screens need, at 1180x820 and 390x844:
 *
 * - Sync conflicts, inside Zephium with a fake appletHost (applet-log.ts): two fake devices changed one section's
 *   result apart; the page folds the host's log with lara-delat's one reducer, shows one quiet dot more on that
 *   section, opens both versions side by side with "Keep this one" each, and choosing writes exactly one log entry
 *   that names both, after which the dot is gone. The same card then shows "Shown in your hand. The text is the same."
 *   in its More once the section is shown in the hand, and "Show as plain text" goes back.
 * - An explainer made on the device with the Mac off stays there with one calm line, "1 explainer waits for the Mac";
 *   the Mac back, it is sent once (POST /api/explainers), kept there, and the line is gone.
 * - Proof practice: a problem whose answer is a proof offers "Check with Lean" beside the claim box; with no math
 *   service the answer says so in the words a Lean section says.
 * - Accessibility pass, light and dark: keyboard reach and names, visible focus, contrast measured, target size on
 *   touch, and reduced motion in the sheets.
 *
 * No model, no voice, no network: the servers have no keys. Run alone: bun src/sync-and-a11y.ts [--shots <folder>].
 */
import { shotsDir } from "./test-tmp.ts";
import { mkdir, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { builtCourse, courseGraph } from "../../../apps/lara-server/src/course-fixture.ts";
import { HostState, hostPage } from "./applet-log.ts";
import { courseServer } from "./course.ts";
import { funTopicFiles } from "./fun-topics.ts";
import { pressDot } from "./notebook.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { writeAndNext } from "./hand.ts";
import { startServer } from "./server.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

// ---- two devices -------------------------------------------------------------------------------

const SHAPE = { id: "r1", rect: { x: 120, y: 160, w: 260, h: 90 }, strokeIds: [] };
const text = (t: string, base?: string[]) => ({ v: 1, page: "sync-c", region: "r1", state: "converted", result: { kind: "text", text: t }, by: "person", ...(base ? { base } : {}) });

/** Two devices changed the section's result apart, after the Mac made it: as the host's log would hold them. */
function twoDevices(state: HostState): void {
  const entry = (order: number, id: string, device: string, seq: number, kind: string, payload: unknown) =>
    state.entries.push({ order, id, device, seq, time: 1_700_000_000_000 + order, kind, payload, mine: false, sent: true });
  entry(1, "00000000-0000-4000-8000-000000000001", "bWFjLXBhZ2U", 1, "page.create", { v: 1, page: "sync-c", title: "Two devices" });
  entry(2, "00000000-0000-4000-8000-000000000002", "bWFjLXBhZ2U", 2, "canvas.region.set", { v: 1, page: "sync-c", region: SHAPE });
  entry(3, "00000000-0000-4000-8000-000000000003", "bWFjLXBhZ2U", 3, "canvas.region.state", text("x squared is at least zero"));
  entry(4, "00000000-0000-4000-8000-00000000000a", "aXBhZC1vbmU", 1, "canvas.region.state", text("x squared is never below zero", ["00000000-0000-4000-8000-000000000003"]));
  entry(5, "00000000-0000-4000-8000-00000000000b", "cGhvbmUtdHdv", 1, "canvas.region.state", text("the square of x is not negative", ["00000000-0000-4000-8000-000000000003"]));
}

export async function syncConflictSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    await suite.step("sync " + name + ": a result changed on two devices apart shows one dot, drawn as a double ring; both versions side by side; Keep this one writes one entry", async () => {
      const state = new HostState();
      twoDevices(state);
      const { page, close } = await hostPage(browser, base, state, { viewport });
      const watch = watchPage(page);
      try {
        await page.goto(base + "/?page=sync-c&at=250,205,1");
        const dot = page.locator('#overlay .handle[data-conflict]');
        await dot.waitFor();
        assert((await page.locator("#overlay .handle").count()) === 1, "more than one dot for one section");
        assert(((await dot.getAttribute("aria-label")) ?? "").includes("changed on two devices"), "the dot's name does not say so: " + (await dot.getAttribute("aria-label")));
        // The marker is a button of at least 44 by 44 px, whatever its drawn dot.
        const hit = await dot.boundingBox();
        assert(hit !== null && hit.width >= 44 && hit.height >= 44 && (await dot.evaluate((n) => n.tagName)) === "BUTTON", "the conflict marker is not a 44 px button: " + JSON.stringify(hit));
        // One dot, no stray second one: the conflict is the section's own dot drawn as a double ring (a shape, not a colour).
        const look = await dot.evaluate((n) => ({ after: getComputedStyle(n, "::after").content, ring: getComputedStyle(n, "::before").boxShadow }));
        assert(look.after === "none" && / 0px 0px 0px 4px/.test(look.ring), "the conflict marker's look: " + JSON.stringify(look));
        await page.screenshot({ path: join(shots, name + "-sync-conflict-dot.png") });
        await dot.click();
        const versions = page.locator(".canvas-card:not([hidden]) .conflict .version");
        await eventually("two versions side by side", async () => (await versions.count()) === 2);
        const texts = await versions.locator(".version-body").allTextContents();
        assert(JSON.stringify(texts) === JSON.stringify(["x squared is never below zero", "the square of x is not negative"]), "the versions: " + JSON.stringify(texts));
        const keeps = page.locator('.canvas-card:not([hidden]) .conflict button', { hasText: "Keep this one" });
        assert((await keeps.count()) === 2, "Keep this one is not on each version");
        if (name === "ipad") {
          // Side by side: the two boxes share a row.
          const [a, b] = await versions.evaluateAll((vs) => vs.map((v) => v.getBoundingClientRect().top));
          assert(a === b, "the versions are not side by side at iPad size");
        }
        assert((await sideways(page)) === 0, "the card scrolls sideways");
        await page.screenshot({ path: join(shots, name + "-sync-conflict-card.png") });
        await toScheme(page, "dark");
        await page.screenshot({ path: join(shots, name + "-dark-sync-conflict-card.png") });
        await measure(page, name + " dark conflict card", ".canvas-card:not([hidden])", a11yLog);
        await toScheme(page, "light");
        const before = state.entries.length;
        await keeps.first().click();
        await eventually("one entry written", async () => state.entries.length === before + 1);
        await eventually("the dot back to one", async () => (await page.locator("#overlay .handle[data-conflict]").count()) === 0);
        const kept = state.entries.at(-1)!;
        const payload = kept.payload as { state: string; result: { text: string }; base: string[] };
        assert(kept.mine && kept.kind === "canvas.region.state" && payload.state === "converted", "the entry written: " + JSON.stringify(kept));
        assert(payload.result.text === "x squared is never below zero", "the kept text: " + payload.result.text);
        assert(JSON.stringify([...payload.base].sort()) === JSON.stringify(["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"]), "the base: " + JSON.stringify(payload.base));
        await page.waitForLoadState("networkidle");
        assert(state.entries.length === before + 1, "more than one entry was written: " + (state.entries.length - before));
        noErrors(watch, "sync conflict");
      } finally {
        await close();
      }
    });

    await suite.step("why it looks like this " + name + ": shown in the hand, the section's More says the text is the same, and Show as plain text goes back", async () => {
      const state = new HostState();
      twoDevices(state);
      // The conflict already chosen: one version.
      state.entries.push({ order: 6, id: "00000000-0000-4000-8000-00000000000c", device: "aXBhZC1vbmU", seq: 2, time: 1_700_000_000_010, kind: "canvas.region.state", payload: text("x squared is never below zero", ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"]), mine: false, sent: true });
      const { page, close } = await hostPage(browser, base, state, { viewport });
      const watch = watchPage(page);
      // The person's hand, kept on this device as My hand keeps it (the built-in hand stands in for a trained one).
      const { BUILTIN_HAND } = await import("../../../packages/handstil/src/index.ts");
      await page.addInitScript((copy) => localStorage.setItem("lara-hand", copy), JSON.stringify({ v: 1, hand: BUILTIN_HAND, progress: null, unsaved: false }));
      try {
        await page.goto(base + "/?page=sync-c&at=250,205,1");
        const dot = page.locator("#overlay .handle");
        await dot.first().waitFor();
        assert((await page.locator("#overlay .handle[data-conflict]").count()) === 0, "a chosen conflict still shows");
        await pressDot(page, "#overlay .handle");
        const card = page.locator("section.canvas-card:not([hidden])");
        // In my hand is in the one view switch on the section's frame (shown with its card), offered because a hand is stored here.
        await page.locator('#frame-switch [data-act="show-hand"]').click();
        await eventually("shown in the hand", async () => (await card.getAttribute("data-show")) === "hand");
        const why = card.locator(".shown-why");
        await why.waitFor({ state: "visible" });
        assert(((await why.textContent()) ?? "") === "Shown in your hand. The text is the same.", "the line: " + (await why.textContent()));
        await page.screenshot({ path: join(shots, name + "-why-shown-hand.png") });
        await toScheme(page, "dark");
        await page.screenshot({ path: join(shots, name + "-dark-why-shown-hand.png") });
        await toScheme(page, "light");
        await page.locator('#frame-switch [data-act="show-result"]').click();
        await eventually("shown as plain text", async () => (await card.getAttribute("data-show")) === "result");
        assert((await page.locator(".canvas-card:not([hidden]) .shown-why").count()) === 0, "the line stays once shown plainly");
        noErrors(watch, "why shown");
      } finally {
        await close();
      }
    });

    await suite.step("device explainers " + name + ": made with the Mac off it waits with one calm line; the Mac back, it is sent once and the line goes", async () => {
      const state = new HostState();
      state.reachable = false;
      const id = "device-mz1abc-" + (name === "ipad" ? "a1b2" : "c3d4");
      const record = { id, madeAt: 1_700_000_000_000, model: "a-device-model", question: "Why is a square never negative?", place: null, concepts: [], doc: { lara: "explainer", v: 1, title: "Squares are never negative", concepts: [], gist: "A number times itself keeps away from below zero.", steps: [{ idea: "Two negatives multiply to a positive." }, { idea: "Zero times zero is zero." }] } };
      state.kv.set("lara.device.explainers", JSON.stringify([record]));
      const { page, close } = await hostPage(browser, base, state, { viewport });
      const watch = watchPage(page);
      try {
        await page.goto(base + "/paj.html");
        await eventually("the waiting line", async () => ((await page.textContent("#mine-none")) ?? "") === "1 explainer waits for the Mac", 10_000);
        assert(await page.locator("#mine-none").isVisible(), "the waiting line is hidden");
        assert((await page.locator('#my-explainers [data-explainer="' + id + '"]').count()) === 1, "the device's explainer is not listed");
        assert((await sideways(page)) === 0, "the list scrolls sideways");
        await page.screenshot({ path: join(shots, name + "-device-explainer-waits.png") });
        await toScheme(page, "dark");
        await page.screenshot({ path: join(shots, name + "-dark-device-explainer-waits.png") });
        await measure(page, name + " dark explainers waiting", "#list-view", a11yLog);
        await toScheme(page, "light");
        // The Mac away is not an error of the page.
        watch.take();
        state.reachable = true;
        await page.reload();
        // Settled: the list drawn from the Mac's answer, after the sending.
        await eventually("the list from the Mac", async () => ((await page.textContent("#list-lede")) ?? "").startsWith("Made for you by the tutor"), 10_000);
        assert(!(await page.locator("#mine-none").isVisible()), "the waiting line stays once the Mac has it");
        const onMac = (await (await fetch(base + "/api/explainers")).json()) as { explainers: { id: string }[] };
        assert(onMac.explainers.filter((x) => x.id === id).length === 1, "the Mac does not hold it once: " + JSON.stringify(onMac.explainers.map((x) => x.id)));
        assert(JSON.parse(state.kv.get("lara.device.explainers") ?? "[]").length === 0, "the device still keeps it");
        assert((await page.locator('#my-explainers [data-explainer="' + id + '"]').count()) === 1, "it is not listed once: " + (await page.locator("#my-explainers [data-explainer]").count()));
        await page.screenshot({ path: join(shots, name + "-device-explainer-sent.png") });
        // Sent again (another tab, a retry): the Mac keeps one.
        const again = await fetch(base + "/api/explainers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, madeAt: record.madeAt, model: record.model, question: record.question, place: null, doc: record.doc }) });
        assert(again.status === 200 && ((await again.json()) as { already?: boolean }).already === true, "a second send was not answered as kept");
        noErrors(watch, "device explainers");
      } finally {
        await close();
        await fetch(base + "/api/explainers/" + id, { method: "DELETE" });
      }
    });
  }
}

// ---- proof practice ------------------------------------------------------------------------------

async function fill(data: string, files: Iterable<[string, string]>): Promise<void> {
  for (const [name, body] of files) {
    const path = join(data, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
}

export async function proofLeanSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  try {
    const files = builtCourse().files;
    const graph = courseGraph();
    graph.problems = [...graph.problems, { id: "p/proof-1", statement: [{ kind: "text", text: "Show that the square of every real number is at least zero." }], concepts: ["c/limit"], difficulty: 2, answer: { kind: "proof", value: [{ kind: "text", text: "Cases on the sign." }], check: { method: "person" } }, hints: [], solution: [] } as never];
    files.set("course-graph.json", JSON.stringify(graph, null, 2) + "\n");
    await fill(server.data, [...files].map(([n, t]) => ["course/" + n, t] as [string, string]));
    for (const [name, viewport] of SIZES) {
      await suite.step("proof practice " + name + ": a proof problem offers Check with Lean beside the claim, and the answer is said in Lean's own words", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        try {
          await page.goto(server.base + "/course.html#/problem/p%2Fproof-1");
          const box = page.getByLabel("Your claim");
          await box.waitFor();
          const check = page.locator('[data-act="check-lean"]');
          assert(((await check.textContent()) ?? "").trim() === "Check my claim", "the button says " + (await check.textContent()));
          assert((await page.locator(".work-note").count()) === 0, "the paper-only note shows beside the Lean box");
          await box.fill("for every real x, x^2 >= 0");
          await check.click();
          const line = page.locator(".proof-answer .proof-result");
          await eventually("the verdict line", async () => ((await line.textContent()) ?? "") !== "", 10_000);
          // Plain words in the line; the checker's true reason waits behind Details, opened on request.
          assert((await line.textContent()) === "Checking is not ready yet. Try again in a minute.", "the line: " + (await line.textContent()));
          const fontOf = (sel: string) => page.locator(sel).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
          assert((await fontOf(".proof-answer .proof-result")) <= 16.5, "the result line reads as a heading");
          await page.locator(".proof-answer details.why > summary", { hasText: "Details" }).click();
          await page.locator(".proof-answer details.why p", { hasText: "Not checked by Lean: the math service is not ready." }).waitFor();
          // The one thing it said is said once: no needs-the-Mac line in a plain browser.
          assert(!((await page.textContent("main")) ?? "").includes("This needs the Mac"), "the needs-the-Mac line shows in a browser");
          assert((await sideways(page)) === 0, "the page scrolls sideways");
          await page.screenshot({ path: join(shots, name + "-proof-lean.png"), fullPage: true });
          await toScheme(page, "dark");
          await page.screenshot({ path: join(shots, name + "-dark-proof-lean.png"), fullPage: true });
          await measure(page, name + " dark proof practice", ".proof-answer", a11yLog);
          await toScheme(page, "light");
          await checkKeyboard(page, "proof practice " + name);
          noErrors(watch, "proof practice");
        } finally {
          await ctx.close();
        }
      });
    }
  } finally {
    await server.stop();
  }
}

// ---- accessibility pass ----------------------------------------------------------------------------

/** Switches the colour scheme and waits until the page has settled in it: buttons fade their background, so a reading taken mid-fade measures neither scheme. */
async function toScheme(page: Page, scheme: "light" | "dark"): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  // Only fades end: an endless one (the saving dot's pulse while a change waits for the Mac) is not waited for.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity));
}

/** What the pass measured, a line a screen, printed at the end of a run. */
export const a11yLog: string[] = [];

/** One screen's measures: names, focus rings, target sizes on touch, and text contrast against what is under it. */
interface Audit {
  readonly controls: number;
  readonly unnamed: string[];
  readonly small: string[];
  readonly minContrast: number;
  readonly lowContrast: string[];
}

/** Runs in the page, over one part of it (or the whole page). */
function auditIn(scope: string | null): Audit {
  const root = (scope === null ? document.body : document.querySelector(scope)) ?? document.body;
  const shown = (e: Element): boolean => {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(e);
    if (s.visibility === "hidden" || s.display === "none" || e.closest("[hidden], [inert]")) return false;
    for (let d = e.closest("details"); d !== null; d = d.parentElement?.closest("details") ?? null) {
      if (d.open) continue;
      const summary = d.querySelector(":scope > summary");
      if (summary === null || !summary.contains(e)) return false;
    }
    return true;
  };
  const parse = (c: string): [number, number, number, number] | null => {
    let m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    m = /color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)/.exec(c);
    if (m) return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, m[4] === undefined ? 1 : Number(m[4])];
    return null;
  };
  const lum = ([r, g, b]: number[]): number => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const under = (e: Element): number[] => {
    const page = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    let layers: number[][] = [];
    for (let x: Element | null = e; x !== null; x = x.parentElement) {
      const c = parse(getComputedStyle(x).backgroundColor);
      if (c && c[3] > 0) {
        layers.push(c);
        if (c[3] >= 1) break;
      }
    }
    let out = (page[3] ?? 0) > 0 ? page.slice(0, 3) : [255, 255, 255];
    layers = layers.reverse();
    const opaque = (layers[0]?.[3] ?? 0) >= 1;
    if (opaque) out = layers[0]!.slice(0, 3);
    for (const l of layers.slice(opaque ? 1 : 0)) {
      const a = l[3] ?? 1;
      out = out.map((v, i) => v * (1 - a) + (l[i] ?? 0) * a);
    }
    return out;
  };
  const tag = (e: Element): string => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.getAttribute("data-act") ? '[data-act="' + e.getAttribute("data-act") + '"]' : "") + ' "' + (e.textContent ?? "").trim().slice(0, 30) + '"';
  const controls = [...root.querySelectorAll("a[href], button, input, select, textarea, summary, [role=button], [role=switch], [role=radio], [tabindex]:not([tabindex='-1'])")].filter(shown);
  const nameOf = (e: Element): string => {
    const l = e.getAttribute("aria-label");
    if (l) return l.trim();
    const by = e.getAttribute("aria-labelledby");
    if (by) return by.split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? "").join(" ").trim();
    const labels = (e as HTMLInputElement).labels;
    if (labels && labels.length > 0) return [...labels].map((x) => x.textContent ?? "").join(" ").trim();
    return (e.textContent ?? "").trim() || (e.getAttribute("title") ?? "").trim();
  };
  const unnamed = controls.filter((e) => nameOf(e) === "").map(tag);
  // A link inside a sentence is sized by its text (WCAG's inline exception); every other control is at least 44 by 44.
  const inline = (e: Element): boolean => e.tagName === "A" && getComputedStyle(e).display === "inline" && e.parentElement !== null && ["P", "LI", "SPAN"].includes(e.parentElement.tagName) && (e.parentElement.textContent ?? "").trim().length > (e.textContent ?? "").trim().length;
  const small = controls.filter((e) => !inline(e) && (e as HTMLInputElement).type !== "radio" && (e as HTMLInputElement).type !== "checkbox").filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width < 43.5 || r.height < 43.5;
  }).map((e) => { const r = e.getBoundingClientRect(); return tag(e) + " " + Math.round(r.width) + "x" + Math.round(r.height); });
  let minContrast = 21;
  const lowContrast: string[] = [];
  for (const e of root.querySelectorAll("*")) {
    if (!shown(e)) continue;
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
    if (!own) continue;
    const s = getComputedStyle(e);
    const fg = parse(s.color);
    if (fg === null) continue;
    const bg = under(e);
    const fgOn = fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i]! * (1 - fg[3]));
    const [a, b] = [lum(fgOn), lum(bg)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(s.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    minContrast = Math.min(minContrast, ratio);
    if (ratio < (large ? 3 : 4.5)) lowContrast.push(tag(e) + " " + ratio.toFixed(2) + ":1");
  }
  return { controls: controls.length, unnamed, small, minContrast: Math.round(minContrast * 100) / 100, lowContrast };
}

/** Tabs through the page and sees every focused control show a ring (an outline or a box-shadow). */
async function focusRings(page: Page, max = 60): Promise<string[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const missing: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Alt+Tab");
    const r = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (e === null || e === document.body) return null;
      const s = getComputedStyle(e);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1) || (s.boxShadow !== "none" && s.boxShadow !== "");
      return { ring, what: e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + ' "' + (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30) + '"' };
    });
    if (r === null) continue;
    if (!r.ring && !missing.includes(r.what)) missing.push(r.what);
  }
  return missing;
}

/** Every measure of one screen; logged, and failing on any miss. */
async function measure(page: Page, label: string, scope: string | null, log: string[]): Promise<void> {
  const a = await page.evaluate(auditIn, scope);
  const rings = await focusRings(page);
  log.push(label + ": " + a.controls + " controls, min contrast " + a.minContrast + ":1, unnamed " + a.unnamed.length + ", under 44 px " + a.small.length + ", no focus ring " + rings.length);
  assert(a.unnamed.length === 0, label + ": controls without a name: " + a.unnamed.join("; "));
  assert(a.small.length === 0, label + ": targets under 44 px: " + a.small.join("; "));
  assert(a.lowContrast.length === 0, label + ": text under the contrast line: " + a.lowContrast.join("; "));
  assert(rings.length === 0, label + ": focus shows no ring on: " + rings.join("; "));
}

export async function a11ySteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<string[]> {
  const log = a11yLog;
  const course = await courseServer();
  try {
    await fill(course.data, funTopicFiles());
    // An explainer to play, kept on the course's Mac the way a device sends one.
    const doc = { lara: "explainer", v: 1, title: "What a limit is", concepts: ["c/limit"], gist: "A limit is the value a function heads for.", steps: [{ idea: "Watch the values of $2x$ as $x$ comes close to 3.", scene: { kind: "graph", x: [0, 5], curves: [{ fn: "2x" }], points: [{ x: 3, label: "P" }] } }, { idea: "They head for 6.", math: "\\lim_{x \\to 3} 2x = 6" }] };
    const kept = await fetch(course.base + "/api/explainers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "device-a11y-0001", madeAt: 1_700_000_000_000, model: "m", question: null, place: { concept: "c/limit" }, doc }) });
    assert(kept.status === 200, "the explainer for the pass was not kept: " + kept.status);
    const screens: { name: string; base: string; path: string; ready: (p: Page) => Promise<void>; scope: string | null }[] = [
      { name: "explainer player", base: course.base, path: "/paj.html#x/device-a11y-0001", ready: async (p) => void (await p.locator(".paj-player svg").first().waitFor()), scope: null },
      { name: "By topic", base: course.base, path: "/course.html#/track/olympiad", ready: async (p) => {
        await p.locator(".units > details.unit-group").first().waitFor();
        await p.locator(".bar .menu-btn").click();
        await p.locator('#shell-menu [data-view="topics"]').click();
        await p.keyboard.press("Escape");
        await p.locator(".topics > details.more").first().waitFor();
      }, scope: null },
      { name: "problem groups", base: course.base, path: "/course.html#/concept/c%2Flimit", ready: async (p) => void (await p.locator("h1").first().waitFor()), scope: null },
      { name: "tutor side sheet", base, path: "/?page=a11y", ready: async (p) => {
        await p.locator("#ink").waitFor();
        await p.click(".menu-btn");
        await p.click("#agent-open");
        await p.locator("#note-tutor").waitFor({ state: "visible" });
      }, scope: "#note-tutor" },
      { name: "Settings: ro and When the Mac is off", base, path: "/settings.html", ready: async (p) => void (await p.locator("#zephium-sect").waitFor()), scope: null },
      { name: "My hand settings", base, path: "/hand.html#walk", ready: async (p) => {
        await p.locator("#walk:not([hidden])").waitFor();
        // Start over shows once something is written: one word of the walk.
        await writeAndNext(p);
        await p.click(".walk-close");
        await p.locator("#walk").waitFor({ state: "hidden" });
        await p.locator("details.more", { hasText: "Settings for your hand" }).locator("summary").click();
        await p.locator("#restart-all").waitFor();
      }, scope: null },
      { name: "My hand walk", base, path: "/hand.html#walk", ready: async (p) => void (await p.locator("#walk:not([hidden]) .walk-next").waitFor()), scope: null },
    ];
    for (const [size, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        for (const s of screens) {
          await suite.step("a11y " + size + " " + scheme + ": " + s.name, async () => {
            const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
            const page = await ctx.newPage();
            const watch = watchPage(page);
            try {
              await page.goto(s.base + s.path);
              await s.ready(page);
              await page.waitForLoadState("networkidle");
              await page.screenshot({ path: join(shots, size + "-" + scheme + "-a11y-" + s.name.replace(/[^a-z]+/gi, "-").toLowerCase() + ".png"), fullPage: true });
              await measure(page, size + " " + scheme + " " + s.name, s.scope, log);
              noErrors(watch, s.name);
            } finally {
              await ctx.close();
            }
          });
        }
      }
    }
    await suite.step("a11y: reduced motion is honoured by the player and the sheets", async () => {
      const ctx = await browser.newContext({ viewport: SIZES[1][1], hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      try {
        const moving = (sel: string) =>
          page.locator(sel).first().evaluate((e) => {
            const all = [e, ...e.querySelectorAll("*")];
            return all.flatMap((x) => {
              const s = getComputedStyle(x);
              const anim = s.animationName !== "none" && parseFloat(s.animationDuration) > 0.01;
              const move = s.transitionProperty.split(",").some((p) => /transform|top|left|right|bottom|all/.test(p)) && s.transitionDuration.split(",").some((d) => parseFloat(d) > 0.01);
              return anim || move ? [x.tagName.toLowerCase() + "." + (x.className || "").toString().slice(0, 30) + (anim ? " animation " + s.animationName : " transition " + s.transitionProperty)] : [];
            });
          });
        await page.goto(base + "/?page=a11y");
        await page.locator("#ink").waitFor();
        await page.click(".menu-btn");
        const menu = await moving("#shell-menu");
        await page.click("#agent-open");
        await page.locator("#note-tutor").waitFor({ state: "visible" });
        const sheet = await moving("#note-tutor");
        await page.goto(course.base + "/paj.html#x/device-a11y-0001");
        await page.locator(".paj-player svg").first().waitFor();
        const player = await moving(".paj-player");
        log.push("reduced motion: menu sheet " + menu.length + " moving, tutor sheet " + sheet.length + ", player " + player.length);
        assert(menu.length + sheet.length + player.length === 0, "moving with reduced motion: " + JSON.stringify({ menu, sheet, player }));
      } finally {
        await ctx.close();
      }
    });
  } finally {
    await fetch(course.base + "/api/explainers/device-a11y-0001", { method: "DELETE" }).catch(() => undefined);
    await course.stop();
  }
  return log;
}

/** Run alone: bun tests/browser/src/sync-and-a11y.ts [--shots <folder>] [--only sync|proof|a11y] */
if (import.meta.main) {
  const { webkit } = await import("playwright");
  const { Suite } = await import("./harness.ts");
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await shotsDir("lara-browser-shots-");
  const o = process.argv.indexOf("--only");
  const only = o >= 0 ? process.argv[o + 1] : undefined;
  await mkdir(shots, { recursive: true });
  const server = await startServer();
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    if (only === undefined || only === "sync") await syncConflictSteps(suite, browser, server.base, shots);
    if (only === undefined || only === "proof") await proofLeanSteps(suite, browser, shots);
    if (only === undefined || only === "a11y") await a11ySteps(suite, browser, server.base, shots);
    for (const line of a11yLog) console.log("measured " + line);
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
