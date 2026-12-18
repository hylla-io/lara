/** A scripted model for tests: answers from a list, records every request. */
import type { Model, ModelReply, ModelRequest } from "./model.ts";

export interface FakeModel extends Model {
  readonly requests: ModelRequest[];
}

export function scriptedModel(replies: ReadonlyArray<Partial<ModelReply> & { text: string }>, name = "fake-1"): FakeModel {
  const requests: ModelRequest[] = [];
  let next = 0;
  return {
    requests,
    async complete(request) {
      requests.push(request);
      const r = replies[next++];
      if (!r) throw new Error("scripted model: no reply left");
      return { usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.01 }, model: name, ...r };
    },
  };
}

/** A reply body in the shape the schema asks for. */
export function replyJson(blocks: ReadonlyArray<Record<string, unknown>>): string {
  return JSON.stringify({
    blocks: blocks.map((b) => ({ kind: "math", text: null, latex: null, label: null, box: null, doubt: 0, doubts: [], why: null, ...b })),
  });
}
