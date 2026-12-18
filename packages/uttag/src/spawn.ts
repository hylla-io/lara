/** What claudeCode needs from a child process; tests pass a hand-written fake. */
export interface SpawnRequest {
  readonly cmd: string;
  readonly args: readonly string[];
  /** Written to the child's stdin, then stdin is closed. */
  readonly stdin: string;
  /**
   * The child's whole environment; nothing is inherited. Build it with childEnv, so only the
   * allowed names and the caller's opted-in names reach the child.
   */
  readonly env: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export interface SpawnResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type Spawn = (request: SpawnRequest) => Promise<SpawnResult>;

/** Runs a real child process with Bun. Throws when the program cannot start. */
export const bunSpawn: Spawn = async ({ cmd, args, stdin, env, signal }) => {
  // A copy, so Bun gets exactly these names and does not fall back to the parent's environment.
  const child = Bun.spawn([cmd, ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...env } });
  const kill = () => child.kill();
  signal?.addEventListener("abort", kill, { once: true });
  try {
    child.stdin.write(stdin);
    await child.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    signal?.removeEventListener("abort", kill);
  }
};
