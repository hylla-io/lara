/**
 * A test server never outlives its parent: the parent is killed with SIGKILL (no handler can run)
 * and the server's port must be free soon after. Every wait is for a state, never for a time.
 */
import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";

import { join } from "node:path";
import { freePort } from "./server.ts";

afterAll(removeTempDirs);

const SERVER_TS = join(import.meta.dir, "server.ts");
/** After the parent dies the server has this long to stop. */
const STOP_MS = 5000;
/** Starting a server builds its page: this bounds the start, not the stop. */
const START_MS = 60_000;

const portFree = (port: number): boolean => {
  try {
    Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } }).stop(true);
    return true;
  } catch {
    return false;
  }
};

async function until(what: string, ms: number, done: () => boolean): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error(what + " did not happen within " + ms + " ms");
    await Bun.sleep(25);
  }
}

test("a test server stops when its parent is killed with SIGKILL", async () => {
  const dir = await tempDir("lara-orphan-test-");
  try {
    const script = join(dir, "parent.ts");
    await writeFile(script, 'import { startServer } from ' + JSON.stringify(SERVER_TS) + ';\nconst s = await startServer();\nconsole.log("UP " + s.base);\nsetInterval(() => {}, 1000);\n');
    const parent = Bun.spawn(["bun", script], { stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: dir } }); // the SIGKILLed parent cannot clean up: what it makes lands inside dir
    let out = "";
    void (async () => {
      const d = new TextDecoder();
      for await (const c of parent.stdout) out += d.decode(c);
    })();
    await until("the server's start", START_MS, () => out.includes("UP http://") || parent.exitCode !== null);
    const port = Number(/UP http:\/\/127\.0\.0\.1:(\d+)/.exec(out)?.[1]);
    expect(Number.isInteger(port)).toBe(true);
    expect(portFree(port)).toBe(false);
    parent.kill("SIGKILL");
    await parent.exited;
    await until("the server's port being free", STOP_MS, () => portFree(port));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, START_MS + STOP_MS + 5000);

test("the flag alone: closing the server's stdin stops it", async () => {
  const data = await tempDir("lara-orphan-data-");
  const port = freePort();
  const child = Bun.spawn(["bun", join(import.meta.dir, "..", "..", "..", "apps/lara-server/src/index.ts"), "--port", String(port), "--data", data, "--exit-when-stdin-closes"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    await until("the server's start", START_MS, () => !portFree(port) || child.exitCode !== null);
    expect(child.exitCode).toBeNull();
    child.stdin.end();
    await until("the server's exit", STOP_MS, () => child.exitCode !== null);
    expect(portFree(port)).toBe(true);
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await rm(data, { recursive: true, force: true });
  }
}, START_MS + STOP_MS + 5000);
