/**
 * A tiny runner for the browser suite: named steps whose failures are collected, and a watch on
 * each page that turns every console error, page error, failed request and error status into a
 * failure.
 */
import type { Page, Request } from "playwright";

export interface Outcome {
  readonly name: string;
  readonly error?: string;
  /** How long the step took, in milliseconds. */
  readonly ms?: number;
}

export class Suite {
  readonly outcomes: Outcome[] = [];

  async step(name: string, run: () => Promise<void>): Promise<void> {
    const t0 = performance.now();
    try {
      await run();
      await settleAll(name);
      this.outcomes.push({ name, ms: Math.round(performance.now() - t0) });
      console.log("ok   " + name);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await settleAll(name);
      this.outcomes.push({ name, error, ms: Math.round(performance.now() - t0) });
      console.log("FAIL " + name + "\n     " + error.split("\n").join("\n     "));
    }
  }

  get failed(): readonly Outcome[] {
    return this.outcomes.filter((o) => o.error !== undefined);
  }
}

export function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

/** Every page a watch is on and that is still open: a step ends only once each of them is quiet. */
const watched = new Set<Page>();

/** How long a step's end waits for a page to say it is quiet; past it the next step goes on (and its watch sees the rest). */
const SETTLE_MS = 5000;

/**
 * Waits until the page's own requests are answered, as far as the page says so: the shell's sync dot is not "saving"
 * (#app[data-sync]), the Library is not drawing or fetching previews (html[data-library-drawing]), and a notebook page's
 * first reads (its agent state, its explainers' counts) are answered (html[data-page-loading]). A step that left a
 * page mid-save would otherwise hand the next step a "request … cancelled" when that one navigates. A page that is
 * closed or navigating answers nothing and is left as it is.
 */
export async function settle(page: Page, ms = SETTLE_MS): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    if (page.isClosed()) return true;
    let quiet: boolean;
    try {
      quiet = await page.evaluate(() => document.getElementById("app")?.dataset.sync !== "saving" && !document.documentElement.hasAttribute("data-library-drawing") && !document.documentElement.hasAttribute("data-page-loading"));
    } catch {
      return true;
    }
    if (quiet) return true;
    if (Date.now() > until) return false;
    await Bun.sleep(25);
  }
}

async function settleAll(step: string): Promise<void> {
  const loud = await Promise.all([...watched].map(async (p) => ((await settle(p)) ? null : p.url())));
  for (const url of loud) if (url !== null) console.log("note " + step + ": " + url + " was still saving or drawing " + SETTLE_MS / 1000 + " s after the step");
}

/**
 * A watched page is never left with its own request in flight: its goto, reload and close first wait for settle (the
 * page's own marks: not saving, not drawing, not loading), so no step can hand the next one a "request … cancelled".
 * A step needs no wait of its own for that; it still asserts what it means to.
 */
const wrapped = new WeakMap<Page, Page["goto"]>();
/** The pages a wrapped goto, reload or close is leaving now. */
const leaving = new WeakSet<Page>();
function leaveOnlyQuiet(page: Page): void {
  if (wrapped.has(page)) return;
  wrapped.set(page, page.goto.bind(page));
  const p = page as unknown as Record<"goto" | "reload" | "close", (...a: unknown[]) => Promise<unknown>>;
  for (const name of ["goto", "reload", "close"] as const) {
    const real = p[name].bind(page);
    p[name] = async (...args: unknown[]) => {
      leaving.add(page);
      try {
        if (!(await settle(page))) console.log("note: " + page.url() + " was still busy " + SETTLE_MS / 1000 + " s before its " + name);
        return await real(...args);
      } finally {
        leaving.delete(page);
      }
    };
  }
}

/**
 * Leaves the page now, its own requests still out: only for a step whose point is leaving early (a delete still in
 * flight). Every other step leaves through page.goto, which waits for the quiet first.
 */
export function gotoWhileBusy(page: Page, url: string, options?: Parameters<Page["goto"]>[1]): ReturnType<Page["goto"]> {
  return (wrapped.get(page) ?? page.goto.bind(page))(url, options);
}

/**
 * The notebook's preview goes with keepalive when its timer runs out (thumbs-page.ts), which may be just after settle read
 * the page as quiet and before the next page begins. The browser delivers it all the same, and WebKit reports it
 * "cancelled" for the page that went. No wait before leaving closes that gap: the timer is the page's own.
 */
export const isLastSend = (method: string, url: string): boolean => method === "PUT" && new URL(url).pathname === "/api/library/thumb";

/**
 * Collects what went wrong on a page; take() empties it. A preview begun while the page was being left is not wrong
 * when "cancelled" (isLastSend); a step that needs it kept asks the server for it.
 */
export function watchPage(page: Page): { take(): string[] } {
  watched.add(page);
  leaveOnlyQuiet(page);
  page.on("close", () => watched.delete(page));
  let found: string[] = [];
  /** A navigation is asked for and the next page has not begun. */
  let going = false;
  const lastSends = new WeakSet<Request>();
  page.on("request", (r) => {
    if (r.isNavigationRequest()) going ||= r.frame() === page.mainFrame();
    else if ((going || leaving.has(page)) && isLastSend(r.method(), r.url())) lastSends.add(r);
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) going = false;
  });
  page.on("console", (m) => {
    if (m.type() === "error") found.push("console error: " + m.text());
  });
  page.on("pageerror", (e) => found.push("page error: " + e.message));
  page.on("requestfailed", (r) => {
    if (lastSends.has(r) && r.failure()?.errorText === "cancelled") return;
    found.push("request failed: " + r.method() + " " + r.url() + " " + (r.failure()?.errorText ?? ""));
  });
  page.on("response", (r) => {
    if (r.status() >= 400) found.push("error status: " + r.status() + " " + r.request().method() + " " + r.url());
  });
  return {
    take() {
      const out = found;
      found = [];
      return out;
    },
  };
}

/**
 * Counts the page's own requests that match, from now: how many it started, and how many are still in flight. A step
 * waits on it for a state ("asked twice, and answered") before it leaves a page whose last request has no mark on screen.
 */
export function countRequests(page: Page, match: (r: Request) => boolean): { started(): number; inFlight(): number; stop(): void } {
  let started = 0;
  let ended = 0;
  const on = (r: Request): void => {
    if (match(r)) started += 1;
  };
  const off = (r: Request): void => {
    if (match(r)) ended += 1;
  };
  page.on("request", on);
  page.on("requestfinished", off);
  page.on("requestfailed", off);
  return {
    started: () => started,
    inFlight: () => started - ended,
    stop() {
      page.off("request", on);
      page.off("requestfinished", off);
      page.off("requestfailed", off);
    },
  };
}

/** Throws with everything the watch saw, if it saw anything. */
export function noErrors(watch: { take(): string[] }, where: string): void {
  const seen = watch.take();
  assert(seen.length === 0, where + ":\n" + seen.join("\n"));
}

/** Polls a condition until it holds or the time runs out. */
export async function eventually(what: string, test: () => Promise<boolean>, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    if (await test()) return;
    if (Date.now() > until) throw new Error("timed out waiting: " + what);
    await Bun.sleep(50);
  }
}
