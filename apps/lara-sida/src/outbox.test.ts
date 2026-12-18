import { expect, test } from "bun:test";
import { dismissRefused, emptyOutbox, enqueue, isFull, isUnreachable, RETRY_FIRST_MS, RETRY_MAX_MS, settle, syncStatus, take } from "./outbox.ts";

const stored = { outcome: "stored" } as const;
const unreachable = { outcome: "unreachable" } as const;

test("sends in order, one at a time", () => {
  let s = enqueue(emptyOutbox<string>(), ["a", "b"]);
  const first = take(s, 0);
  expect(first?.item).toBe("a");
  s = first!.state;
  expect(take(s, 0)).toBeNull();
  s = settle(s, stored, 0);
  expect(take(s, 0)?.item).toBe("b");
});

test("an unreachable server backs off, doubling up to the cap, and a success resets it", () => {
  let s = enqueue(emptyOutbox<string>(), ["a"]);
  const waits: number[] = [];
  let now = 0;
  for (let i = 0; i < 8; i++) {
    s = take(s, now)!.state;
    s = settle(s, unreachable, now);
    waits.push(s.retryAt! - now);
    expect(take(s, s.retryAt! - 1)).toBeNull();
    now = s.retryAt!;
  }
  expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30, 30].map((n) => Math.min(RETRY_MAX_MS, n * RETRY_FIRST_MS)));
  expect(isUnreachable(s)).toBe(true);
  expect(s.pending).toEqual(["a"]);
  s = settle(take(s, now)!.state, stored, now);
  expect({ pending: s.pending, failures: s.failures, retryAt: s.retryAt, unreachable: isUnreachable(s) }).toEqual({
    pending: [],
    failures: 0,
    retryAt: null,
    unreachable: false,
  });
});

test("a refused item is not retried and is not lost: it is kept with the reason", () => {
  let s = enqueue(emptyOutbox<{ id: string }>(), [{ id: "bad" }, { id: "good" }]);
  s = settle(take(s, 0)!.state, { outcome: "refused", reason: "altitude out of range" }, 0);
  expect(s.pending).toEqual([{ id: "good" }]);
  expect(s.refused).toEqual([{ data: '{"id":"bad"}', reason: "altitude out of range" }]);
  expect(take(s, 0)?.item).toEqual({ id: "good" });
  s = settle(take(s, 0)!.state, stored, 0);
  expect(s.refused.length).toBe(1);
});

test("only the person's dismissal forgets refused items", () => {
  const s = emptyOutbox<string>({ refused: [{ data: '"x"', reason: "no" }] });
  expect(dismissRefused(s).refused).toEqual([]);
  expect(dismissRefused(dismissRefused(s))).toEqual(dismissRefused(s));
});

test("a full store keeps the change in the queue, waits, and is never called unreachable", () => {
  let s = enqueue(emptyOutbox<string>(), ["a", "b"]);
  s = settle(take(s, 0)!.state, { outcome: "full" }, 0);
  expect(s.pending).toEqual(["a", "b"]);
  expect(s.refused).toEqual([]);
  expect(s.retryAt).toBe(RETRY_FIRST_MS);
  expect({ full: isFull(s), unreachable: isUnreachable(s) }).toEqual({ full: true, unreachable: false });
  expect(syncStatus(s, false)).toBe("The Mac's storage for Lära is full. 2 unsent changes are kept here and sent when there is room.");
  expect(syncStatus(s, true)).not.toContain("unreachable");
  s = settle(take(s, s.retryAt!)!.state, { outcome: "stored" }, s.retryAt!);
  expect({ full: isFull(s), status: syncStatus(s, false) }).toEqual({ full: false, status: "" });
});

test("the status line: nothing when all is well, unreachable with the count otherwise", () => {
  const s = enqueue(emptyOutbox<string>(), ["a"]);
  expect(syncStatus(s, false)).toBe("");
  expect(syncStatus(s, true)).toBe("Server unreachable. 1 unsent change.");
  const down = settle(take(s, 0)!.state, { outcome: "unreachable" }, 0);
  expect(syncStatus(down, false)).toBe("Server unreachable. 1 unsent change.");
});
