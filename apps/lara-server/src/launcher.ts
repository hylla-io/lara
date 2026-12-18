/**
 * The launcher behind "up": starts the math service (fundera) as a child process, then the page
 * server wired to it, and stops the child when the server stops. The child is spawned directly
 * with an argument list, never through a shell; its secret is made in memory, handed to the child
 * only in its environment and to the math door only through the server's env reader, so it is on
 * no command line, in no file and in no log. When uv or the service is missing, one plain line
 * says so and the server goes on without math.
 *
 * Every edge (spawn, files, ports, randomness, network, clock) is injected; nodeLauncherEdges
 * gives the real ones.
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { toHex } from "lara-delat";
import { SECRET_VARIABLE } from "./math.ts";

export const LEAN_PROJECT_VARIABLE = "FUNDERA_LEAN_PROJECT";
export const MATH_URL_VARIABLE = "FUNDERA_URL";
/** uv makes the service's environment on its first run, which can take a while. */
export const MATH_START_TIMEOUT_MS = 120_000;
export const HEALTH_POLL_MS = 250;
/** The range the developer's own servers use (the page server, its math service and room for more); the launcher never takes a port in it. */
export const RESERVED_PORT_RANGE = { from: 8790, to: 8799 } as const;
/** Every port in the reserved range. */
export const RESERVED_PORTS: readonly number[] = Array.from({ length: RESERVED_PORT_RANGE.to - RESERVED_PORT_RANGE.from + 1 }, (_, i) => RESERVED_PORT_RANGE.from + i);
export const isReservedPort = (port: number): boolean => port >= RESERVED_PORT_RANGE.from && port <= RESERVED_PORT_RANGE.to;
/** How many times a reserved port from the free-port probe is asked again before giving up. */
const PORT_TRIES = 10;

/** A started child process, as the launcher holds it. */
export interface Child {
  readonly pid: number;
  /** Resolves with the exit code when the child ends. */
  readonly exited: Promise<number | null>;
  /** Asks the child to stop (SIGTERM). */
  kill(): void;
}

/** Starts a program from an argument list, with no shell; throws when the program cannot start. */
export type Spawn = (argv: readonly string[], options: { readonly cwd: string; readonly env: Readonly<Record<string, string>> }) => Child;

export interface LauncherEdges {
  readonly spawn: Spawn;
  readonly exists: (path: string) => Promise<boolean>;
  /** A loopback port nothing listens on. */
  readonly freePort: () => Promise<number>;
  readonly randomBytes: (n: number) => Uint8Array;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  /** Epoch milliseconds. */
  readonly now: () => number;
  /** The environment the child inherits. */
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
  readonly log: (line: string) => void;
}

export interface MathChild {
  readonly url: string;
  readonly secret: string;
  readonly pid: number;
  stop(): void;
}

/** Variables the child gets by name: the path, the home folder, the user and the temporary folder. */
export const CHILD_ENV_NAMES: readonly string[] = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LANGUAGE", "SSL_CERT_FILE", "SSL_CERT_DIR"];
/** Variables the child gets by prefix: the locale, and what uv, elan (Lean) and their caches read. */
export const CHILD_ENV_PREFIXES: readonly string[] = ["LC_", "UV_", "ELAN_", "XDG_"];
/** A name with one of these words is a credential, which the math service never needs. */
const CREDENTIAL = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH/i;

/**
 * The child's environment, built up from nothing: the names and prefixes above, never a
 * credential (the reader's keys stay with the server), then the fresh secret and the Lean
 * project when given.
 */
export function childEnv(base: Readonly<Record<string, string | undefined>>, secret: string, leanProject: string | null): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || CREDENTIAL.test(k)) continue;
    if (CHILD_ENV_NAMES.includes(k) || CHILD_ENV_PREFIXES.some((p) => k.startsWith(p))) env[k] = v;
  }
  env[SECRET_VARIABLE] = secret;
  if (leanProject !== null) env[LEAN_PROJECT_VARIABLE] = leanProject;
  return env;
}

/**
 * Starts fundera from serviceDir on a free loopback port and waits for its /health. Resolves null,
 * after one line that says why, when it cannot: the service or uv is missing, the child ends
 * early, or it is not healthy in time (then it is stopped). onChild hears the child's stop the
 * moment it is spawned, so a signal during the health wait can stop it.
 */
export async function startMath(edges: LauncherEdges, options: { serviceDir: string; timeoutMs?: number; onChild?: (stop: () => void) => void }): Promise<MathChild | null> {
  const say = (why: string): null => {
    edges.log("lara-server: " + why + "; going on without math");
    return null;
  };
  if (!(await edges.exists(join(options.serviceDir, "pyproject.toml")))) return say("the math service is not at " + options.serviceDir);
  let port = await edges.freePort();
  for (let tries = 0; isReservedPort(port) && tries < PORT_TRIES; tries++) port = await edges.freePort();
  if (isReservedPort(port)) return say("no free port for the math service outside " + RESERVED_PORT_RANGE.from + " to " + RESERVED_PORT_RANGE.to);
  const secret = toHex(edges.randomBytes(32));
  const leanDir = join(options.serviceDir, "lean-project");
  const lean = (await edges.exists(leanDir)) ? leanDir : null;
  let child: Child;
  try {
    child = edges.spawn(["uv", "run", "python", "-m", "fundera", "--port", String(port)], { cwd: options.serviceDir, env: childEnv(edges.baseEnv, secret, lean) });
  } catch {
    return say("uv could not be started (is it installed and on PATH?)");
  }
  options.onChild?.(() => child.kill());
  let ended: number | null | undefined;
  void child.exited.then((code) => (ended = code));
  const url = "http://127.0.0.1:" + port;
  const start = edges.now();
  const timeout = options.timeoutMs ?? MATH_START_TIMEOUT_MS;
  for (;;) {
    if (ended !== undefined) return say("the math service ended before it was ready (exit " + ended + ")");
    try {
      const res = await edges.fetch(url + "/health", { method: "GET", headers: { "X-Fundera-Secret": secret }, redirect: "error" });
      await res.body?.cancel();
      if (res.status === 200) break;
    } catch {
      // Not listening yet.
    }
    if (edges.now() - start >= timeout) {
      child.kill();
      return say("the math service was not ready within " + Math.round(timeout / 1000) + " s");
    }
    await edges.sleep(HEALTH_POLL_MS);
  }
  edges.log("lara-server: math service ready on " + url + (lean !== null ? ", with the Lean project" : "") + " (pid " + child.pid + ")");
  void child.exited.then((code) => edges.log("lara-server: the math service ended (exit " + code + ")"));
  return { url, secret, pid: child.pid, stop: () => child.kill() };
}

/** The server's env reader: the child's address and secret when there is one, else the environment. */
export function serverEnv(base: (name: string) => string | undefined, math: MathChild | null): (name: string) => string | undefined {
  if (math === null) return base;
  return (name) => (name === SECRET_VARIABLE ? math.secret : name === MATH_URL_VARIABLE ? math.url : base(name));
}

export interface Stoppable {
  stop(): void;
}

export const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
export type StopSignal = (typeof STOP_SIGNALS)[number];

/**
 * Runs "up": the math child unless noMath, then the server. The signal handlers and the exit hook
 * are in place before the child is spawned, so a stop at any stage (the health wait, the server's
 * start, or later) stops the child. On a signal, or when the server cannot start, the server and
 * the child are stopped and the process ends.
 */
export async function runUp(options: {
  readonly noMath: boolean;
  /** Starts the child; calls track with the child's stop as soon as it is spawned. */
  readonly startMath: (track: (stop: () => void) => void) => Promise<MathChild | null>;
  readonly startServer: (env: (name: string) => string | undefined) => Promise<Stoppable>;
  readonly baseEnv: (name: string) => string | undefined;
  readonly onSignal: (signal: StopSignal, handler: () => void) => void;
  readonly onExit: (handler: () => void) => void;
  readonly exit: (code: number) => void;
  readonly log: (line: string) => void;
}): Promise<void> {
  let childStop: (() => void) | null = null;
  let childStopped = false;
  let server: Stoppable | null = null;
  let stopping = false;
  const stopChild = (): void => {
    if (childStopped || childStop === null) return;
    childStopped = true;
    childStop();
  };
  const track = (stop: () => void): void => {
    childStop = stop;
    // A stop that came before the spawn reached here still stops it.
    if (stopping) stopChild();
  };
  options.onExit(() => {
    stopping = true;
    stopChild();
  });
  for (const sig of STOP_SIGNALS) {
    options.onSignal(sig, () => {
      stopping = true;
      server?.stop();
      stopChild();
      options.exit(0);
    });
  }
  const math = options.noMath ? null : await options.startMath(track);
  if (options.noMath) options.log("lara-server: --no-math: the math service is not started");
  if (math !== null && childStop === null) track(() => math.stop());
  if (stopping) return;
  let started: Stoppable;
  try {
    started = await options.startServer(serverEnv(options.baseEnv, math));
  } catch (e) {
    stopChild();
    options.log("lara-server: " + (e as Error).message);
    options.exit(1);
    return;
  }
  // A stop that came while the server was starting stops it now that it is here.
  if (stopping) {
    started.stop();
    return;
  }
  server = started;
}

/** The real edges: Bun.spawn with an argument list, the file system, the network and the clock. */
export function nodeLauncherEdges(log: (line: string) => void): LauncherEdges {
  return {
    spawn: (argv, { cwd, env }) => {
      const proc = Bun.spawn([...argv], { cwd, env, stdin: "ignore", stdout: "inherit", stderr: "inherit" });
      return { pid: proc.pid, exited: proc.exited, kill: () => proc.kill() };
    },
    exists: (path) => stat(path).then(() => true, () => false),
    freePort: async () => {
      const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 404 }) });
      const port = probe.port ?? 0;
      probe.stop(true);
      return port;
    },
    randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(2000) }),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
    baseEnv: process.env,
    log,
  };
}
