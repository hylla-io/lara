import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { mkdir, stat, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import { CapError, createSpendingCap, dayOf, readLedger } from "./budget.ts";
import { fixedClock } from "./testing/fakes.ts";
import type { PaidSpeaker } from "./types.ts";

afterAll(removeTempDirs);

function paid(usdPerChar: number): PaidSpeaker & { calls: number; fail: boolean } {
  const s = {
    id: "openai:tts-1",
    formats: ["mp3"] as const,
    calls: 0,
    fail: false,
    estimateUsd: (r: { text: string }) => r.text.length * usdPerChar,
    async speak() {
      s.calls += 1;
      if (s.fail) throw new Error("provider down");
      return { audio: new Uint8Array([1]), mediaType: "audio/mpeg", seconds: 1 };
    },
  };
  return s;
}

const req = (n: number) => ({ text: "x".repeat(n), voice: "nova", format: "mp3" as const });
const ledgerIn = async () => join(await tempDir("rost-budget-"), "sub", "ledger.jsonl");

test("records each paid call and refuses, before calling, what would pass the cap", async () => {
  const ledgerPath = await ledgerIn();
  const cap = await createSpendingCap({ ledgerPath, runId: "r1", capUsd: 1, clock: fixedClock });
  const inner = paid(0.01);
  const guarded = cap.guard(inner);
  await guarded.speak(req(60));
  await guarded.speak(req(40));
  expect(cap.spentUsd()).toBeCloseTo(1, 10);
  const error = await guarded.speak(req(1)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CapError);
  expect(inner.calls).toBe(2);
  const entries = await readLedger(ledgerPath);
  expect(entries.map((e) => e.characters)).toEqual([60, 40]);
  expect(entries[0]).toEqual({ at: "2026-12-18T12:00:00.000Z", run: "r1", speaker: "openai:tts-1", voice: "nova", characters: 60, usd: 0.6 });
  expect((await stat(ledgerPath)).mode & 0o777).toBe(0o600);
});

test("the cap is per day and holds across restarts: every run today counts, yesterday's does not", async () => {
  const ledgerPath = await ledgerIn();
  const first = await createSpendingCap({ ledgerPath, runId: "a", clock: fixedClock });
  expect(first.capUsd).toBe(1);
  await first.guard(paid(0.001)).speak(req(900));
  // A restart is a new run id; today's $0.90 still counts.
  const restarted = await createSpendingCap({ ledgerPath, runId: "b", clock: fixedClock });
  expect(restarted.spentUsd()).toBeCloseTo(0.9, 10);
  await expect(restarted.guard(paid(0.001)).speak(req(200))).rejects.toBeInstanceOf(CapError);
  // The next day starts again from nothing, also inside one long run.
  let now = fixedClock();
  const moving = await createSpendingCap({ ledgerPath, runId: "c", clock: () => now });
  expect(moving.spentUsd()).toBeCloseTo(0.9, 10);
  now = new Date(now.getTime() + 24 * 3600 * 1000);
  expect(moving.spentUsd()).toBe(0);
  await moving.guard(paid(0.001)).speak(req(200));
  expect(moving.spentUsd()).toBeCloseTo(0.2, 10);
  const tomorrow = await createSpendingCap({ ledgerPath, runId: "d", clock: () => now });
  expect(tomorrow.spentUsd()).toBeCloseTo(0.2, 10);
  expect(dayOf(new Date(2026, 11, 18, 23, 59))).toBe("2026-12-18");
});

test("a ledger that cannot be written after a paid call keeps the clip and the cost, and reports the fault", async () => {
  const dir = await tempDir("rost-budget-");
  const blocker = join(dir, "not-a-folder");
  await writeFile(blocker, "x");
  const reported: string[] = [];
  const cap = await createSpendingCap({
    ledgerPath: join(blocker, "ledger.jsonl"),
    runId: "r",
    capUsd: 1,
    clock: fixedClock,
    onLedgerFault: (e) => reported.push(e.message),
  });
  const inner = paid(0.01);
  const clip = await cap.guard(inner).speak(req(30));
  expect(clip.audio).toEqual(new Uint8Array([1]));
  expect(inner.calls).toBe(1);
  expect(cap.spentUsd()).toBeCloseTo(0.3, 10);
  expect(reported.length).toBe(1);
  expect(reported[0]).toContain("ledger could not be written");
  expect(cap.faults()).toEqual(reported);
});

test("a ledger line cut short is skipped; the others still count", async () => {
  const ledgerPath = await ledgerIn();
  await mkdir(dirname(ledgerPath), { recursive: true });
  const line = JSON.stringify({ at: fixedClock().toISOString(), run: "x", speaker: "s", voice: "v", characters: 1, usd: 0.25 });
  await writeFile(ledgerPath, line + "\n" + '{"at":"2026-12-18T1' + "\n" + line + "\n");
  const cap = await createSpendingCap({ ledgerPath, runId: "r", clock: fixedClock });
  expect(cap.spentUsd()).toBeCloseTo(0.5, 10);
});

test("calls made at once cannot pass the cap together; a failed call releases its hold", async () => {
  const cap = await createSpendingCap({ ledgerPath: await ledgerIn(), runId: "r", capUsd: 1, clock: fixedClock });
  const inner = paid(0.01);
  const results = await Promise.allSettled([cap.guard(inner).speak(req(60)), cap.guard(inner).speak(req(60))]);
  expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  inner.fail = true;
  await expect(cap.guard(inner).speak(req(10))).rejects.toThrow("provider down");
  expect(cap.spentUsd()).toBeCloseTo(0.6, 10);
});

test("a zero cap refuses every paid call; a negative cap is an error", async () => {
  const ledgerPath = await ledgerIn();
  const cap = await createSpendingCap({ ledgerPath, runId: "r", capUsd: 0, clock: fixedClock });
  await expect(cap.guard(paid(0.01)).speak(req(1))).rejects.toBeInstanceOf(CapError);
  await expect(createSpendingCap({ ledgerPath, runId: "r", capUsd: -1, clock: fixedClock })).rejects.toThrow("zero or more");
  expect(await readLedger(ledgerPath)).toEqual([]);
});
