import { expect, test } from "bun:test";
import { createNonceMemory } from "./replay.ts";

test("a nonce is a replay within 240 seconds and fresh after", () => {
  const m = createNonceMemory();
  expect(m.remember("d n1", 0)).toBe("fresh");
  expect(m.remember("d n1", 239_999)).toBe("replay");
  expect(m.remember("d n2", 100_000)).toBe("fresh");
  expect(m.remember("d n1", 240_000)).toBe("fresh");
  expect(m.size()).toBe(2);
});

test("a full memory refuses rather than forgets", () => {
  const m = createNonceMemory({ maxSize: 2 });
  expect(m.remember("a", 0)).toBe("fresh");
  expect(m.remember("b", 0)).toBe("fresh");
  expect(m.remember("c", 1)).toBe("full");
  expect(m.remember("a", 1)).toBe("replay");
  expect(m.remember("c", 240_000)).toBe("fresh");
});
