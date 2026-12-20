import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";

import { join } from "node:path";
import { acquireLock, type LockOptions, withLock } from "./lock.ts";

afterAll(removeTempDirs);

const lockIn = async () => join(await tempDir("rost-lock-"), "x.lock");

/** A clock the test moves by hand, and a sleep that runs a step each time a holder has to wait. */
function edges(startMs = Date.parse("2026-12-18T12:00:00.000Z")) {
  const state = { now: startMs, sleeps: 0, onSleep: (): void => {} };
  const options: LockOptions = {
    clock: () => new Date(state.now),
    sleep: async () => {
      state.sleeps += 1;
      state.onSleep();
    },
    pid: 4242,
    staleMs: 10_000,
  };
  return { state, options };
}

test("the lock file holds the holder's pid and time, and is gone after release", async () => {
  const path = await lockIn();
  const { options } = edges();
  const release = await acquireLock(path, options);
  const holder = JSON.parse(await readFile(path, "utf8")) as { pid: number; at: string };
  expect(holder.pid).toBe(4242);
  expect(holder.at).toBe("2026-12-18T12:00:00.000Z");
  expect((await readdir(join(path, ".."))).length).toBe(1);
  await release();
  expect(await readdir(join(path, ".."))).toEqual([]);
});

test("a second holder waits until the first releases", async () => {
  const path = await lockIn();
  const { state, options } = edges();
  const order: string[] = [];
  const first = await acquireLock(path, options);
  let waited = 0;
  state.onSleep = () => {
    waited += 1;
    if (waited === 3) {
      order.push("first releases");
      void first();
    }
  };
  await withLock(path, options, async () => {
    order.push("second holds");
  });
  expect(order).toEqual(["first releases", "second holds"]);
  expect(state.sleeps).toBeGreaterThanOrEqual(3);
});

test("a lock older than the stale bound is broken; a fresh one is not", async () => {
  const path = await lockIn();
  const { state, options } = edges();
  await writeFile(path, JSON.stringify({ pid: 1, at: new Date(state.now - 9_000).toISOString(), token: "old" }));
  // Fresh for one more second: the holder waits, then the clock passes the bound.
  state.onSleep = () => {
    state.now += 600;
  };
  const release = await acquireLock(path, options);
  expect(state.sleeps).toBe(2);
  expect((JSON.parse(await readFile(path, "utf8")) as { token: string }).token).not.toBe("old");
  await release();
});

test("a lock file that never becomes readable is broken after the bound", async () => {
  const path = await lockIn();
  const { state, options } = edges();
  await writeFile(path, "{");
  state.onSleep = () => {
    state.now += 4_000;
  };
  const release = await acquireLock(path, options);
  expect(state.sleeps).toBe(3);
  await release();
  expect(await readdir(join(path, ".."))).toEqual([]);
});

test("the lock is released in finally when the work throws", async () => {
  const path = await lockIn();
  const { options } = edges();
  await expect(withLock(path, options, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  expect(await readdir(join(path, ".."))).toEqual([]);
});

test("a release after a stale break leaves the new holder's lock alone", async () => {
  const path = await lockIn();
  const { state, options } = edges();
  const slow = await acquireLock(path, options);
  state.now += 11_000;
  const taker = await acquireLock(path, options);
  await slow();
  const left = JSON.parse(await readFile(path, "utf8")) as { at: string };
  expect(left.at).toBe(new Date(state.now).toISOString());
  await taker();
  expect(await readdir(join(path, ".."))).toEqual([]);
});

test("a folder that cannot hold the lock is an error, not a wait", async () => {
  const dir = await tempDir("rost-lock-");
  await writeFile(join(dir, "file"), "x");
  const { state, options } = edges();
  await expect(acquireLock(join(dir, "file", "x.lock"), options)).rejects.toThrow();
  expect(state.sleeps).toBe(0);
});
