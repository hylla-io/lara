import { describe, expect, test } from "bun:test";
import { logAdapter, payloadBytes } from "./adapter.ts";
import { PARM_KINDS } from "./entries.ts";
import { MAX_BASE, MAX_ITEM_ID, MAX_NAME, MAX_ORDER_KEY, MAX_PAYLOAD_BYTES } from "./model.ts";
import { randomWrites } from "./test-gen.ts";
import { random } from "./test-log.ts";

describe("the log adapter", () => {
  test("names the kinds, the prefix and the host's cap", () => {
    expect(logAdapter.prefix).toBe("parm.");
    expect(logAdapter.kinds).toEqual(PARM_KINDS);
    for (const k of logAdapter.kinds) expect(k.startsWith("parm.")).toBe(true);
    // lara-delat's kind form: 1 to 64 of a-z, 0-9, ., _ and -, starting with a letter.
    for (const k of logAdapter.kinds) expect(k).toMatch(/^[a-z][a-z0-9._-]{0,63}$/);
    expect(logAdapter.maxPayloadBytes).toBe(256 * 1024);
  });

  test("the largest payload each kind allows is far under the cap", () => {
    const base = Array.from({ length: MAX_BASE }, () => "f".repeat(MAX_ITEM_ID));
    const meta = { seen: "1." + "9".repeat(16) };
    const name = "𝔐".repeat(MAX_NAME); // four UTF-8 bytes each
    const biggest = [
      ["parm.project.set", { v: 1, project: "p".repeat(64), name, colour: "orange", icon: "calculator", order: "z".repeat(MAX_ORDER_KEY), archived: false, base, meta }],
      ["parm.project.set", { v: 1, project: "p".repeat(64), restore: true, base, meta }],
      ["parm.project.remove", { v: 1, project: "p".repeat(64), base, meta }],
      ["parm.item.move", { v: 1, item: { kind: "tutor-talk", id: "t".repeat(MAX_ITEM_ID) }, to: "p".repeat(64), from: "q".repeat(64), base, meta }],
      ["parm.pin.set", { v: 1, project: "p".repeat(64), track: "t".repeat(MAX_ITEM_ID), pinned: true, base, meta }],
    ] as const;
    for (const [kind, payload] of biggest) {
      expect(() => logAdapter.read(kind, payload)).not.toThrow();
      expect(payloadBytes(payload)).toBeLessThan(4 * 1024);
      expect(payloadBytes(payload)).toBeLessThan(MAX_PAYLOAD_BYTES);
    }
  });

  test("payloads are JSON-safe: through JSON text and back, each reads the same and folds the same", () => {
    const rnd = random(11);
    const { entries } = randomWrites(rnd, 400);
    const through = entries.map((e) => JSON.parse(JSON.stringify(e)) as typeof e);
    expect(through).toEqual(entries);
    const outcome = (kind: string, payload: unknown): unknown => {
      try {
        return logAdapter.read(kind, payload);
      } catch (e) {
        return (e as Error).message;
      }
    };
    let read = 0;
    for (const e of through) {
      const want = outcome(e.kind, entries.find((x) => x.id === e.id)!.payload);
      expect(outcome(e.kind, e.payload)).toEqual(want);
      if (typeof want !== "string") read += 1;
      expect(payloadBytes(e.payload)).toBeLessThan(MAX_PAYLOAD_BYTES);
    }
    expect(read).toBeGreaterThan(entries.length / 2);
    expect(logAdapter.fold(through)).toEqual(logAdapter.fold(entries));
  });

  test("targets are those of conflicts: one per field written", () => {
    expect(logAdapter.targets(logAdapter.read("parm.project.set", { v: 1, project: "m", name: "M", order: "k", base: [] }))).toEqual(["parm.project:m/name", "parm.project:m/order"]);
  });
});
