import { expect, test } from "bun:test";
import { REASON_MAX, refusalReason, refusedExport, refusedNotice } from "./refused.ts";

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
