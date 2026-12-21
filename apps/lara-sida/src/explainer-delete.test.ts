import { expect, test } from "bun:test";
import { BROUGHT_BACK, deletedWords, type DeleteClock, pendingDeletes, type PendingDelete } from "./explainer-delete.ts";

/** A clock whose timers run only when told. */
function handClock(): DeleteClock & { fire(): void; count(): number } {
  const timers = new Map<number, () => void>();
  let n = 0;
  return {
    set(fn) {
      n += 1;
      timers.set(n, fn);
      return n;
    },
    clear(h) {
      timers.delete(h as number);
    },
    fire() {
      const all = [...timers.values()];
      timers.clear();
      for (const f of all) f();
    },
    count: () => timers.size,
  };
}

function setup(answer = true) {
  const clock = handClock();
  const removed: string[][] = [];
  const failed: PendingDelete[] = [];
  const d = pendingDeletes({
    clock,
    remove: async (ids) => {
      removed.push([...ids]);
      return answer;
    },
    failed: (p) => failed.push(p),
  });
  return { clock, removed, failed, d };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("a row and its copies leave the list at once, and are deleted only when the note goes", async () => {
  const { clock, removed, d } = setup();
  d.start({ ids: ["b", "a", "c"], title: "Why a limit" });
  expect([...d.hidden()].sort()).toEqual(["a", "b", "c"]);
  expect(removed).toEqual([]);
  clock.fire();
  await tick();
  expect(removed).toEqual([["b", "a", "c"]]);
});

test("a deleted row stays out of a list the server answered before the delete and the page heard after it", async () => {
  const { clock, d } = setup();
  d.start({ ids: ["a"], title: "One" });
  const older = ["a", "b"];
  clock.fire();
  await tick();
  expect(older.filter((id) => !d.hidden().has(id))).toEqual(["b"]);
});

test("Undo brings back every copy, and nothing is deleted", async () => {
  const { clock, removed, d } = setup();
  d.start({ ids: ["b", "a"], title: "Why a limit" });
  expect(d.undo()).toEqual({ ids: ["b", "a"], title: "Why a limit" });
  expect(d.hidden().size).toBe(0);
  expect(clock.count()).toBe(0);
  clock.fire();
  await tick();
  expect(removed).toEqual([]);
  expect(d.undo()).toBeNull();
});

test("a second delete deletes the first for good; leaving the page deletes the one waiting", async () => {
  const { removed, d } = setup();
  d.start({ ids: ["a"], title: "One" });
  d.start({ ids: ["b"], title: "Two" });
  await tick();
  expect(removed).toEqual([["a"]]);
  expect([...d.hidden()].sort()).toEqual(["a", "b"]);
  expect(await d.flush(true)).toBe(true);
  expect(removed).toEqual([["a"], ["b"]]);
  expect(await d.flush()).toBe(true);
  expect(removed.length).toBe(2);
});

test("a delete that fails brings them back and says so", async () => {
  const { clock, failed, d } = setup(false);
  d.start({ ids: ["a", "b"], title: "One" });
  clock.fire();
  await tick();
  expect(failed).toEqual([{ ids: ["a", "b"], title: "One" }]);
  expect(d.hidden().size).toBe(0);
});

test("the note's words", () => {
  expect(deletedWords("Why a limit")).toBe("Deleted “Why a limit”.");
  expect(BROUGHT_BACK).toBe("Brought back.");
});
