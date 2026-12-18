import { expect, test } from "bun:test";
import * as entry from "lara-server";

test("the entry loads by package name without starting a server", () => {
  expect(typeof entry.startServer).toBe("function");
  expect(typeof entry.hostAllowed).toBe("function");
  expect(entry.DEFAULT_PORT).toBe(8790);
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
