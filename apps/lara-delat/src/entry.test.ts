import { expect, test } from "bun:test";
import {
  ContractError,
  cursorAt,
  cursorPosition,
  MAX_PAYLOAD_BYTES,
  parsePullQuery,
  validateEntry,
  validateMissingBody,
  validatePullReply,
  validatePushBody,
} from "./entry.ts";

const good = { id: "0b3f6c1e-8d2a-4c5b-9e7f-123456789abc", device: "dev-A_1", seq: 1, time: 1700000000000, kind: "stroke.add", payload: { a: 1 } };

function refused(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch (e) {
    return e instanceof ContractError;
  }
}

test("entries, case by case", () => {
  expect(validateEntry(good)).toEqual(good);
  expect(validateEntry({ ...good, kind: "future.kind", payload: null })).toEqual({ ...good, kind: "future.kind", payload: null });
  const bad: Array<[string, unknown]> = [
    ["not an object", [good]],
    ["upper-case uuid", { ...good, id: good.id.toUpperCase() }],
    ["not a uuid", { ...good, id: "x" }],
    ["bad device", { ...good, device: "a b" }],
    ["seq 0", { ...good, seq: 0 }],
    ["seq fraction", { ...good, seq: 1.5 }],
    ["negative time", { ...good, time: -1 }],
    ["bad kind", { ...good, kind: "Stroke" }],
    ["no payload", { ...good, payload: undefined }],
    ["extra key", { ...good, extra: 1 }],
    ["payload too big", { ...good, payload: "x".repeat(MAX_PAYLOAD_BYTES) }],
  ];
  for (const [name, value] of bad) expect({ name, refused: refused(() => validateEntry(value)) }).toEqual({ name, refused: true });
  expect(refused(() => validateEntry({ ...good, payload: "x".repeat(MAX_PAYLOAD_BYTES - 2) }))).toBe(false);
});

test("push bodies", () => {
  const body = { v: 1, applet: "lara", device: "dev-A_1", entries: [good] };
  expect(validatePushBody(body)).toEqual(body as never);
  expect(refused(() => validatePushBody({ ...body, v: 2 }))).toBe(true);
  expect(refused(() => validatePushBody({ ...body, applet: "other" }))).toBe(true);
  expect(refused(() => validatePushBody({ ...body, device: "someone-else" }))).toBe(true);
  expect(refused(() => validatePushBody({ ...body, entries: new Array(501).fill(good) }))).toBe(true);
});

test("pull replies, missing bodies and the pull query", () => {
  expect(validatePullReply({ v: 1, entries: [good], cursor: "1.4", more: false }).cursor).toBe("1.4");
  expect(refused(() => validatePullReply({ v: 1, entries: [], cursor: 4, more: false }))).toBe(true);
  const h = "a".repeat(64);
  expect(validateMissingBody({ v: 1, hashes: [h] }).hashes).toEqual([h]);
  expect(refused(() => validateMissingBody({ v: 1, hashes: ["A".repeat(64)] }))).toBe(true);
  expect(parsePullQuery(new URLSearchParams("applet=lara&device=d1&after=1.3&limit=900"))).toEqual({ device: "d1", after: "1.3", limit: 500 });
  expect(parsePullQuery(new URLSearchParams("applet=lara&device=d1"))).toEqual({ device: "d1", after: "", limit: 500 });
  expect(refused(() => parsePullQuery(new URLSearchParams("applet=lara&device=d1&limit=0")))).toBe(true);
  expect(refused(() => parsePullQuery(new URLSearchParams("applet=x&device=d1")))).toBe(true);
});

test("cursors", () => {
  expect(cursorAt(42)).toBe("1.42");
  expect(cursorPosition("1.42")).toBe(42);
  expect(cursorPosition("")).toBe(0);
  for (const bad of ["42", "1.", "1.042", "2.4", "1.-1"]) expect({ bad, got: cursorPosition(bad) }).toEqual({ bad, got: null });
});
