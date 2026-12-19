/**
 * "bun run up" for real: both servers start on free loopback ports with a temporary data folder and
 * no keys, both roots answer 200, and a SIGTERM stops both and frees both ports. A port already
 * taken starts nothing.
 */
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const KEYS = ["OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "LARA_TUTOR", "LARA_TUTOR_PROVIDERS", "FUNDERA_URL"];

function freePort(): number {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const port = probe.port!;
  probe.stop(true);
  return port;
}

function portFree(port: number): boolean {
  try {
    Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response(null) }).stop(true);
    return true;
  } catch {
    return false;
  }
}

function noKeys(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !KEYS.includes(k)) env[k] = v;
  return env;
}

/** Starts up.ts with a settings file; collects what it prints. */
function up(settingsFile: string) {
  const proc = Bun.spawn([process.execPath, join(ROOT, "scripts", "up.ts"), "--settings", settingsFile], { cwd: ROOT, env: noKeys(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let out = "";
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) out += decoder.decode(chunk, { stream: true });
  };
  const drained = Promise.all([read(proc.stdout), read(proc.stderr)]);
  return { proc, out: () => out, drained };
}

test("bun run up starts both servers with no keys, and a stop frees both ports", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lara-up-"));
  const [serverPort, voicesPort] = [freePort(), freePort()];
  expect(serverPort).not.toBe(voicesPort);
  const settings = join(dir, "settings.json");
  await writeFile(settings, JSON.stringify({ dataDir: join(dir, "data"), server: { port: serverPort }, voices: { port: voicesPort }, math: false }));
  const run = up(settings);
  try {
    const until = Date.now() + 90_000;
    while (!run.out().includes("Lära is up.") && run.proc.exitCode === null && Date.now() < until) await Bun.sleep(200);
    expect(run.out()).toContain("Lära is up.");
    for (const port of [serverPort, voicesPort]) {
      const res = await fetch("http://127.0.0.1:" + port + "/");
      await res.body?.cancel();
      expect(res.status).toBe(200);
    }
    expect(run.out()).toContain("Notebook: http://127.0.0.1:" + serverPort + "/");
    expect(run.out()).toContain("Voices:   http://127.0.0.1:" + voicesPort + "/");
    expect(run.out()).toContain("Reading handwriting is off: OPENROUTER_API_KEY is not set.");
    expect(run.out()).toContain("Paid voices are off");
    run.proc.kill("SIGTERM");
    expect(await run.proc.exited).toBe(0);
    await run.drained;
    expect(portFree(serverPort)).toBe(true);
    expect(portFree(voicesPort)).toBe(true);
  } finally {
    if (run.proc.exitCode === null) run.proc.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("a port already taken starts nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lara-up-"));
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const voicesPort = freePort();
  const settings = join(dir, "settings.json");
  await writeFile(settings, JSON.stringify({ dataDir: join(dir, "data"), server: { port: taken.port }, voices: { port: voicesPort }, math: false }));
  try {
    const run = up(settings);
    expect(await run.proc.exited).toBe(1);
    await run.drained;
    expect(run.out()).toContain("Lära is already running on port " + taken.port + "; nothing started.");
    expect(portFree(voicesPort)).toBe(true);
  } finally {
    taken.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("a settings file with a key in it starts nothing and names only the field", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lara-up-"));
  const settings = join(dir, "settings.json");
  await writeFile(settings, JSON.stringify({ server: { port: freePort() }, apiKey: "do-not-print-me" }));
  try {
    const run = up(settings);
    expect(await run.proc.exited).toBe(2);
    await run.drained;
    expect(run.out()).toContain("apiKey");
    expect(run.out()).toContain("Nothing started.");
    expect(run.out()).not.toContain("do-not-print-me");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
