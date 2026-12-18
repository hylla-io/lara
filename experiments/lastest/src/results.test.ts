import { expect, test } from "bun:test";
import { jsonlResults, parseResults, type ResultFile, type ResultLine } from "./results.ts";

const line = (key: string): ResultLine => ({
  v: 1, key, condition: "plain", contestant: "a", itemId: "i", opaqueId: "page-x", at: 0, ms: 1, outcome: "ok",
  inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: true,
});

function memoryFile(initial: string | null): ResultFile & { text: () => string | null } {
  let text = initial;
  return {
    text: () => text,
    async append(_path, more) {
      text = (text ?? "") + more;
    },
    async read() {
      return text;
    },
  };
}

test("a line cut by a stop is dropped, and the next line is written whole", async () => {
  const file = memoryFile(`${JSON.stringify(line("a"))}\n{"v":1,"key":"b","cond`);
  const store = jsonlResults({ path: "/r.jsonl", file });
  expect((await store.lines()).map((l) => l.key)).toEqual(["a"]);
  await store.append(line("c"));
  expect((await store.lines()).map((l) => l.key)).toEqual(["a", "c"]);
});

test("a line that is not JSON is left out and named by number", () => {
  const out = parseResults(`not json\n${JSON.stringify(line("a"))}\n{"v":1`);
  expect(out.lines.map((l) => l.key)).toEqual(["a"]);
  expect(out.broken).toEqual([1, 3]);
});
