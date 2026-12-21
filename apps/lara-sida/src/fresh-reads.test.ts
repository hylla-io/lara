import { expect, test } from "bun:test";
import { createReads, inTurn, writeLine } from "./fresh-reads.ts";

/** Answers given by hand, in any order. */
function byHand<T>() {
  const out: ((v: T) => void)[] = [];
  return { ask: () => new Promise<T>((r) => out.push(r)), answer: (i: number, v: T) => out[i]!(v), asked: () => out.length };
}
const tick = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test("an answer asked for before a write was acknowledged is not used: the read is asked again", async () => {
  const reads = createReads();
  const get = byHand<string>();
  const put = byHand<string>();
  const got = reads.read(get.ask);
  const written = reads.write(put.ask());
  put.answer(0, "kept");
  await written;
  get.answer(0, "from before");
  await tick();
  expect(get.asked()).toBe(2);
  get.answer(1, "with it");
  expect(await got).toBe("with it");
});

test("an answer that comes while the write is still out is used: the page has not said the write is done", async () => {
  const reads = createReads();
  const get = byHand<string>();
  const got = reads.read(get.ask);
  void reads.write(byHand<string>().ask());
  get.answer(0, "from before");
  expect(await got).toBe("from before");
  expect(get.asked()).toBe(1);
});

test("a write that failed may have reached the server all the same: the read is asked again", async () => {
  const reads = createReads();
  const get = byHand<string>();
  const got = reads.read(get.ask);
  await reads.write(Promise.reject(new Error("no answer"))).catch(() => undefined);
  get.answer(0, "from before");
  await tick();
  get.answer(1, "now");
  expect(await got).toBe("now");
});

test("answers out of order: the older one is not used, unless the newer one was no answer", async () => {
  const reads = createReads();
  const get = byHand<string>();
  const good = (a: string): boolean => a !== "failed";
  const [older, newer] = [reads.read(get.ask, good), reads.read(get.ask, good)];
  get.answer(1, "newer");
  expect(await newer).toBe("newer");
  get.answer(0, "older");
  expect(await older).toBeNull();
  const [third, fourth] = [reads.read(get.ask, good), reads.read(get.ask, good)];
  get.answer(3, "failed");
  expect(await fourth).toBe("failed");
  get.answer(2, "third");
  expect(await third).toBe("third");
});

test("reads of different things: each asked again after a write, none dropped for another's answer", async () => {
  const reads = createReads();
  const get = byHand<string>();
  const [one, two] = [reads.fresh(get.ask), reads.fresh(get.ask)];
  get.answer(1, "two");
  expect(await two).toBe("two");
  reads.wrote();
  get.answer(0, "one, before");
  await tick();
  get.answer(2, "one, after");
  expect(await one).toBe("one, after");
});

test("work in turn: the next begins once the one before it has ended, one that fails included", async () => {
  const turn = inTurn();
  const work = byHand<string>();
  const [a, b] = [turn(work.ask), turn(work.ask)];
  await tick();
  expect(work.asked()).toBe(1);
  work.answer(0, "a");
  expect(await a).toBe("a");
  await tick();
  expect(work.asked()).toBe(2);
  work.answer(1, "b");
  expect(await b).toBe("b");
  const bad = turn(() => Promise.reject(new Error("no")));
  const after = turn(async () => "after");
  expect(await bad.catch(() => "failed")).toBe("failed");
  expect(await after).toBe("after");
});

test("writes in a line: one is out, the others are in sight as waiting, and an answer lets the next go", async () => {
  const work = byHand<string>();
  const seen: string[] = [];
  const line = writeLine<string, string>(work.ask, () => seen.push(line.open().join()));
  const [a, b] = [line.send("a"), line.send("b")];
  await tick();
  expect([work.asked(), line.open()]).toEqual([1, ["a", "b"]]);
  work.answer(0, "A");
  expect(await a).toBe("A");
  await tick();
  expect([work.asked(), line.open()]).toEqual([2, ["b"]]);
  work.answer(1, "B");
  expect(await b).toBe("B");
  expect(seen).toEqual(["a", "a,b", "b", ""]);
});

test("the page goes while a write hangs: the ones behind it are handed over, in order, and not sent again", async () => {
  const work = byHand<string>();
  const line = writeLine<string, string>(work.ask);
  const hung = line.send("hung");
  const [b, c] = [line.send("b"), line.send("c")];
  await tick();
  expect(line.leave()).toEqual(["b", "c"]);
  expect(line.leave()).toEqual([]);
  // The page is kept by the browser after all, and the hung one is answered.
  work.answer(0, "late");
  expect(await Promise.all([hung, b, c])).toEqual(["late", null, null]);
  expect(work.asked()).toBe(1);
});
