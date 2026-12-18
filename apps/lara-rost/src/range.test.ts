import { expect, test } from "bun:test";
import { parseRange, rangeResponse } from "./range.ts";

const BYTES = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

test.each([
  ["first two bytes", "bytes=0-1", { kind: "part", start: 0, end: 1 }],
  ["a tail", "bytes=-3", { kind: "part", start: 7, end: 9 }],
  ["a tail longer than the file", "bytes=-50", { kind: "part", start: 0, end: 9 }],
  ["an open end", "bytes=4-", { kind: "part", start: 4, end: 9 }],
  ["an end past the file is cut to it", "bytes=8-99", { kind: "part", start: 8, end: 9 }],
  ["a start past the end", "bytes=10-", { kind: "unsatisfiable" }],
  ["a start past the end with an end", "bytes=12-20", { kind: "unsatisfiable" }],
  ["an empty tail", "bytes=-0", { kind: "unsatisfiable" }],
  ["no header", null, { kind: "whole" }],
  ["malformed: no unit", "0-1", { kind: "whole" }],
  ["malformed: other unit", "items=0-1", { kind: "whole" }],
  ["malformed: letters", "bytes=a-b", { kind: "whole" }],
  ["malformed: end before start", "bytes=5-2", { kind: "whole" }],
  ["malformed: no numbers", "bytes=-", { kind: "whole" }],
  ["several ranges: the whole file", "bytes=0-1,4-5", { kind: "whole" }],
] as const)("%s", (_name, header, expected) => {
  expect(parseRange(header, BYTES.length)).toEqual(expected);
});

test("an empty file satisfies no range", () => {
  expect(parseRange("bytes=0-", 0)).toEqual({ kind: "unsatisfiable" });
  expect(parseRange("bytes=-1", 0)).toEqual({ kind: "unsatisfiable" });
});

const req = (range?: string, method = "GET") => new Request("http://x/a.mp3", { method, headers: range === undefined ? {} : { range } });
const HEADERS = { "Content-Type": "audio/mpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };

test("a range answers 206 with Content-Range, Content-Length and Accept-Ranges, and keeps the given headers", async () => {
  const r = rangeResponse(req("bytes=0-1"), BYTES, HEADERS);
  expect(r.status).toBe(206);
  expect(r.headers.get("content-range")).toBe("bytes 0-1/10");
  expect(r.headers.get("content-length")).toBe("2");
  expect(r.headers.get("accept-ranges")).toBe("bytes");
  expect(r.headers.get("content-type")).toBe("audio/mpeg");
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([0, 1]);
});

test("no range answers 200 with the whole file and says ranges are taken", async () => {
  const r = rangeResponse(req(), BYTES, HEADERS);
  expect(r.status).toBe(200);
  expect(r.headers.get("accept-ranges")).toBe("bytes");
  expect(r.headers.get("content-length")).toBe("10");
  expect(r.headers.get("content-range")).toBe(null);
  expect((await r.arrayBuffer()).byteLength).toBe(10);
});

test("several ranges answer 200 with the whole file", async () => {
  const r = rangeResponse(req("bytes=0-1,4-5"), BYTES, HEADERS);
  expect(r.status).toBe(200);
  expect((await r.arrayBuffer()).byteLength).toBe(10);
});

test("past the end answers 416 with the file's length", () => {
  const r = rangeResponse(req("bytes=10-"), BYTES, HEADERS);
  expect(r.status).toBe(416);
  expect(r.headers.get("content-range")).toBe("bytes */10");
});

test("HEAD sends no body and the length a GET would send", async () => {
  const whole = rangeResponse(req(undefined, "HEAD"), BYTES, HEADERS);
  expect(whole.headers.get("content-length")).toBe("10");
  expect((await whole.arrayBuffer()).byteLength).toBe(0);
  const part = rangeResponse(req("bytes=-4", "HEAD"), BYTES, HEADERS);
  expect(part.status).toBe(206);
  expect(part.headers.get("content-length")).toBe("4");
  expect(part.headers.get("content-range")).toBe("bytes 6-9/10");
});
