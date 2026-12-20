/**
 * Settings as a person meets it, at iPad (1180x820) and phone (390x844), light and dark, on the models server of
 * models.ts (nothing leaves this Mac): what a demanding look at the page would catch, as checks.
 * - Start high: each job one closed row, its model and price said once; spend only where it is above zero.
 * - One section-label style and one gap; a label inside a section is a quiet sub-label.
 * - No raw ids, slugs, key names, test names or "$0.0000" on screen; option labels are model names only.
 * - Exactly one primary button; every control 44 px and named; text contrast at least 4.5:1.
 * - Opened, a row says nothing twice; routes, providers and Test wait under one Details.
 * - Test says one line that never contradicts itself; each attempt waits closed.
 * - Storage shows each choice's value, and with the Mac not answering turns its choices off and says why.
 */
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { startModelsServer } from "./models.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const THEMES = ["light", "dark"] as const;

/** What must never be on screen: a model slug ("qwen/qwen3.8-27b"), a key's name, a test fixture's name, four zero places. */
export const RAW = [/\b[a-z][a-z0-9-]*\/[a-z0-9][a-z0-9.:_-]*\b/i, /\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/, /\bfake-/i, /\$0\.0000/, /\$0\.00\d/, /\bopenrouter:/i];

/** The raw words found in a text, each with a little around it. */
export function rawIn(text: string): string[] {
  const out: string[] = [];
  for (const re of RAW) {
    const m = re.exec(text);
    if (m) out.push(JSON.stringify(text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30)));
  }
  return out;
}

/** The visible text of a part of the page; a select says only its chosen option, as it shows. */
export async function shownText(page: Page, scope: string): Promise<string> {
  return page.locator(scope).first().evaluate((root) => {
    const copy = root.cloneNode(true) as HTMLElement;
    const live = [...root.querySelectorAll("select")];
    copy.querySelectorAll("select").forEach((s, i) => s.replaceWith(document.createTextNode(live[i]?.selectedOptions[0]?.textContent ?? "")));
    // Off-screen copies are not seen: closed details and hidden nodes are dropped by innerText of the live root,
    // so the copy is laid out in the page for a moment to read its innerText the same way.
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

/** Each visible control (button, summary, select, input, link-button) with no name or under 44 by 44 px. */
export async function badTargets(page: Page, scope: string): Promise<string[]> {
  return page.locator(scope).first().evaluate((root) => {
    const out: string[] = [];
    for (const n of root.querySelectorAll<HTMLElement>("button, select, input, summary, a.btn")) {
      if (n.offsetParent === null || n.getClientRects().length === 0) continue;
      // Inside a closed details only its summary shows.
      const shut = n.closest("details:not([open])");
      if (shut !== null && !(n.tagName === "SUMMARY" && n.parentElement === shut)) continue;
      const label = n.getAttribute("aria-label") ?? (n.id ? document.querySelector("label[for='" + n.id + "']")?.textContent : null) ?? (n.getAttribute("aria-labelledby") ? document.getElementById(n.getAttribute("aria-labelledby")!.split(" ")[0]!)?.textContent : null) ?? n.textContent ?? "";
      if (label.trim() === "") out.push("no name: " + n.outerHTML.slice(0, 90));
      const box = (n instanceof HTMLInputElement && (n.type === "radio" || n.type === "checkbox") ? (n.closest("li") as HTMLElement) ?? n : n).getBoundingClientRect();
      if (box.height < 44 || (box.width < 44 && !(n instanceof HTMLInputElement && n.type === "range"))) out.push("small " + Math.round(box.width) + "x" + Math.round(box.height) + ": " + (label.trim().slice(0, 40) || n.tagName));
    }
    return out;
  });
}

/** Each visible text whose colour on its background is under 4.5:1. */
export async function lowContrast(page: Page, scope: string): Promise<string[]> {
  return page.locator(scope).first().evaluate((root) => {
    const rgb = (c: string): [number, number, number, number] | null => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (!m) return null;
      const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
      return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
    };
    const bgOf = (n: Element | null): number[] => {
      for (let e = n; e !== null; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c !== null && c[3] > 0.9) return c;
      }
      return rgb(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1];
    };
    const out: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let t = walker.nextNode(); t !== null; t = walker.nextNode()) {
      const e = t.parentElement;
      if (e === null || seen.has(e) || (t.textContent ?? "").trim() === "" || e.getClientRects().length === 0 || e.closest("[hidden],details:not([open])>*:not(summary)") !== null) continue;
      const shut = e.closest("details:not([open])");
      if (shut !== null && e.closest("summary")?.parentElement !== shut) continue;
      seen.add(e);
      const s = getComputedStyle(e);
      if (s.visibility === "hidden" || Number(s.opacity) < 0.5) continue;
      const fg = rgb(s.color);
      if (fg === null) continue;
      // A disabled control says so by fading; its words are not asked to pass.
      if (e.closest(":disabled, [aria-disabled=true]") !== null) continue;
      const a = lum(fg), b = lum(bgOf(e));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) out.push(ratio.toFixed(2) + ": " + (t.textContent ?? "").trim().slice(0, 50));
    }
    return out;
  });
}

const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
const summaryOf = (page: Page, job: string) => page.locator("#m-" + job + "-d > summary");

export async function settingsLookSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startModelsServer();
  const contexts: BrowserContext[] = [];
  const open = async (viewport: { width: number; height: number }, colorScheme: "light" | "dark") => {
    const ctx = await browser.newContext({ viewport, colorScheme, hasTouch: true, deviceScaleFactor: 2 });
    contexts.push(ctx);
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await page.goto(server.base + "/settings.html");
    await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8);
    await page.locator("#speech-listeners").waitFor();
    await page.locator("#facts:not([hidden])").waitFor();
    return { page, watch };
  };
  try {
    for (const [size, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("settings look " + size + " " + theme + ": start high, one label style and gap, no raw ids, one primary, 44 px, contrast", async () => {
          await server.reset();
          const { page, watch } = await open(viewport, theme);
          // Spent today, at the top: a sum under a cent says so.
          assert(((await page.textContent("#spend-spent")) ?? "") === "Under a cent", "the spend at the top: " + (await page.textContent("#spend-spent")));
          // Each job: its model and price once; spend only above zero.
          const read = (await summaryOf(page, "read").textContent()) ?? "";
          assert(read.includes("Qwen 3.8 27B · price not known") && read.includes("Spent this month: under a cent") && !read.includes("Today") && !read.includes("On your Mac"), "the reading row: " + read);
          const tutor = (await summaryOf(page, "tutor").textContent()) ?? "";
          assert(tutor.includes("Opus · on your Claude plan") && tutor.includes("Spent this month: $0.04 at list price, on your Claude plan"), "the tutor row: " + tutor);
          const explainer = (await summaryOf(page, "explainer").textContent()) ?? "";
          assert(!explainer.includes("Spent") && !explainer.includes("nothing yet") && explainer.includes("same as the tutor"), "the explainers row: " + explainer);
          assert((await page.locator("#models-list").innerText()).match(/nothing yet/g) === null, "a nothing-yet line at rest");
          // One label style: every section label the same font; no section label inside a section.
          const fonts = await page.locator("main h2.sect-h").evaluateAll((hs) => [...new Set(hs.filter((h) => h.getClientRects().length > 0).map((h) => { const s = getComputedStyle(h); return s.fontFamily + "|" + s.fontSize + "|" + s.letterSpacing + "|" + s.textTransform; }))]);
          assert(fonts.length === 1, "section labels in more than one style: " + fonts.join(" / "));
          assert((await page.locator("main legend.sect-h").count()) === 0, "a section-style label inside a section");
          // One gap under each top-level section.
          const gaps = await page.locator("main > .sect, main > div > .sect").evaluateAll((ss) => [...new Set(ss.filter((s) => s.getClientRects().length > 0).map((s) => getComputedStyle(s).marginBottom))]);
          assert(gaps.length === 1, "the sections' gaps: " + gaps.join(", "));
          // No raw ids on screen.
          const text = await shownText(page, "main");
          const raw = rawIn(text);
          assert(raw.length === 0, "raw words on Settings: " + raw.join(" | "));
          // One primary.
          const primaries = await page.locator("main .btn.primary:visible").count();
          assert(primaries === 1, "primary buttons on Settings: " + primaries);
          // The closed parts too, opened: Speech's More and Advanced.
          for (const d of ["#speech-more", "#advanced"]) await page.locator(d + " > summary").click();
          const small = await badTargets(page, "main");
          assert(small.length === 0, "controls:\n" + small.join("\n"));
          const dim = await lowContrast(page, "main");
          assert(dim.length === 0, "low contrast:\n" + dim.join("\n"));
          for (const d of ["#speech-more", "#advanced"]) await page.locator(d + " > summary").click();
          await page.locator("h1").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-top.png") });
          await page.locator("#models-sect").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-models.png") });

          // Opened: the model is the list, the price the line under it; said once.
          await summaryOf(page, "read").click();
          await page.locator("#m-read-model").waitFor();
          const options = await page.locator("#m-read-model option").allTextContents();
          assert(options.every((o) => !/[—$]|per million|price/i.test(o)), "an option says more than the model's name: " + options.join(" | "));
          const row = await shownText(page, "#m-read");
          assert(row.split("Qwen 3.8 27B").length === 2, "the model is said more than once: " + row);
          assert(row.split(/price not known/i).length === 2, "the price is said more than once: " + row);
          assert(!(await page.locator("#m-read-route-openrouter").isVisible()) && !(await page.locator("#m-read-test").isVisible()), "routes or Test show before Details is opened");
          const sel = await page.locator("#m-read-model").boundingBox();
          assert(sel !== null && sel.x >= 0 && sel.x + sel.width <= viewport.width, "the model list is cut off: " + JSON.stringify(sel));
          await page.locator("#m-read-d").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-reading-open.png") });
          await page.locator("#m-read-more > summary").click();
          await page.locator("#m-read-route-openrouter").waitFor();
          const more = await shownText(page, "#m-read");
          assert(rawIn(more).length === 0, "raw words in Details: " + rawIn(more).join(" | "));
          const small2 = await badTargets(page, "#m-read");
          assert(small2.length === 0, "controls in Details:\n" + small2.join("\n"));
          const dim2 = await lowContrast(page, "#m-read");
          assert(dim2.length === 0, "low contrast in Details:\n" + dim2.join("\n"));
          await page.locator("#m-read-more").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-reading-details.png") });

          // Speech: its choices under quiet sub-labels; who listens and its price are said in Models, not again here.
          assert((await page.locator("#speech-sect legend.more-h").count()) === 2 && (await page.locator("#speech-hour, #speech-today").count()) === 0, "Speech repeats Models or labels like a section");
          const speech = await shownText(page, "#speech-sect");
          assert(rawIn(speech).length === 0 && !/\$0\.00\d\d/.test(speech), "Speech's words: " + speech.slice(0, 300));
          await page.locator("#speech-sect").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-speech.png") });

          // Storage: each choice shows its value; the value never sits on its label.
          await page.locator("#ink-cap-value").waitFor();
          const value = (await page.locator("#ink-cap-value").textContent()) ?? "";
          assert(/^(\d+ (MB|GB)|No limit)$/.test(value), "Keep at most shows " + value);
          const [lab, val] = await Promise.all([page.locator("label[for=ink-cap] b").boundingBox(), page.locator("#ink-cap-value").boundingBox()]);
          assert(lab !== null && val !== null && (lab.x + lab.width <= val.x || val.y >= lab.y + lab.height), "the value sits on its label");
          await page.locator("#storage-sect").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-storage.png") });
          noErrors(watch, "settings look " + size + " " + theme);
        });
      }

      await suite.step("settings look " + size + ": with the Mac not answering, Storage's choices are off with one reason, and still show their value", async () => {
        const { page, watch } = await open(viewport, "light");
        await page.route(/\/api\/(settings|storage)(\?|$)/, (r) => r.abort());
        await page.reload();
        await eventually("the choices turned off", async () => (await page.locator("#ink-original").isDisabled()) && (await page.locator("#ink-cap").isDisabled()));
        assert(((await page.locator("#storage-away").textContent()) ?? "") === "Lära on your Mac is not answering, so these cannot change now.", "the reason: " + (await page.locator("#storage-away").textContent()));
        assert(/^(\d+ (MB|GB)|No limit)$/.test((await page.locator("#ink-cap-value").textContent()) ?? ""), "no value beside the slider");
        assert((await page.inputValue("#ink-original")) === "30d", "the turned-off choice shows another value: " + (await page.inputValue("#ink-original")));
        await page.locator("#storage-sect").scrollIntoViewIfNeeded();
        await still(page);
        await page.screenshot({ path: join(shots, "settings-" + size + "-storage-mac-off.png") });
        // The two refused requests are this step's own doing; anything else is an error.
        const left = watch.take().filter((m) => !/\/api\/(settings|storage)\b/.test(m));
        assert(left.length === 0, "errors: " + left.join("\n"));
      });
    }
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await server.stop();
  }

  // The Test: one line, never at odds with itself; each attempt closed below. Straight to Anthropic, on a fake endpoint.
  const direct = await startModelsServer({ direct: true });
  try {
    for (const [size, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("settings look " + size + " " + theme + ": Test says one plain line, the attempts wait closed", async () => {
          await direct.reset();
          const ctx = await browser.newContext({ viewport, colorScheme: theme, hasTouch: true, deviceScaleFactor: 2 });
          contexts.push(ctx);
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.goto(direct.base + "/settings.html");
          await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8);
          await summaryOf(page, "read").click();
          await page.locator("#m-read-more > summary").click();
          await page.locator("#m-read-route-anthropic").check();
          await eventually("reading straight to Anthropic", async () => (await direct.job("read")).route === "anthropic");
          await page.locator("#m-read-test").click();
          await eventually("the test's line", async () => /^(Works: read the test picture|Could not read it: )/.test((await page.locator("#m-read-test-said").textContent()) ?? ""));
          const line = (await page.locator("#m-read-test-said").textContent()) ?? "";
          assert(!/\$0\.0000|tokens/.test(line) && line.split(".").filter((s) => s.trim() !== "").length <= 2, "the test's line: " + line);
          if (line.startsWith("Works")) assert(/ in (under 1 s|\d+\.\d s), (under a cent|free|\$\d+\.\d\d)\.$/.test(line), "the test's line: " + line);
          assert(!(await page.locator("#m-read-test-attempts").evaluate((d: HTMLDetailsElement) => d.open)) && (await page.locator("#m-read-test-attempts").isVisible()), "the attempts are not one closed list");
          assert(!(await page.locator("#m-read-test-steps").isVisible()), "the attempts show before they are asked for");
          const row = await shownText(page, "#m-read");
          assert(rawIn(row).length === 0, "raw words after Test: " + rawIn(row).join(" | "));
          await page.locator("#m-read-test").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "settings-" + size + "-" + theme + "-test.png") });
          noErrors(watch, "settings test " + size + " " + theme);
        });
      }
    }
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await direct.stop();
  }
}
