import { expect, test } from "bun:test";
import type { SendResult } from "./outbox.ts";
import { REASON_MAX, refusalReason, refusedExport, refusedNotice, sendResultFor, serverWords } from "./refused.ts";

const add = (reason: string) => ({ data: JSON.stringify({ kind: "add", stroke: { id: "s" } }), reason });

test("the notice names the count and the reason", () => {
  const cases: Array<[string, Parameters<typeof refusedNotice>[0], string]> = [
    ["none", [], ""],
    ["one stroke", [add("refused: bad altitude")], "1 stroke was not saved: refused: bad altitude"],
    ["two strokes", [add("a"), add("b")], "2 strokes were not saved. The first reason: a"],
    ["one hide", [{ data: '{"kind":"hide","ids":["a"]}', reason: "no" }], "1 change was not saved: no"],
    ["unreadable", [{ data: "{", reason: "not JSON" }, add("x")], "2 changes were not saved. The first reason: not JSON"],
  ];
  for (const [name, input, want] of cases) expect({ name, got: refusedNotice(input) }).toEqual({ name, got: want });
});

test("the reason is the server's words on one short line, or its status", () => {
  expect(refusalReason({ status: 400, body: "refused: altitude\n" })).toBe("refused: altitude");
  expect(refusalReason({ status: 413, body: "  " })).toBe("the server answered 413");
  const long = refusalReason({ status: 400, body: "x".repeat(1000) });
  expect(long.length).toBe(REASON_MAX);
  expect(long.endsWith("…")).toBe(true);
});

test("the copied text holds every change and its reason", () => {
  const text = refusedExport([add("r1"), { data: "{", reason: "r2" }]);
  expect(JSON.parse(text)).toEqual([
    { reason: "r1", change: { kind: "add", stroke: { id: "s" } } },
    { reason: "r2", change: "{" },
  ]);
});

test("the server's words come from a JSON error's message, or from plain text", () => {
  const cases: Array<[string, string, string]> = [
    ["JSON with a message", '{"error":"bad-stroke","message":"altitude out of range"}', "altitude out of range"],
    ["JSON with only an error", '{"error":"bad-stroke"}', "bad-stroke"],
    ["JSON with an empty message", '{"error":"bad-stroke","message":"  "}', "bad-stroke"],
    ["plain text", "refused: altitude\n", "refused: altitude\n"],
    ["JSON that is not an error", "[1,2]", "[1,2]"],
    ["empty", "", ""],
  ];
  for (const [name, body, want] of cases) expect({ name, got: serverWords(body) }).toEqual({ name, got: want });
  expect(refusalReason({ status: 400, body: '{"error":"bad-stroke","message":"altitude\\nout of range"}' })).toBe("altitude out of range");
  expect(refusalReason({ status: 400, body: '{"error":"x","message":7}' })).toBe("x");
});

test("a send's answer: stored, refused with the server's words, storage full, or not reached", () => {
  const cases: Array<[string, number | null, string, SendResult]> = [
    ["stored", 200, "", { outcome: "stored" }],
    ["refused, JSON", 400, '{"error":"bad","message":"no such page"}', { outcome: "refused", reason: "no such page" }],
    ["refused, text", 409, "taken", { outcome: "refused", reason: "taken" }],
    ["full, JSON", 507, '{"error":"full","message":"disk"}', { outcome: "full" }],
    ["full, text", 507, "full", { outcome: "full" }],
    ["server error", 500, "{}", { outcome: "unreachable" }],
    ["busy", 503, "", { outcome: "unreachable" }],
    ["redirect", 302, "", { outcome: "unreachable" }],
    ["no answer", null, "", { outcome: "unreachable" }],
  ];
  for (const [name, status, body, want] of cases) expect({ name, got: sendResultFor({ status, body }) }).toEqual({ name, got: want });
});
