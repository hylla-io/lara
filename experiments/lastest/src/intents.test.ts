import { describe, expect, test } from "bun:test";
import type { LedgerEntry } from "uttag";
import { type IntentFile, type IntentLine, jsonlIntents, unsettled, unsettledUsd } from "./intents.ts";

const intent = (tag: string, estimateUsd = 0.01): IntentLine => ({
  v: 1, key: `plain|a|${tag}`, tag, condition: "plain", contestant: "a", itemId: tag, estimateUsd, at: 0,
});
const entry = (tag: string, outcome: LedgerEntry["outcome"] = "ok"): LedgerEntry => ({ at: 0, tag, model: "m", inputTokens: 0, outputTokens: 0, costUsd: 0.01, outcome });

describe("unsettled", () => {
  const cases: Array<[string, IntentLine[], LedgerEntry[], Record<string, number>]> = [
    ["no intents", [], [entry("a")], {}],
    ["each intent settled by an entry", [intent("a"), intent("a")], [entry("a"), entry("a", "provider-error")], {}],
    ["an intent with no entry", [intent("a")], [], { a: 1 }],
    ["a repair call stopped mid-way", [intent("a"), intent("a")], [entry("a")], { a: 1 }],
    ["a refusal settles nothing", [intent("a")], [entry("a", "refused-by-limits")], { a: 1 }],
    ["entries of another tag settle nothing", [intent("a")], [entry("b")], { a: 1 }],
    ["an entry with no intent leaves nothing open", [], [entry("a"), entry("a")], {}],
  ];
  for (const [name, intents, entries, want] of cases) {
    test(name, () => {
      expect(Object.fromEntries([...unsettled(intents, entries)].map(([tag, u]) => [tag, u.calls]))).toEqual(want);
    });
  }
  test("the open intents' estimates add up", () => {
    expect(unsettledUsd([intent("a", 0.02), intent("b", 0.5), intent("b", 0.25)], [entry("b")])).toBeCloseTo(0.27);
  });
});

describe("jsonlIntents", () => {
  function memoryFile(): IntentFile & { text: string; synced: number } {
    return {
      text: "",
      synced: 0,
      async appendSynced(_path, t) {
        this.text += t;
        this.synced++;
      },
      async read() {
        return this.text === "" ? null : this.text;
      },
    };
  }

  test("every line is appended through the synced write", async () => {
    const file = memoryFile();
    const store = jsonlIntents({ path: "/i.jsonl", file });
    await store.append(intent("a"));
    await store.append(intent("b"));
    expect(file.synced).toBe(2);
    expect((await store.lines()).map((l) => l.tag)).toEqual(["a", "b"]);
  });

  test("a line cut mid-write is left out and the next line stays whole", async () => {
    const file = memoryFile();
    file.text = `${JSON.stringify(intent("a"))}\n{"v":1,"key":"pl`;
    const store = jsonlIntents({ path: "/i.jsonl", file });
    await store.append(intent("b"));
    expect((await store.lines()).map((l) => l.tag)).toEqual(["a", "b"]);
  });
});
