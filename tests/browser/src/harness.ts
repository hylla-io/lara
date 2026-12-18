/**
 * A tiny runner for the browser suite: named steps whose failures are collected, and a watch on
 * each page that turns every console error, page error, failed request and error status into a
 * failure.
 */
import type { Page } from "playwright";

export interface Outcome {
  readonly name: string;
  readonly error?: string;
}

export class Suite {
  readonly outcomes: Outcome[] = [];

  async step(name: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
      this.outcomes.push({ name });
      console.log("ok   " + name);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.outcomes.push({ name, error });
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

/** Collects what went wrong on a page; take() empties it. */
export function watchPage(page: Page): { take(): string[] } {
  let found: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") found.push("console error: " + m.text());
  });
  page.on("pageerror", (e) => found.push("page error: " + e.message));
  page.on("requestfailed", (r) => found.push("request failed: " + r.method() + " " + r.url() + " " + (r.failure()?.errorText ?? "")));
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
