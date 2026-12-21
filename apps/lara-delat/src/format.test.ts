import { expect, test } from "bun:test";
import { ACCEPT_FORMAT, acceptedFormat, formatOf, formatOfEntries, formatPayload, isChangeKind, KIND_LOG_FORMAT, LARA_FORMAT, OLDER_WORDS, OlderLaraError, ownerOf } from "./index.ts";

test("a log with no mark is form 1; the highest mark names its form", () => {
  expect(formatOfEntries([])).toBe(1);
  expect(formatOfEntries([{ kind: "page.create", payload: { v: 1, page: "p", format: 9 } }])).toBe(1);
  expect(formatOfEntries([{ kind: KIND_LOG_FORMAT, payload: formatPayload(3) }, { kind: KIND_LOG_FORMAT, payload: formatPayload() }])).toBe(3);
  for (const bad of [null, { v: 1 }, { v: 1, format: "2" }, { v: 1, format: 0 }, { v: 1, format: 1.5 }]) expect(formatOf(KIND_LOG_FORMAT, bad)).toBeNull();
});

test("the mark is an entry an older Lära passes over: no kind it folds, no page or project of its own", () => {
  expect(isChangeKind(KIND_LOG_FORMAT)).toBe(false);
  expect(ownerOf(KIND_LOG_FORMAT, formatPayload())).toBeNull();
});

test("a client says its number in Accept; one that says none is null", () => {
  expect(acceptedFormat(ACCEPT_FORMAT)).toBe(LARA_FORMAT);
  expect(acceptedFormat("text/html, application/json; lara-format=7, */*")).toBe(7);
  for (const none of [null, "", "*/*", "application/json", "application/json;lara-format=0", "application/json;lara-format=x"]) expect(acceptedFormat(none)).toBeNull();
});

test("the refusal says what to do", () => {
  expect(new OlderLaraError().message).toBe(OLDER_WORDS);
  expect(OLDER_WORDS).toBe("This Lära is older than your notes. Update it.");
});
