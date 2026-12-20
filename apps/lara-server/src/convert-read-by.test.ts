// The converted card's "Read by <model> via <provider> · $cost": convertPicture passes on who served the reading and its cost.
import { expect, test } from "bun:test";
import type { Model } from "uttag";
import { convertPicture } from "./convert.ts";
import type { MathDoor } from "./math.ts";

const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const noMath: MathDoor = { status: async () => ({ ready: false, why: "not in this test" }), call: async () => ({ kind: "no-math", message: "not in this test" }), lean: async () => ({ kind: "no-math", message: "not in this test" }) };

function served(costUsd: number | undefined, provider: string | undefined): Model {
  const json = { ...empty, kind: "text", text: "hej" };
  return {
    id: "fake",
    complete: async () => ({ text: JSON.stringify(json), json, usage: { inputTokens: 1, outputTokens: 1, ...(costUsd !== undefined ? { costUsd } : {}) }, model: "qwen/qwen3.8-27b", ...(provider !== undefined ? { provider } : {}) }),
  } as Model;
}

test("who served the reading and what it cost go with the result; nothing is made up when the reply does not say", async () => {
  expect(await convertPicture({ model: served(0.0002, "wafer"), math: noMath, want: "text", base64: "AA==" })).toEqual({ ok: true, result: { kind: "text", text: "hej" }, model: "qwen/qwen3.8-27b", via: "wafer", cost: 0.0002 });
  expect(await convertPicture({ model: served(undefined, undefined), math: noMath, want: "text", base64: "AA==" })).toEqual({ ok: true, result: { kind: "text", text: "hej" }, model: "qwen/qwen3.8-27b" });
});
