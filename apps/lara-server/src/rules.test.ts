import { expect, test } from "bun:test";
import { cacheControl, contentType, DEFAULT_PORT, hostAllowed, type NetIface, originAllowed, parseArgs, pickTailscaleAddress, staticTarget } from "./rules.ts";

test("flags, case by case", () => {
  const base = { port: DEFAULT_PORT, tailscale: false, allowHosts: [], dev: false, dataDir: null, help: false };
  const cases: Array<[string[], unknown]> = [
    [[], base],
    [["--port", "9000"], { ...base, port: 9000 }],
    [["--port", "0"], { ...base, port: 0 }],
    [["--tailscale", "--allow-host", "Mac.Tail1.ts.net", "--allow-host", "mac.tail1.ts.net"], { ...base, tailscale: true, allowHosts: ["mac.tail1.ts.net"] }],
    [["--dev", "--data", "/tmp/x"], { ...base, dev: true, dataDir: "/tmp/x" }],
    [["--port", "70000"], "error"],
    [["--port"], "error"],
    [["--port", "--dev"], "error"],
    [["--allow-host", "bad_name"], "error"],
    [["--lan"], "error"],
  ];
  for (const [args, want] of cases) {
    let got: unknown;
    try {
      got = parseArgs(args);
    } catch {
      got = "error";
    }
    expect({ args, got }).toEqual({ args, got: want });
  }
});

test("the Tailscale address is the first in 100.64.0.0/10", () => {
  const ifaces: Record<string, NetIface[]> = {
    lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    en0: [
      { address: "192.168.1.20", family: "IPv4", internal: false },
      { address: "100.63.255.1", family: "IPv4", internal: false },
      { address: "fd7a:115c:a1e0::1", family: "IPv6", internal: false },
    ],
    utun4: [
      { address: "100.101.102.103", family: 4, internal: false },
      { address: "100.64.0.9", family: "IPv4", internal: false },
    ],
  };
  expect(pickTailscaleAddress(ifaces)).toBe("100.101.102.103");
  expect(pickTailscaleAddress({ en0: [{ address: "100.128.0.1", family: "IPv4", internal: false }] })).toBeNull();
  expect(pickTailscaleAddress({ en0: undefined })).toBeNull();
});

test("Host check, case by case", () => {
  const cases: Array<[string | null, string, boolean]> = [
    ["127.0.0.1:8790", "127.0.0.1", true],
    ["localhost:8790", "127.0.0.1", true],
    ["LOCALHOST", "127.0.0.1", true],
    ["[::1]:8790", "127.0.0.1", true],
    ["127.0.0.1:8791", "127.0.0.1", false],
    ["100.101.102.103:8790", "100.101.102.103", true],
    ["100.101.102.103:8790", "127.0.0.1", false],
    ["mac.tail1.ts.net:8790", "100.101.102.103", true],
    ["evil.example:8790", "100.101.102.103", false],
    ["evil.example", "127.0.0.1", false],
    ["127.0.0.1:x", "127.0.0.1", false],
    [":8790", "127.0.0.1", false],
    [null, "127.0.0.1", false],
  ];
  for (const [host, boundAddress, want] of cases) {
    const got = hostAllowed({ host, port: 8790, boundAddress, allowHosts: ["mac.tail1.ts.net"] });
    expect({ host, boundAddress, got }).toEqual({ host, boundAddress, got: want });
  }
});

test("Origin check", () => {
  expect(originAllowed({ origin: null, host: "127.0.0.1:8790" })).toBe(true);
  expect(originAllowed({ origin: "http://127.0.0.1:8790", host: "127.0.0.1:8790" })).toBe(true);
  expect(originAllowed({ origin: "http://evil.example", host: "127.0.0.1:8790" })).toBe(false);
  expect(originAllowed({ origin: "https://127.0.0.1:8790", host: "127.0.0.1:8790" })).toBe(false);
});

test("static paths, case by case", () => {
  const cases: Array<[string, unknown]> = [
    ["/", { kind: "file", name: "index.html" }],
    ["/paj.html", { kind: "file", name: "paj.html" }],
    ["/style.css", { kind: "file", name: "style.css" }],
    ["/a/b.css", { kind: "file", name: "a/b.css" }],
    ["/.env", { kind: "notfound" }],
    ["/.git/config", { kind: "notfound" }],
    ["/a/.hidden", { kind: "notfound" }],
    ["/%2e%2e/secret", { kind: "refused", why: "an empty or dot part" }],
    ["/a//b", { kind: "refused", why: "an empty or dot part" }],
    ["/a/", { kind: "refused", why: "an empty or dot part" }],
    ["/a%5cb", { kind: "refused", why: "a NUL or a backslash" }],
    ["/a%00b", { kind: "refused", why: "a NUL or a backslash" }],
    ["/%zz", { kind: "refused", why: "a bad escape" }],
  ];
  for (const [path, want] of cases) expect({ path, got: staticTarget(path) as unknown }).toEqual({ path, got: want });
});

test("types and caching", () => {
  expect(contentType("index.html")).toBe("text/html; charset=utf-8");
  expect(contentType("/assets/ink-page.js")).toBe("text/javascript; charset=utf-8");
  expect(contentType("noext")).toBe("application/octet-stream");
  expect(cacheControl({ contentType: "text/html; charset=utf-8", dev: false })).toBe("no-store");
  expect(cacheControl({ contentType: "text/css", dev: true })).toBe("no-store");
  expect(cacheControl({ contentType: "text/css", dev: false })).toBe("no-cache");
});
