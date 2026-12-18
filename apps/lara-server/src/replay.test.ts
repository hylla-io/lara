import { expect, test } from "bun:test";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { memoryDeviceFiles } from "./test-fakes.ts";

test("a nonce is a replay within 240 seconds and fresh after", () => {
  const m = createNonceMemory();
  const at = (nonce: string, nowMs: number) => m.remember({ device: "d", nonce, nowMs });
  expect(at("n1", 0)).toBe("fresh");
  expect(at("n1", 239_999)).toBe("replay");
  expect(at("n2", 100_000)).toBe("fresh");
  expect(at("n1", 240_000)).toBe("fresh");
  expect(m.size()).toBe(2);
});

test("a full memory refuses rather than forgets", () => {
  const m = createNonceMemory({ maxPerDevice: 2 });
  const at = (nonce: string, nowMs: number) => m.remember({ device: "d", nonce, nowMs });
  expect(at("a", 0)).toBe("fresh");
  expect(at("b", 0)).toBe("fresh");
  expect(at("c", 1)).toBe("full");
  expect(at("a", 1)).toBe("replay");
  expect(at("c", 240_000)).toBe("fresh");
});

test("one device that fills its memory does not lock out another", () => {
  const m = createNonceMemory({ maxPerDevice: 2 });
  expect(m.remember({ device: "flood", nonce: "a", nowMs: 0 })).toBe("fresh");
  expect(m.remember({ device: "flood", nonce: "b", nowMs: 0 })).toBe("fresh");
  expect(m.remember({ device: "flood", nonce: "c", nowMs: 0 })).toBe("full");
  expect(m.remember({ device: "ipad", nonce: "a", nowMs: 0 })).toBe("fresh");
  expect(m.remember({ device: "ipad", nonce: "x", nowMs: 0 })).toBe("fresh");
});

test("the floor survives a restart: nothing at or under the last accepted timestamp is taken", async () => {
  const files = memoryDeviceFiles();
  const first = await openReplayFloor({ files });
  expect(first.admits({ device: "ipad", ts: 1000 })).toBe(true);
  await first.accept({ device: "ipad", ts: 1000 });
  await first.accept({ device: "ipad", ts: 990 });
  // Inside one run the nonce memory guards; the floor read at start does not move.
  expect(first.admits({ device: "ipad", ts: 1000 })).toBe(true);
  const second = await openReplayFloor({ files });
  expect(second.admits({ device: "ipad", ts: 1000 })).toBe(false);
  expect(second.admits({ device: "ipad", ts: 999 })).toBe(false);
  expect(second.admits({ device: "ipad", ts: 1001 })).toBe(true);
  expect(second.admits({ device: "phone", ts: 5 })).toBe(true);
});

test("a floor file that does not read stops the start", async () => {
  const files = memoryDeviceFiles();
  files.text = "{";
  await expect(openReplayFloor({ files })).rejects.toThrow();
  files.text = JSON.stringify({ v: 1, newest: { ipad: "x" } });
  await expect(openReplayFloor({ files })).rejects.toThrow("cannot read");
});
