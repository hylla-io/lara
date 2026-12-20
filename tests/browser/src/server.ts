/**
 * Starts lara-server from this repository on a free loopback port with a fresh temporary data
 * folder, and stops it by its own process id. The reader's key is left out of its environment,
 * so the page always meets a reader that is not ready.
 */
import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface TestServer {
  readonly base: string;
  readonly pid: number;
  readonly log: () => string;
  stop(): Promise<void>;
}

const REPO = join(import.meta.dir, "..", "..", "..");
const READY_MS = 30_000;

/** A port the kernel just gave out, closed again at once. */
export function freePort(): number {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = probe.port;
  probe.stop(true);
  return port;
}

/** The environment without anything that could turn on a paid reader or the math service. */
export function quietEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || k === "OPENROUTER_API_KEY" || k === "FUNDERA_SECRET" || k === "FUNDERA_URL") continue;
    out[k] = v;
  }
  return out;
}

/**
 * Every server this process started and has not stopped yet. A server can never outlive its
 * parent: it is started with a pipe on its stdin and --exit-when-stdin-closes, so it stops when the
 * operating system closes that pipe, however the parent dies (SIGKILL included); and the parent
 * stops them itself on SIGTERM, SIGINT, an uncaught error and at exit.
 */
const live = new Set<{ readonly pid: number; readonly data: string }>();
let guarded = false;

function stopAllNow(): void {
  for (const one of live) {
    try {
      process.kill(one.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
    rmSync(one.data, { recursive: true, force: true });
  }
  live.clear();
}

function guard(): void {
  if (guarded) return;
  guarded = true;
  process.on("exit", stopAllNow);
  for (const [sig, code] of [["SIGTERM", 143], ["SIGINT", 130], ["SIGHUP", 129]] as const) {
    process.on(sig, () => {
      stopAllNow();
      process.exit(code);
    });
  }
  process.on("uncaughtException", (e) => {
    stopAllNow();
    console.error(e);
    process.exit(1);
  });
}

/** Starts lara-server on the port and data folder, and resolves when its page address is printed. */
export async function launchServer(port: number, data: string, env: Record<string, string>): Promise<TestServer> {
  guard();
  const child = Bun.spawn(["bun", join(REPO, "apps/lara-server/src/index.ts"), "--port", String(port), "--data", data, "--exit-when-stdin-closes"], {
    cwd: REPO,
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const mine = { pid: child.pid, data };
  live.add(mine);
  let text = "";
  const pump = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) text += decoder.decode(chunk);
  };
  void pump(child.stdout);
  void pump(child.stderr);
  const base = "http://127.0.0.1:" + port;
  const stop = async (): Promise<void> => {
    if (child.exitCode === null) process.kill(child.pid, "SIGTERM");
    await child.exited;
    live.delete(mine);
    await rm(data, { recursive: true, force: true });
  };
  const until = Date.now() + READY_MS;
  while (!text.includes(base + "/")) {
    if (child.exitCode !== null) {
      live.delete(mine);
      await rm(data, { recursive: true, force: true });
      throw new Error("lara-server ended at start:\n" + text);
    }
    if (Date.now() > until) {
      await stop();
      throw new Error("lara-server did not start in time:\n" + text);
    }
    await Bun.sleep(100);
  }
  return { base, pid: child.pid, log: () => text, stop };
}

export async function startServer(): Promise<TestServer> {
  const data = await mkdtemp(join(tmpdir(), "lara-browser-data-"));
  return launchServer(freePort(), data, quietEnv(process.env));
}
