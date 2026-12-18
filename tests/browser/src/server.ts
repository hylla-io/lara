/**
 * Starts lara-server from this repository on a free loopback port with a fresh temporary data
 * folder, and stops it by its own process id. The reader's key is left out of its environment,
 * so the page always meets a reader that is not ready.
 */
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

export async function startServer(): Promise<TestServer> {
  const data = await mkdtemp(join(tmpdir(), "lara-browser-data-"));
  const port = freePort();
  const child = Bun.spawn(["bun", join(REPO, "apps/lara-server/src/index.ts"), "--port", String(port), "--data", data], {
    cwd: REPO,
    env: quietEnv(process.env),
    stdout: "pipe",
    stderr: "pipe",
  });
  let text = "";
  const pump = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) text += decoder.decode(chunk);
  };
  void pump(child.stdout);
  void pump(child.stderr);
  const base = "http://127.0.0.1:" + port;
  const stop = async (): Promise<void> => {
    process.kill(child.pid, "SIGTERM");
    await child.exited;
    await rm(data, { recursive: true, force: true });
  };
  const until = Date.now() + READY_MS;
  while (!text.includes(base + "/")) {
    if (child.exitCode !== null) throw new Error("lara-server ended at start:\n" + text);
    if (Date.now() > until) {
      await stop();
      throw new Error("lara-server did not start in time:\n" + text);
    }
    await Bun.sleep(100);
  }
  return { base, pid: child.pid, log: () => text, stop };
}
