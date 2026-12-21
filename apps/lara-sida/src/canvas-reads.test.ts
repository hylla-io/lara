import { beforeEach, describe, expect, test } from "bun:test";
import { CanvasReads, HeldItems, type Waiting, waitingOf } from "./canvas-reads.ts";

interface Section {
  readonly id: string;
  readonly at: string;
}
const sec = (id: string, at = "server"): Section => ({ id, at });

let waiting: Waiting[];
let reads: CanvasReads;
let held: HeldItems<Section>;
const take = (asked: ReturnType<CanvasReads["ask"]>, ...answer: Section[]) => reads.take(asked, [{ held, answer }]);
const shown = (): string[] => [...held.values()].map((s) => s.id + ":" + s.at).sort();
/** A change made here, sent and acknowledged. */
const acknowledged = (change: () => void): void => {
  change();
  waiting = [];
};

beforeEach(() => {
  waiting = [];
  reads = new CanvasReads(() => waiting);
  held = new HeldItems(reads);
  take(reads.ask(), sec("a"), sec("b"));
});

describe("a canvas answer from before a change that was acknowledged meanwhile", () => {
  test("keeps a section just made, and asks again; the answer after it is taken whole", () => {
    const asked = reads.ask();
    acknowledged(() => held.set("new", sec("new", "here")));
    expect(take(asked, sec("a"), sec("b"))).toEqual({ again: true });
    expect(shown()).toEqual(["a:server", "b:server", "new:here"]);
    expect(take(reads.ask(), sec("a"), sec("b"), sec("new"))).toEqual({ again: false });
    expect(shown()).toEqual(["a:server", "b:server", "new:server"]);
  });

  test("keeps a section made before the read, whose write was still out when it was asked for", () => {
    held.set("new", sec("new", "here"));
    waiting = [{ id: "new", gone: false }];
    const asked = reads.ask();
    waiting = [];
    expect(take(asked, sec("a"), sec("b"))).toEqual({ again: true });
    expect(shown()).toContain("new:here");
  });

  test("keeps a moved or changed section as it is here, and a removed one away", () => {
    const asked = reads.ask();
    acknowledged(() => held.set("a", sec("a", "moved")));
    acknowledged(() => held.delete("b"));
    expect(take(asked, sec("a"), sec("b"))).toEqual({ again: true });
    expect(shown()).toEqual(["a:moved"]);
  });

  test("still brings what else is new: another device's section, and one it removed", () => {
    const asked = reads.ask();
    acknowledged(() => held.set("new", sec("new", "here")));
    take(asked, sec("a"), sec("c"));
    expect(shown()).toEqual(["a:server", "c:server", "new:here"]);
  });

  test("asks for nothing more when it says the same", () => {
    const asked = reads.ask();
    acknowledged(() => held.set("a", sec("a", "moved")));
    expect(take(asked, sec("a", "moved"), sec("b"))).toEqual({ again: false });
  });
});

test("a change that still waits stands, and is not asked about: its own answer says what became of it", () => {
  held.set("a", sec("a", "here"));
  waiting = [{ id: "a", gone: false }];
  expect(take(reads.ask(), sec("a"), sec("b"))).toEqual({ again: false });
  expect(shown()).toEqual(["a:here", "b:server"]);
});

test("answers out of order: the older one is not taken", () => {
  const [older, newer] = [reads.ask(), reads.ask()];
  take(newer, sec("a"));
  expect(take(older, sec("a"), sec("b"))).toBeNull();
  expect(shown()).toEqual(["a:server"]);
});

test("changes waiting from an earlier visit: a section they change is shown as the server has it, one they remove is not", () => {
  waiting = [{ id: "kept", gone: false }, { id: "gone", gone: true }];
  reads = new CanvasReads(() => waiting);
  held = new HeldItems(reads);
  expect(take(reads.ask(), sec("kept"), sec("gone"))).toEqual({ again: false });
  expect(shown()).toEqual(["kept:server"]);
  expect([reads.touched("kept"), reads.waits("kept"), reads.waits("other")]).toEqual([false, true, false]);
});

test("the section a queued call is about", () => {
  expect(waitingOf({ key: "region:r1", method: "PUT" })).toEqual({ id: "r1", gone: false });
  expect(waitingOf({ key: "region:r1", method: "DELETE" })).toEqual({ id: "r1", gone: true });
  expect(waitingOf({ key: "result:r:1:abc", method: "POST" })).toEqual({ id: "r:1", gone: false });
  expect(waitingOf({ key: "view:p1", method: "PUT" })).toBeNull();
});
