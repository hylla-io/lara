import { expect, test } from "bun:test";
import {
  cacheControl,
  CONTENT_SECURITY_POLICY,
  contentType,
  DEFAULT_EMBED_MAX_USD_PER_DAY,
  DEFAULT_MAX_BYTES,
  DEFAULT_ESTIMATE_USD_PER_CALL,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_USD_PER_DAY,
  DEFAULT_PORT,
  doorOf,
  hostAllowed,
  HSTS_VALUE,
  type NetIface,
  originAllowed,
  parseArgs,
  parseByteCount,
  pickTailscaleAddress,
  secureContextNote,
  staticTarget,
} from "./rules.ts";

test("flags, case by case", () => {
  const base = {
    port: DEFAULT_PORT,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: null,
    help: false,
    tlsCert: null,
    tlsKey: null,
    maxPages: DEFAULT_MAX_PAGES,
    maxBytes: DEFAULT_MAX_BYTES,
    reader: "openrouter",
    readModel: null,
    readFallbackModels: [],
    providers: [],
    maxUsdPerDay: DEFAULT_MAX_USD_PER_DAY,
    estimateUsdPerCall: DEFAULT_ESTIMATE_USD_PER_CALL,
    allowRemoteMath: false,
    noExport: false,
    macVoices: false,
    behindHttps: false,
    embed: null,
    embedMaxUsdPerDay: DEFAULT_EMBED_MAX_USD_PER_DAY,
    embedProviders: [],
    embedDimensions: null,
    embedUsdPerMillionTokens: null,
    convertTimeoutMs: 120_000,
    appletIcon: false,
    speechDailySeconds: null,
    speechDailyUsd: null,
  };
  const cases: Array<[string[], unknown]> = [
    [["--embed", "openai:text-embedding-3-small"], { ...base, embed: { provider: "openai", model: "text-embedding-3-small" } }],
    [["--embed", "openrouter:vendor/model-1", "--embed-max-usd-per-day", "0.75", "--embed-usd-per-million", "0.15"], { ...base, embed: { provider: "openrouter", model: "vendor/model-1" }, embedMaxUsdPerDay: 0.75, embedUsdPerMillionTokens: 0.15 }],
    [
      ["--embed", "openrouter:google/gemini-embedding-2", "--embed-provider", "google-vertex", "--embed-provider", "Google-AI-Studio", "--embed-provider", "google-vertex", "--embed-dimensions", "1536"],
      { ...base, embed: { provider: "openrouter", model: "google/gemini-embedding-2" }, embedProviders: ["google-vertex", "google-ai-studio"], embedDimensions: 1536 },
    ],
    [["--embed", "openai:text-embedding-3-small", "--embed-provider", "openai"], "error"],
    [["--read-model", "vendor/a", "--read-fallback-model", "vendor/b", "--read-fallback-model", "vendor/c", "--read-fallback-model", "vendor/b"], { ...base, readModel: "vendor/a", readFallbackModels: ["vendor/b", "vendor/c"] }],
    [["--read-fallback-model", "not a model"], "error"],
    [["--reader", "claude-code", "--read-fallback-model", "vendor/b"], "error"],
    [["--embed-provider", "google-vertex"], "error"],
    [["--embed-provider", "bad slug"], "error"],
    [["--embed-dimensions", "0"], "error"],
    [["--embed-dimensions", "1.5"], "error"],
    [["--embed-dimensions", "9000"], "error"],
    [["--embed-estimate-usd-per-call", "0.01"], "error"],
    [["--embed", "text-embedding-3-small"], "error"],
    [["--embed", "cohere:embed"], "error"],
    [["--embed", "openai:bad model"], "error"],
    [["--embed"], "error"],
    [["--embed-max-usd-per-day", "-1"], "error"],
    [["--convert-timeout", "30"], { ...base, convertTimeoutMs: 30_000 }],
    [["--convert-timeout", "0"], "error"],
    [["--convert-timeout", "3601"], "error"],
    [["--convert-timeout", "1.5"], "error"],
    [[], base],
    [["--port", "9000"], { ...base, port: 9000 }],
    [["--port", "0"], { ...base, port: 0 }],
    [["--tailscale", "--allow-host", "Mac.Tail1.ts.net", "--allow-host", "mac.tail1.ts.net"], { ...base, tailscale: true, allowHosts: ["mac.tail1.ts.net"] }],
    [["--dev", "--data", "/tmp/x"], { ...base, dev: true, dataDir: "/tmp/x" }],
    [["--behind-https", "--allow-host", "mac.tail1.ts.net"], { ...base, behindHttps: true, allowHosts: ["mac.tail1.ts.net"] }],
    [["--behind-https"], "error"],
    [["--port", "70000"], "error"],
    [["--port"], "error"],
    [["--port", "--dev"], "error"],
    [["--allow-host", "bad_name"], "error"],
    [["--lan"], "error"],
    [["--tailscale", "--tls-cert", "m.crt", "--tls-key", "m.key"], { ...base, tailscale: true, tlsCert: "m.crt", tlsKey: "m.key" }],
    [["--tailscale", "--tls-cert", "m.crt"], "error"],
    [["--tls-cert", "m.crt", "--tls-key", "m.key"], "error"],
    [["--max-pages", "50", "--max-bytes", "500m"], { ...base, maxPages: 50, maxBytes: 500 * 1024 * 1024 }],
    [["--max-pages", "0"], "error"],
    [["--max-bytes", "lots"], "error"],
    [["--read-model", "google/gemini-2.5-flash", "--provider", "Google-Vertex", "--provider", "google-vertex", "--provider", "openai"], { ...base, readModel: "google/gemini-2.5-flash", providers: ["google-vertex", "openai"] }],
    [["--max-usd-per-day", "0.25", "--estimate-usd-per-call", "0.01"], { ...base, maxUsdPerDay: 0.25, estimateUsdPerCall: 0.01 }],
    [["--allow-remote-math"], { ...base, allowRemoteMath: true }],
    [["--no-export"], { ...base, noExport: true }],
    [["--mac-voices"], { ...base, macVoices: true }],
    [["--applet-icon"], { ...base, appletIcon: true }],
    [["--speech-daily-seconds", "1800", "--speech-daily-usd", "0.5"], { ...base, speechDailySeconds: 1800, speechDailyUsd: 0.5 }],
    [["--speech-daily-seconds", "0"], "error"],
    [["--speech-daily-seconds", "1.5"], "error"],
    [["--speech-daily-usd", "-1"], "error"],
    [["--reader", "claude-code"], { ...base, reader: "claude-code" }],
    [["--reader", "claude-code", "--read-model", "haiku"], { ...base, reader: "claude-code", readModel: "haiku" }],
    [["--reader", "openrouter"], base],
    [["--reader", "claude"], "error"],
    [["--reader"], "error"],
    [["--reader", "claude-code", "--provider", "openai"], "error"],
    [["--read-model"], "error"],
    [["--read-model", "bad model"], "error"],
    [["--provider", "a b"], "error"],
    [["--max-usd-per-day", "-1"], "error"],
    [["--max-usd-per-day", "lots"], "error"],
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
  expect(originAllowed({ origin: "https://mac.tail1.ts.net:8790", host: "mac.tail1.ts.net:8790", secure: true })).toBe(true);
  expect(originAllowed({ origin: "http://mac.tail1.ts.net:8790", host: "mac.tail1.ts.net:8790", secure: true })).toBe(false);
});

test("behind an HTTPS proxy: the door each request came through, case by case", () => {
  const ALLOW = ["mac.tail1.ts.net"];
  type Case = [name: string, facts: { host: string | null; bound?: string; behind?: boolean; fh?: string; fp?: string; secure?: boolean }, want: ReturnType<typeof doorOf>];
  const https = (host: string) => ({ host, scheme: "https" as const, hsts: true });
  const http = (host: string) => ({ host, scheme: "http" as const, hsts: false });
  const cases: Case[] = [
    ["flag off: an allowed name keeps the listener's http", { host: "mac.tail1.ts.net:8790", behind: false }, http("mac.tail1.ts.net:8790")],
    ["flag off: the proxy's port is refused", { host: "mac.tail1.ts.net:443", behind: false }, null],
    ["flag off: forwarded headers are ignored", { host: "127.0.0.1:8790", behind: false, fh: "mac.tail1.ts.net", fp: "https" }, http("127.0.0.1:8790")],
    ["flag on: the proxy's name is https with HSTS", { host: "mac.tail1.ts.net" }, https("mac.tail1.ts.net")],
    ["flag on: the proxy's name on its own port", { host: "Mac.Tail1.ts.net:8443" }, https("mac.tail1.ts.net:8443")],
    ["flag on: loopback names keep http", { host: "127.0.0.1:8790" }, http("127.0.0.1:8790")],
    ["flag on: localhost keeps http", { host: "localhost:8790" }, http("localhost:8790")],
    ["flag on: a loopback name on another port is still refused", { host: "127.0.0.1:8791" }, null],
    ["flag on: another name is refused", { host: "evil.example" }, null],
    ["flag on: no Host is refused", { host: null }, null],
    ["flag on, over loopback: forwarded https for the allowed name is used", { host: "127.0.0.1:8790", fh: "mac.tail1.ts.net", fp: "https" }, https("mac.tail1.ts.net")],
    ["flag on, over loopback: forwarded http is ignored", { host: "127.0.0.1:8790", fh: "mac.tail1.ts.net", fp: "http" }, http("127.0.0.1:8790")],
    ["flag on, over loopback: a forwarded other name is ignored", { host: "127.0.0.1:8790", fh: "evil.example", fp: "https" }, http("127.0.0.1:8790")],
    ["flag on, over loopback: forwarded headers never pass a refused Host (DNS rebinding)", { host: "evil.example", fh: "mac.tail1.ts.net", fp: "https" }, null],
    ["flag on, not over loopback: forwarded headers are ignored", { host: "100.101.102.103:8790", bound: "100.101.102.103", fh: "mac.tail1.ts.net", fp: "https" }, http("100.101.102.103:8790")],
    ["flag off, TLS listener: its own scheme", { host: "100.101.102.103:8790", bound: "100.101.102.103", behind: false, secure: true }, { host: "100.101.102.103:8790", scheme: "https", hsts: false }],
  ];
  for (const [name, f, want] of cases) {
    const got = doorOf({
      host: f.host,
      port: 8790,
      boundAddress: f.bound ?? "127.0.0.1",
      allowHosts: ALLOW,
      secure: f.secure ?? false,
      behindHttps: f.behind ?? true,
      forwardedHost: f.fh ?? null,
      forwardedProto: f.fp ?? null,
    });
    expect({ name, got }).toEqual({ name, got: want });
  }
  expect(HSTS_VALUE).toBe("max-age=31536000");
});

test("behind an HTTPS proxy: a write's Origin must be https with the allowed name; loopback keeps http", () => {
  const door = (host: string, fh?: string) =>
    doorOf({ host, port: 8790, boundAddress: "127.0.0.1", allowHosts: ["mac.tail1.ts.net"], secure: false, behindHttps: true, forwardedHost: fh ?? null, forwardedProto: fh ? "https" : null })!;
  const ok = (origin: string | null, d: ReturnType<typeof door>) => originAllowed({ origin, host: d.host, secure: d.scheme === "https" });
  const proxied = door("mac.tail1.ts.net:8443");
  expect(ok("https://mac.tail1.ts.net:8443", proxied)).toBe(true);
  expect(ok("http://mac.tail1.ts.net:8443", proxied)).toBe(false);
  expect(ok("https://evil.example", proxied)).toBe(false);
  expect(ok("https://mac.tail1.ts.net", door("127.0.0.1:8790", "mac.tail1.ts.net"))).toBe(true);
  const local = door("127.0.0.1:8790");
  expect(ok("http://127.0.0.1:8790", local)).toBe(true);
  expect(ok("https://127.0.0.1:8790", local)).toBe(false);
  expect(secureContextNote({ tailscale: true, tlsCert: null, allowHosts: ["mac.tail1.ts.net"], behindHttps: true })).toBeNull();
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
  expect(contentType("/silence.wav")).toBe("audio/wav");
  expect(contentType("/narration/one.m4a")).toBe("audio/mp4");
  // the brand files: the icons and the web app manifest
  expect(contentType("/brand/icon.svg")).toBe("image/svg+xml");
  expect(contentType("/brand/apple-touch-icon.png")).toBe("image/png");
  expect(contentType("/brand/lara.webmanifest")).toBe("application/manifest+json");
  expect(cacheControl({ contentType: "text/html; charset=utf-8", dev: false })).toBe("no-store");
  expect(cacheControl({ contentType: "text/css", dev: true })).toBe("no-store");
  expect(cacheControl({ contentType: "text/css", dev: false })).toBe("no-cache");
});

test("the content security policy: media only from this origin, no data: or blob: media", () => {
  const directives = new Map(
    CONTENT_SECURITY_POLICY.split(";").map((d) => {
      const [name, ...sources] = d.trim().split(/\s+/);
      return [name!, sources] as const;
    }),
  );
  // The page unlocks sound with site/silence.wav and plays prepared clips from this origin too.
  expect(directives.get("media-src")).toEqual(["'self'"]);
  expect(directives.get("default-src")).toEqual(["'self'"]);
  expect(directives.get("script-src")).toEqual(["'self'"]);
  expect(directives.get("object-src")).toEqual(["'none'"]);
  expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
  for (const [name, sources] of directives) {
    expect({ name, blob: sources.includes("blob:") }).toEqual({ name, blob: false });
    if (name !== "img-src") expect({ name, data: sources.includes("data:") }).toEqual({ name, data: false });
  }
});

test("byte counts and the secure-context note", () => {
  expect(parseByteCount("100")).toBe(100);
  expect(parseByteCount("2k")).toBe(2048);
  expect(parseByteCount("3G")).toBe(3 * 1024 ** 3);
  expect(parseByteCount("0")).toBeNull();
  expect(parseByteCount("1.5g")).toBeNull();
  expect(secureContextNote({ tailscale: false, tlsCert: null, allowHosts: [] })).toBeNull();
  expect(secureContextNote({ tailscale: true, tlsCert: "m.crt", allowHosts: [] })).toBeNull();
  expect(secureContextNote({ tailscale: true, tlsCert: null, allowHosts: ["mac.tail1.ts.net"] })).toBe(
    "lara-server: the Tailscale address is plain http, so the page there is not in a secure context; make a certificate with: tailscale cert mac.tail1.ts.net (then pass --tls-cert mac.tail1.ts.net.crt --tls-key mac.tail1.ts.net.key)",
  );
});
