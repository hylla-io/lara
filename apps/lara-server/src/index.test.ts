import { expect, test } from "bun:test";
import * as entry from "lara-server";

test("the entry loads by package name without starting a server", () => {
  expect(typeof entry.startServer).toBe("function");
  expect(typeof entry.hostAllowed).toBe("function");
  expect(entry.DEFAULT_PORT).toBe(8790);
});

test("up and the plain server pass --behind-https through to the server's options", () => {
  for (const argv of [["up", "--behind-https", "--allow-host", "mac.tail1.ts.net", "--no-math"], ["--behind-https", "--allow-host", "mac.tail1.ts.net"]]) {
    const command = entry.parseCommand(argv);
    if (command.kind !== "up" && command.kind !== "serve") throw new Error("not a server command");
    const options = entry.serverOptions(command.args, "/d");
    expect({ argv, behindHttps: options.behindHttps, allowHosts: options.allowHosts }).toEqual({ argv, behindHttps: true, allowHosts: ["mac.tail1.ts.net"] });
  }
  const plain = entry.parseCommand(["up"]);
  expect(plain.kind === "up" && entry.serverOptions(plain.args, "/d").behindHttps).toBe(false);
});

// The check runs before the page is built or any file is opened, so these start nothing.
const start = (url: string, allowRemoteMath: boolean) =>
  entry.startServer({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: "/nonexistent/lara-server-test",
    log: () => undefined,
    env: (name) => (name === "FUNDERA_URL" ? url : undefined),
    allowRemoteMath,
  });

test("the server refuses to start with a remote math address", async () => {
  await expect(start("http://10.0.0.5:8791", false)).rejects.toThrow("FUNDERA_URL must be http on this Mac");
  await expect(start("https://math.example.org", false)).rejects.toThrow("--allow-remote-math");
});

test("with --allow-remote-math it still refuses a remote http address", async () => {
  await expect(start("http://math.example.org", true)).rejects.toThrow("a remote math service must use https");
});

test("API answers get the security headers; a stored picture keeps its own stricter policy", () => {
  const plain = entry.withSecurityHeaders(new Response("{}"));
  expect([plain.headers.get("x-content-type-options"), (plain.headers.get("content-security-policy") ?? "").includes("default-src 'self'")]).toEqual(["nosniff", true]);
  const picture = entry.withSecurityHeaders(new Response("", { headers: { "Content-Security-Policy": "default-src 'none'; sandbox" } }));
  expect(picture.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
});

test("a static file answers one byte range with 206 and keeps the security headers, as iOS's player needs for audio", async () => {
  const bytes = new Uint8Array(844);
  const ask = (range?: string, method = "GET") => entry.staticFileResponse(new Request("http://x/silence.wav", { method, headers: range === undefined ? {} : { range } }), bytes, "audio/wav", "no-store");
  const part = ask("bytes=0-1");
  expect([part.status, part.headers.get("content-range"), part.headers.get("content-length"), part.headers.get("accept-ranges")]).toEqual([206, "bytes 0-1/844", "2", "bytes"]);
  expect([part.headers.get("content-type"), part.headers.get("x-content-type-options"), part.headers.get("cache-control")]).toEqual(["audio/wav", "nosniff", "no-store"]);
  expect((part.headers.get("content-security-policy") ?? "").length).toBeGreaterThan(0);
  expect((await part.arrayBuffer()).byteLength).toBe(2);
  expect(ask("bytes=900-").status).toBe(416);
  const head = ask(undefined, "HEAD");
  expect([head.status, head.headers.get("content-length"), (await head.arrayBuffer()).byteLength]).toEqual([200, "844", 0]);
});

test("--embed and its routing, size, cap and price flags reach the server's options", () => {
  const command = entry.parseCommand([
    "--embed", "openrouter:google/gemini-embedding-2", "--embed-provider", "google-vertex", "--embed-dimensions", "1536", "--embed-max-usd-per-day", "0.5", "--embed-usd-per-million", "0.2",
  ]);
  if (command.kind !== "serve") throw new Error("not the plain server");
  const options = entry.serverOptions(command.args, "/d");
  expect(options.embedSettings).toEqual({
    spec: { provider: "openrouter", model: "google/gemini-embedding-2" },
    providers: ["google-vertex"],
    dimensions: 1536,
    maxUsdPerDay: 0.5,
    usdPerMillionTokens: 0.2,
  });
  const none = entry.parseCommand([]);
  if (none.kind !== "serve") throw new Error("not the plain server");
  expect(entry.serverOptions(none.args, "/d").embedSettings).toBeNull();
});
