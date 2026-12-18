/**
 * The slow edges (a subprocess, the network, the clock) as small interfaces, so tests pass fakes.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface RunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a program with an argument list; nothing passes through a shell. */
export type Runner = (argv: readonly string[]) => Promise<RunResult>;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

export type Clock = () => Date;

/** Reads one environment variable at call time. */
export type EnvReader = (name: string) => string | undefined;

export const systemClock: Clock = () => new Date();

export const processEnv: EnvReader = (name) => {
  const value = Bun.env[name];
  return value === undefined || value === "" ? undefined : value;
};

export const bunRunner: Runner = async (argv) => {
  const proc = Bun.spawn([...argv], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
};

export const bunFetch: FetchLike = (url, init) => fetch(url, init);

/** A private scratch folder (mode 0700) that is always removed, whatever fn does. */
export async function withScratch<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "lara-rost-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Writes a file only its owner can read: text to speak and audio pass through these. */
export async function writePrivate(path: string, data: string | Uint8Array): Promise<void> {
  await writeFile(path, data, { mode: 0o600 });
}

export async function readBytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path));
}

export function mustSucceed(result: RunResult, what: string): void {
  if (result.exitCode !== 0) {
    const detail = result.stderr.trim().split("\n").slice(0, 3).join(" ");
    throw new Error(`lara-rost: ${what} failed (exit ${result.exitCode})${detail ? ": " + detail : ""}`);
  }
}
