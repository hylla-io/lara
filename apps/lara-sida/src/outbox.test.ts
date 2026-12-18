import { expect, test } from "bun:test";
import { dismissRefused, emptyOutbox, enqueue, isUnreachable, RETRY_FIRST_MS, RETRY_MAX_MS, settle, take } from "./outbox.ts";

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
