import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";

import { join } from "node:path";
import { CapError, createSpendingCap, readLedger } from "./budget.ts";
import type { FetchLike } from "./edges.ts";
import { createVoiceEngine } from "./engine.ts";
import { audioResponse, envWith, fakeMacRunner, fixedClock } from "./testing/fakes.ts";
import type { PaidSpeaker } from "./types.ts";

afterAll(removeTempDirs);

/**
 * Two programs over one data folder, played by two engine instances in one test process: each has its own
 * in-process state, so only the files they share can keep them from passing the cap or paying twice.
 */

/** A fetch whose replies wait until the test opens the gate; it counts what it was asked, and says when first asked. */
function gatedFetch(gate: Promise<void>): FetchLike & { calls: number; asked: Promise<void> } {
  let asked: () => void = () => {};
  const f = Object.assign(
    async (): Promise<Response> => {
      f.calls += 1;
      asked();
      await gate;
      return audioResponse();
    },
    { calls: 0, asked: new Promise<void>((r) => (asked = r)) },
  );
  return f;
}

function opener() {
  let open: () => void = () => {};
  const gate = new Promise<void>((r) => (open = r));
  return { gate, open: () => open() };
}

const VOICE = "openrouter:hexgrad/kokoro-82m:af_heart";

async function twoEngines(capUsd?: number) {
  const dir = await tempDir("rost-shared-");
  const { gate, open } = opener();
  let waits = 0;
  // A program that has to wait for the other opens the other's reply, so the turn-taking is forced, not timed.
  const sleep = async () => {
    waits += 1;
    open();
  };
  const make = async (pid: number) => {
    const fetch = gatedFetch(gate);
    const engine = await createVoiceEngine({
      macVoices: true,
      run: fakeMacRunner(),
      fetch,
      env: envWith({ OPENROUTER_API_KEY: "k" }),
      clock: fixedClock,
      dir,
      runId: `p${pid}`,
      sleep,
      pid,
      ...(capUsd === undefined ? {} : { capUsd }),
    });
    return { engine, fetch };
  };
  const a = await make(1001);
  const b = await make(1002);
  return { dir, a, b, open, waits: () => waits };
}

test("two programs asking for one clip at once pay once: the second waits and reads the first one's clip", async () => {
  const { dir, a, b, open, waits } = await twoEngines();
  const first = a.engine.speak(VOICE, "Hello there.");
  // Let the first program reach its paid call before the second asks.
  await a.fetch.asked;
  const second = b.engine.speak(VOICE, "Hello there.");
  const [made, read] = await Promise.all([first, second]);
  open();
  expect(a.fetch.calls + b.fetch.calls).toBe(1);
  expect(waits()).toBeGreaterThan(0);
  expect(made.fromCache).toBe(false);
  expect(read.fromCache).toBe(true);
  expect(read.clip.audio).toEqual(made.clip.audio);
  expect(await readLedger(join(dir, "ledger.jsonl"))).toHaveLength(1);
  // No lock or part file is left behind.
  expect((await readdir(join(dir, "cache"))).filter((n) => !/^[0-9a-f]{64}\.(mp3|json)$/.test(n))).toEqual([]);
  expect((await readdir(dir)).sort()).toEqual(["cache", "ledger.jsonl"]);
});

test("two programs at once cannot pass the cap together: the second reads the first one's line and is refused", async () => {
  // Each clip costs 12 characters at $4 a million: two do not fit under the cap.
  const { dir, a, b, open } = await twoEngines((12 * 4 * 1.5) / 1_000_000);
  const first = a.engine.speak(VOICE, "Hello there.");
  await a.fetch.asked;
  const error = await b.engine.speak(VOICE, "Other words.").catch((e: unknown) => e);
  open();
  await first;
  expect(error).toBeInstanceOf(CapError);
  expect(b.fetch.calls).toBe(0);
  expect(a.fetch.calls).toBe(1);
  expect(await readLedger(join(dir, "ledger.jsonl"))).toHaveLength(1);
});

test("caps made before either program spent still see each other's spending at the next call", async () => {
  const dir = await tempDir("rost-shared-");
  const ledgerPath = join(dir, "ledger.jsonl");
  const paid = (): PaidSpeaker & { calls: number } => {
    const s = {
      id: "openai:tts-1",
      formats: ["mp3"] as const,
      calls: 0,
      estimateUsd: (r: { text: string }) => r.text.length * 0.01,
      async speak() {
        s.calls += 1;
        return { audio: new Uint8Array([1]), mediaType: "audio/mpeg", seconds: 1 };
      },
    };
    return s;
  };
  const sleep = async () => {};
  const one = await createSpendingCap({ ledgerPath, runId: "one", capUsd: 1, clock: fixedClock, sleep, pid: 1 });
  const two = await createSpendingCap({ ledgerPath, runId: "two", capUsd: 1, clock: fixedClock, sleep, pid: 2 });
  const req = { text: "x".repeat(60), voice: "nova", format: "mp3" as const };
  const s1 = paid();
  const s2 = paid();
  await one.guard(s1).speak(req);
  await expect(two.guard(s2).speak(req)).rejects.toBeInstanceOf(CapError);
  expect(s2.calls).toBe(0);
  expect(two.spentUsd()).toBeCloseTo(0.6, 10);
});

test("a failed call releases its line for every program", async () => {
  const dir = await tempDir("rost-shared-");
  const ledgerPath = join(dir, "ledger.jsonl");
  const sleep = async () => {};
  const one = await createSpendingCap({ ledgerPath, runId: "one", capUsd: 1, clock: fixedClock, sleep, pid: 1 });
  const failing: PaidSpeaker = {
    id: "openai:tts-1",
    formats: ["mp3"],
    estimateUsd: () => 0.9,
    speak: async () => Promise.reject(new Error("provider down")),
  };
  await expect(one.guard(failing).speak({ text: "x", voice: "nova", format: "mp3" })).rejects.toThrow("provider down");
  expect(await readLedger(ledgerPath)).toEqual([]);
  const two = await createSpendingCap({ ledgerPath, runId: "two", capUsd: 1, clock: fixedClock, sleep, pid: 2 });
  expect(two.spentUsd()).toBe(0);
  expect(one.spentUsd()).toBe(0);
});
