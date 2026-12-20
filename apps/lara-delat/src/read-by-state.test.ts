// Who served a reading and what it cost: read from the replies, kept on the region's converted state, folded.
import { expect, test } from "bun:test";
import { foldCanvas } from "./board.ts";
import { ContractError, type Entry, type Json } from "./entry.ts";
import { readChange } from "./kinds.ts";
import { type ReaderReply, readRegion } from "./reading.ts";

const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const reply = (json: unknown, extra: { costUsd?: number; provider?: string }): ReaderReply => ({
  text: JSON.stringify(json),
  json,
  usage: { inputTokens: 5, outputTokens: 5, ...(extra.costUsd !== undefined ? { costUsd: extra.costUsd } : {}) },
  model: "qwen/qwen3.8-27b",
  ...(extra.provider !== undefined ? { provider: extra.provider } : {}),
});
const scripted = (replies: ReaderReply[]) => ({ complete: async () => replies.shift()! });

test("a reading says who served it and what it cost, the repair round counted", async () => {
  const twice = scripted([reply({ ...empty, kind: "text" }, { costUsd: 0.0001, provider: "together" }), reply({ ...empty, kind: "text", text: "hej" }, { costUsd: 0.0002, provider: "wafer" })]);
  const got = await readRegion({ model: twice, want: "text", base64: "A" });
  expect(got.ok && [got.provider, Math.round((got.costUsd ?? 0) * 1e6)]).toEqual(["wafer", 300]);
  // One reply that does not say its cost: the cost is not known, never a part of it.
  const half = scripted([reply({ ...empty, kind: "text" }, { costUsd: 0.0001 }), reply({ ...empty, kind: "text", text: "hej" }, {})]);
  const unknown = await readRegion({ model: half, want: "text", base64: "A" });
  expect(unknown.ok && "costUsd" in unknown).toBe(false);
  expect(unknown.ok && "provider" in unknown).toBe(false);
});

const state = (extra: Record<string, unknown>) => ({ v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "x" }, ...extra });

test("via and cost are the reader's: kept with by reader, refused otherwise or out of range", () => {
  expect(readChange("canvas.region.state", state({ by: "reader", model: "m", via: "wafer", cost: 0.0002 }) as Json)).toMatchObject({ via: "wafer", cost: 0.0002 });
  for (const bad of [{ by: "person", via: "wafer" }, { via: "wafer" }, { by: "reader", via: "" }, { by: "reader", cost: -1 }, { by: "reader", cost: 11 }, { by: "reader", cost: "0.1" }, { by: "reader", via: "x".repeat(65) }]) {
    expect(() => readChange("canvas.region.state", state(bad) as Json)).toThrow(ContractError);
  }
});

test("the fold keeps them with the converted result, and drops them when the ink comes back", () => {
  let seq = 0;
  const e = (kind: string, payload: Record<string, unknown>) => {
    seq += 1;
    return { at: seq, entry: { id: "e" + seq, device: "mac", seq, time: seq, kind, payload: { v: 1, page: "p1", ...payload } as Json } as Entry };
  };
  const made = e("canvas.region.set", { region: { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } });
  const read = e("canvas.region.state", { region: "r1", state: "converted", result: { kind: "text", text: "x" }, by: "reader", model: "m", via: "wafer", cost: 0.0002 });
  expect(foldCanvas([made, read], "p1").regions[0]).toMatchObject({ model: "m", via: "wafer", cost: 0.0002 });
  const ink = e("canvas.region.state", { region: "r1", state: "ink" });
  const after = foldCanvas([made, read, ink], "p1").regions[0]!;
  expect("via" in after || "cost" in after).toBe(false);
});
