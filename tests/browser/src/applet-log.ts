/**
 * The notebook inside Zephium, where the host's log is the source of truth, without Zephium: a fake
 * window.appletHost is put in before the page's own scripts (as the door script does), with a log,
 * kv, blobs and sync status kept on the test's side, so they outlive a reload as the host's do. Its
 * request hands calls to lara-server, or fails with Zephium's words when the Mac is unreachable.
 *
 * Strokes written go into the host's log, never through /api/ops; a reload with the page's
 * IndexedDB wiped shows them from the log; with the Mac away, writing goes on and the menu says how
 * many changes wait for the Mac.
 */
import type { Browser, Page } from "playwright";
import { join } from "node:path";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { draw } from "./notebook.ts";
import { penLine } from "./strokes.ts";
import { MAC_OFF_HOST } from "../../../tutorials/world.ts";

const UNREACHABLE = "the applet's server cannot be reached; check that Tailscale is on";
const ANSWER_HEADERS = ["content-type", "location", "content-disposition"];

interface HostEntry {
  order: number;
  id: string;
  device: string;
  seq: number;
  time: number;
  kind: string;
  payload: unknown;
  mine: boolean;
  sent: boolean;
}

/** The host's side: what Zephium keeps on disk, here in the test. */
export class HostState {
  entries: HostEntry[] = [];
  kv = new Map<string, string>();
  blobs = new Map<string, string>();
  reachable = true;
  lastSync: number | null = null;
  /** How often the page asked for the status or a round. */
  statusAsked = 0;
  status() {
    this.statusAsked += 1;
    return {
      name: "lara",
      server: "https://mac.tail1.ts.net",
      pendingEntries: this.entries.filter((e) => e.mine && !e.sent).length,
      refusedEntries: 0,
      pendingBlobs: 0,
      lastSync: this.lastSync,
      lastError: this.reachable ? null : UNREACHABLE,
      cursor: "",
      syncing: false,
    };
  }
}

/** The fake host as page script; every member is one call to the test's side. */
const HOST_SCRIPT = `(() => {
  const call = (op, args) => window.__laraHost(op, args).then((r) => { if (r && r.error) throw new Error(r.error); return r ? r.value : undefined; });
  const b64 = (bytes) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  window.__rawApi = [];
  window.appletHost = Object.freeze({
    name: "zephium", version: 1,
    pencil: { model: "unknown", hover: false, squeeze: false, roll: false, haptics: false },
    pencilStream() {}, pencilFeedback() {}, inkSurface() {},
    request: (r) => call("request", { method: r.method, path: r.path, headers: r.headers || {}, body: typeof r.body === "string" ? r.body : "" }),
    log: Object.freeze({ append: (e) => call("append", e), since: (order, limit) => call("since", { after: order || 0, limit: limit || 200 }) }),
    blobs: Object.freeze({ put: async (d) => call("blobPut", { data: b64(d instanceof Uint8Array ? d : new Uint8Array(d)) }), get: async (hash) => { const r = await call("blobGet", { hash }); return r === null ? null : unb64(r); } }),
    kv: Object.freeze({ get: (key) => call("kvGet", { key }), set: (key, value) => call("kvSet", { key, value }), delete: (key) => call("kvDelete", { key }) }),
    sync: Object.freeze({
      status: () => call("status", {}),
      now: async () => { const s = await call("now", {}); dispatchEvent(new CustomEvent("applet-sync", { detail: Object.assign({}, s, { pulled: 0 }) })); return s; },
    }),
  });
})();`;

export async function hostPage(
  browser: Browser,
  base: string,
  state: HostState,
  look: { viewport?: { width: number; height: number }; colorScheme?: "light" | "dark"; reducedMotion?: "reduce" | "no-preference" } = {},
): Promise<{ page: Page; close: () => Promise<void>; raw: string[] }> {
  const ctx = await browser.newContext({ viewport: look.viewport ?? { width: 1024, height: 1366 }, hasTouch: true, deviceScaleFactor: 2, colorScheme: look.colorScheme ?? "light", ...(look.reducedMotion ? { reducedMotion: look.reducedMotion } : {}) });
  const page = await ctx.newPage();
  const raw: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) raw.push(r.method() + " " + r.url());
  });
  await page.exposeFunction("__laraHost", async (op: string, a: Record<string, unknown>) => {
    try {
      switch (op) {
        case "append": {
          const id = String(a.id);
          const had = state.entries.find((e) => e.id === id);
          const e = had ?? { order: state.entries.length + 1, id, device: "dGhpcy1pcy1hLWRldmljZQ", seq: state.entries.filter((x) => x.mine).length + 1, time: Date.now(), kind: String(a.kind), payload: a.payload, mine: true, sent: false };
          if (!had) state.entries.push(e);
          return { value: { order: e.order, id: e.id, device: e.device, seq: e.seq, time: e.time } };
        }
        case "since": {
          const after = Number(a.after);
          const limit = Math.min(500, Math.max(1, Number(a.limit)));
          const out = state.entries.filter((e) => e.order > after).slice(0, limit);
          return { value: { entries: out, last: out.at(-1)?.order ?? after, more: state.entries.filter((e) => e.order > after).length > out.length } };
        }
        case "kvGet":
          return { value: state.kv.has(String(a.key)) ? JSON.parse(state.kv.get(String(a.key))!) : null };
        case "kvSet":
          state.kv.set(String(a.key), JSON.stringify(a.value));
          return { value: undefined };
        case "kvDelete":
          return { value: state.kv.delete(String(a.key)) };
        case "blobPut": {
          const bytes = Uint8Array.from(atob(String(a.data)), (c) => c.charCodeAt(0));
          const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
          state.blobs.set(hash, String(a.data));
          return { value: { hash, size: bytes.length } };
        }
        case "blobGet":
          return { value: state.blobs.get(String(a.hash)) ?? null };
        case "status":
          return { value: state.status() };
        case "now":
          if (state.reachable) {
            for (const e of state.entries) e.sent = true;
            state.lastSync = Date.now();
          }
          return { value: state.status() };
        case "request": {
          if (!state.reachable) return { error: UNREACHABLE };
          const method = String(a.method);
          const res = await fetch(base + String(a.path), { method, headers: a.headers as Record<string, string>, ...(method === "GET" || method === "HEAD" ? {} : { body: String(a.body ?? "") }) });
          const headers: Record<string, string> = {};
          for (const n of ANSWER_HEADERS) {
            const v = res.headers.get(n);
            if (v !== null) headers[n] = v;
          }
          return { value: { status: res.status, headers, body: await res.text() } };
        }
      }
      return { error: "bad arguments: unknown op " + op };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });
  await page.addInitScript(HOST_SCRIPT);
  return { page, close: () => ctx.close(), raw };
}

async function drawnCount(page: Page): Promise<number> {
  const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
  const m = /Canvas, (\d+) stroke/.exec(label);
  return m ? Number(m[1]) : -1;
}

const syncText = async (page: Page): Promise<string> => ((await page.textContent("#shell-menu .menu-sync")) ?? "").toLowerCase();
const strokeEntries = (state: HostState, page: string) => state.entries.filter((e) => e.kind === "stroke.add" && (e.payload as { page?: string }).page === page);

/** Wipes the page's IndexedDB from a same-origin page that runs no page script, so no connection holds it open. */
async function wipeIndexedDb(page: Page, base: string): Promise<void> {
  // A blank page of the same origin, served by the test: none of the page's scripts holds the databases open.
  await page.route(base + "/__blank.html", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await page.goto(base + "/__blank.html");
  await page.unroute(base + "/__blank.html");
  await page.evaluate(
    () =>
      Promise.all(
        ["lara-applet-board", "lara-canvas"].map(
          (name) =>
            new Promise<void>((resolve, reject) => {
              const r = indexedDB.deleteDatabase(name);
              r.onsuccess = () => resolve();
              r.onerror = () => reject(r.error);
              r.onblocked = () => reject(new Error("blocked: " + name));
            }),
        ),
      ).then(() => undefined),
  );
}

export async function appletLogSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  await suite.step("inside Zephium: strokes go into the host's log, and a reload with IndexedDB wiped shows them from the log", async () => {
    const state = new HostState();
    const { page, close, raw } = await hostPage(browser, base, state);
    const watch = watchPage(page);
    await page.goto(base + "/?page=applet-a");
    await page.locator("#ink").waitFor();
    for (let i = 0; i < 3; i++) await draw(page, penLine([100, 200 + i * 80], [420, 210 + i * 80]));
    await eventually("three strokes on the page", async () => (await drawnCount(page)) === 3);
    await eventually("three stroke.add entries in the host's log", async () => strokeEntries(state, "applet-a").length === 3);
    assert(!state.entries.some((e) => !/^[a-z][a-z0-9._-]{0,63}$/.test(e.kind) || !/^[0-9a-f-]{36}$/.test(e.id)), "an entry kind or id is not one Zephium takes");
    assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
    await wipeIndexedDb(page, base);
    await page.goto(base + "/?page=applet-a");
    await page.locator("#ink").waitFor();
    await eventually("three strokes after a reload with IndexedDB wiped", async () => (await drawnCount(page)) === 3);
    assert(strokeEntries(state, "applet-a").length === 3, "the reload wrote the strokes again");
    await page.screenshot({ path: join(shots, "applet-log-reloaded.png") });
    noErrors(watch, "strokes in the host's log");
    await close();
  });

  await suite.step("inside Zephium with the Mac unreachable: writing still works and the menu says how many changes wait for the Mac", async () => {
    const state = new HostState();
    state.reachable = false;
    const { page, close, raw } = await hostPage(browser, base, state);
    const watch = watchPage(page);
    // Every line the page shows over the paper, as it shows it.
    await page.addInitScript(() => {
      const said: string[] = [];
      (window as unknown as { __said: string[] }).__said = said;
      addEventListener("DOMContentLoaded", () => {
        new MutationObserver(() => {
          for (const e of document.querySelectorAll<HTMLElement>("#applet-note, #message")) if (!e.hidden && (e.textContent ?? "") !== "") said.push(e.textContent ?? "");
        }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
      });
    });
    await page.goto(base + "/?page=applet-b");
    await page.locator("#ink").waitFor();
    // Nothing pulled and the Mac away: the notebook works here, so opening it says nothing of the Mac (only an action
    // that needs the Mac does); the line that the notebook is coming goes once the host says the Mac is away.
    await eventually("the host asked how the Mac is", async () => state.statusAsked > 0);
    await eventually("the page's first reads answered", async () => (await page.getAttribute("html", "data-page-loading")) === null);
    await eventually("no line over the paper on first open", async () => await page.locator("#applet-note").isHidden());
    const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
    assert(!said.some((s) => s.includes("This needs the Mac")), "opening the notebook said it needs the Mac: " + JSON.stringify(said));
    await draw(page, penLine([100, 300], [420, 320]));
    await draw(page, penLine([100, 400], [420, 420]));
    await eventually("two strokes on the page", async () => (await drawnCount(page)) === 2);
    await eventually("two entries in the host's log", async () => strokeEntries(state, "applet-b").length === 2);
    await page.click(".menu-btn");
    await page.locator("#shell-menu").waitFor({ state: "visible" });
    await eventually("the menu says the changes wait for the Mac", async () => (await syncText(page)).includes("2 changes wait for the mac"));
    const saidSince = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
    assert(!saidSince.some((s) => s.includes("This needs the Mac")), "writing with the Mac away said it needs the Mac: " + JSON.stringify(saidSince));
    await page.screenshot({ path: join(shots, "applet-log-mac-away.png") });
    await page.keyboard.press("Escape");
    assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
    // What failed on purpose (the Mac away) is not an error of the page.
    watch.take();
    // The Mac back: a round sends them, and the words say all saved.
    state.reachable = true;
    await page.evaluate(() => (window as unknown as { appletHost: { sync: { now(): Promise<unknown> } } }).appletHost.sync.now());
    await page.click(".menu-btn");
    await eventually("all saved once the Mac has them", async () => (await syncText(page)) === "all saved");
    await page.keyboard.press("Escape");
    noErrors(watch, "Mac away");
    await close();
  });

  await suite.step("inside ro with the Mac off (the tutorials' host): opening a notebook page says nothing of the Mac; the notebook works", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 });
    await ctx.addInitScript(MAC_OFF_HOST);
    await ctx.addInitScript(() => {
      const said: string[] = [];
      (window as unknown as { __said: string[] }).__said = said;
      addEventListener("DOMContentLoaded", () => {
        new MutationObserver(() => {
          for (const e of document.querySelectorAll<HTMLElement>("#applet-note, #message")) if (!e.hidden && (e.textContent ?? "") !== "") said.push(e.textContent ?? "");
        }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
      });
    });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    try {
      await page.goto(base + "/?page=mac-off&in-ro");
      await page.locator("#ink").waitFor();
      await eventually("the page's first reads answered", async () => (await page.getAttribute("html", "data-page-loading")) === null);
      await draw(page, penLine([100, 300], [420, 320]));
      await eventually("the stroke drawn", async () => (await drawnCount(page)) === 1);
      // A round after the stroke: the host's status says the Mac is away by now.
      await page.evaluate(() => (window as unknown as { appletHost: { sync: { now(): Promise<unknown> } } }).appletHost.sync.now());
      await eventually("the page's reads answered again", async () => (await page.getAttribute("html", "data-page-loading")) === null);
      const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
      assert(!said.some((s) => s.includes("This needs the Mac")), "opening the notebook with the Mac off said it needs the Mac: " + JSON.stringify(said));
      assert(await page.locator("#applet-note").isHidden(), "a line over the paper: " + (await page.textContent("#applet-note")));
      await page.screenshot({ path: join(shots, "applet-log-mac-off-open.png") });
      // What failed on purpose (the Mac away) is not an error of the page.
      watch.take();
    } finally {
      await ctx.close();
    }
  });
}
