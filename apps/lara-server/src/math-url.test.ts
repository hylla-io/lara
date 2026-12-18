import { expect, test } from "bun:test";
import { checkMathUrl } from "./math-url.ts";

test("loopback http addresses are allowed, with or without the flag", () => {
  for (const url of ["http://127.0.0.1:8791", "http://localhost:8791/", "http://[::1]:8791", "http://LOCALHOST:1"]) {
    expect(checkMathUrl(url, false)).toBe(url.replace(/\/+$/, ""));
    expect(checkMathUrl(url, true)).toBe(url.replace(/\/+$/, ""));
  }
});

test("any other address is refused without --allow-remote-math, even https", () => {
  for (const url of ["http://10.0.0.5:8791", "https://math.example.org", "http://127.0.0.1.example.org", "http://0.0.0.0:8791", "ftp://127.0.0.1"]) {
    expect(() => checkMathUrl(url, false)).toThrow("--allow-remote-math");
  }
});

test("with --allow-remote-math a remote address must be https", () => {
  expect(checkMathUrl("https://math.example.org/", true)).toBe("https://math.example.org");
  expect(() => checkMathUrl("http://math.example.org", true)).toThrow("must use https");
  expect(() => checkMathUrl("ftp://math.example.org", true)).toThrow("must use https");
});

test("malformed addresses, credentials and queries are refused with a plain message", () => {
  expect(() => checkMathUrl("not a url", true)).toThrow("not an address");
  expect(() => checkMathUrl("http://user:pw@127.0.0.1:8791", false)).toThrow("user name or password");
  expect(() => checkMathUrl("http://127.0.0.1:8791/?k=v", false)).toThrow("query");
});
