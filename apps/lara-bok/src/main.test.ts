import { expect, test } from "bun:test";
import { jsonlLedger } from "uttag";
import { folderLedger } from "./main.ts";

test("the folder ledger passes its file's key on, so withLimits shares one gate for one file", () => {
  // Nothing is written: a ledger touches its file only when it records or reads.
  const path = "/nonexistent/lara-bok-test/ledger.jsonl";
  const key = jsonlLedger({ path }).key;
  expect(key).toBeDefined();
  expect(folderLedger(path).key).toBe(key);
  expect(folderLedger(path).kind).toBe("file");
});
