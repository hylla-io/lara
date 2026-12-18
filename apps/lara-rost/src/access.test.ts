import { expect, test } from "bun:test";
import { allowHostValid, hostHeaderFor, hostOk, originOk, takeAccessFlags } from "./access.ts";

const plain = { host: "127.0.0.1", port: 18802 };
const behind = { host: "127.0.0.1", port: 18802, allowHosts: ["mac.tail-1.ts.net"], behindHttps: true };

test("the Host must be the bound address or an allowed name, with the server's port", () => {
  expect(hostOk("127.0.0.1:18802", plain)).toBe(true);
  expect(hostOk("localhost:18802", plain)).toBe(false);
  expect(hostOk("mac.tail-1.ts.net:18802", plain)).toBe(false);
  expect(hostOk(null, plain)).toBe(false);
  expect(hostOk("mac.tail-1.ts.net:18802", behind)).toBe(true);
  expect(hostOk("MAC.Tail-1.ts.net:18802", behind)).toBe(true);
  expect(hostOk("127.0.0.1:18802", behind)).toBe(true);
  expect(hostOk("mac.tail-1.ts.net", behind)).toBe(false);
  expect(hostOk("mac.tail-1.ts.net:443", behind)).toBe(false);
  expect(hostOk("other.ts.net:18802", behind)).toBe(false);
  expect(hostOk("[::1]:80", { host: "::1", port: 80 })).toBe(true);
  expect(hostHeaderFor("::1", 80)).toBe("[::1]:80");
});

test("a write comes with no Origin or from this server's own page; https only behind the proxy", () => {
  expect(originOk(null, plain)).toBe(true);
  expect(originOk("http://127.0.0.1:18802", plain)).toBe(true);
  expect(originOk("http://evil.example", plain)).toBe(false);
  expect(originOk("null", plain)).toBe(false);
  expect(originOk("https://mac.tail-1.ts.net:18802", plain)).toBe(false);
  expect(originOk("https://mac.tail-1.ts.net:18802", behind)).toBe(true);
  expect(originOk("http://mac.tail-1.ts.net:18802", behind)).toBe(false);
  expect(originOk("https://mac.tail-1.ts.net", behind)).toBe(false);
  expect(originOk("https://other.ts.net:18802", behind)).toBe(false);
  expect(originOk("http://mac.tail-1.ts.net:18802", { ...behind, behindHttps: false })).toBe(true);
});

test("--allow-host repeats, --behind-https needs a name, and the rest pass through", () => {
  expect(takeAccessFlags(["--port", "18802", "--allow-host", "Mac.Tail-1.ts.net", "--behind-https", "--allow-host", "b.ts.net", "--allow-host", "b.ts.net"])).toEqual({
    allowHosts: ["mac.tail-1.ts.net", "b.ts.net"],
    behindHttps: true,
    rest: ["--port", "18802"],
  });
  expect(takeAccessFlags(["--port", "1"])).toEqual({ allowHosts: [], behindHttps: false, rest: ["--port", "1"] });
  expect(() => takeAccessFlags(["--behind-https"])).toThrow("--allow-host");
  expect(() => takeAccessFlags(["--allow-host"])).toThrow("needs a value");
  for (const bad of ["a.ts.net:443", "*.ts.net", "https://a.ts.net", "a..b", "-a.b", "", "a b"]) {
    expect([bad, allowHostValid(bad)]).toEqual([bad, false]);
    expect(() => takeAccessFlags(["--allow-host", bad])).toThrow();
  }
});
