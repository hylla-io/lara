import { expect, test } from "bun:test";
import { type Child, childEnv, type LauncherEdges, runUp, serverEnv, type Spawn, startMath } from "./launcher.ts";

/** A child that ends only when killed or told to. */
function fakeChild(pid: number) {
  let end!: (code: number | null) => void;
  const exited = new Promise<number | null>((resolve) => (end = resolve));
  const child = { pid, exited, kills: 0, kill: () => ((child.kills += 1), end(null)), end };
  return child;
}

function edges(options: { files?: string[]; spawnThrows?: boolean; healthAfter?: number; ports?: number[]; endsWith?: number } = {}) {
  const files = new Set(options.files ?? ["/svc/pyproject.toml", "/svc/lean-project"]);
  let clock = 0;
  const spawned: Array<{ argv: readonly string[]; cwd: string; env: Readonly<Record<string, string>> }> = [];
  const children: ReturnType<typeof fakeChild>[] = [];
  const health: Array<{ url: string; secret: string | null }> = [];
  const lines: string[] = [];
  const ports = [...(options.ports ?? [50123])];
  const spawn: Spawn = (argv, o) => {
    if (options.spawnThrows) throw new Error("ENOENT: uv");
    spawned.push({ argv, cwd: o.cwd, env: o.env });
    const c = fakeChild(4242);
    children.push(c);
    if (options.endsWith !== undefined) c.end(options.endsWith);
    return c as Child;
  };
  const e: LauncherEdges = {
    spawn,
    exists: async (p) => files.has(p),
    freePort: async () => ports.shift() ?? 50999,
    randomBytes: (n) => new Uint8Array(n).fill(0xab),
    fetch: async (url, init) => {
      health.push({ url, secret: new Headers(init.headers).get("x-fundera-secret") });
      if (clock < (options.healthAfter ?? 0)) throw new Error("connection refused");
      return new Response("{}", { status: 200 });
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    baseEnv: { PATH: "/bin", FUNDERA_SECRET: "old", HOME: "/h" },
    log: (l) => lines.push(l),
  };
  return { e, spawned, children, health, lines, clock: () => clock };
}

const SECRET = "ab".repeat(32);

test("starts fundera with uv from an argument list, a fresh secret only in its env, and the Lean project", async () => {
  const s = edges({ healthAfter: 500 });
  const math = await startMath(s.e, { serviceDir: "/svc" });
  expect(math).not.toBeNull();
  expect(math!.url).toBe("http://127.0.0.1:50123");
  expect(math!.secret).toBe(SECRET);
  expect(s.spawned).toEqual([
    { argv: ["uv", "run", "python", "-m", "fundera", "--port", "50123"], cwd: "/svc", env: { PATH: "/bin", HOME: "/h", FUNDERA_SECRET: SECRET, FUNDERA_LEAN_PROJECT: "/svc/lean-project" } },
  ]);
  expect(s.spawned[0]!.argv.join(" ")).not.toContain(SECRET);
  expect(s.health.every((h) => h.url === "http://127.0.0.1:50123/health" && h.secret === SECRET)).toBe(true);
  expect(s.health.length).toBe(3);
  expect(s.lines.join("\n")).not.toContain(SECRET);
  math!.stop();
  expect(s.children[0]!.kills).toBe(1);
});

test("no Lean project folder: FUNDERA_LEAN_PROJECT is not set", async () => {
  const s = edges({ files: ["/svc/pyproject.toml"] });
  await startMath(s.e, { serviceDir: "/svc" });
  expect("FUNDERA_LEAN_PROJECT" in s.spawned[0]!.env).toBe(false);
});

test("a reserved port is never taken", async () => {
  const s = edges({ ports: [8791, 8790, 50200] });
  expect((await startMath(s.e, { serviceDir: "/svc" }))!.url).toBe("http://127.0.0.1:50200");
});

test("no service, no uv, an early end or no health in time: one plain line, no math", async () => {
  const none = edges({ files: [] });
  expect(await startMath(none.e, { serviceDir: "/svc" })).toBeNull();
  expect(none.lines).toEqual(["lara-server: the math service is not at /svc; going on without math"]);
  expect(none.spawned).toEqual([]);

  const noUv = edges({ spawnThrows: true });
  expect(await startMath(noUv.e, { serviceDir: "/svc" })).toBeNull();
  expect(noUv.lines).toEqual(["lara-server: uv could not be started (is it installed and on PATH?); going on without math"]);

  const slow = edges({ healthAfter: Number.POSITIVE_INFINITY });
  expect(await startMath(slow.e, { serviceDir: "/svc", timeoutMs: 1000 })).toBeNull();
  expect(slow.children[0]!.kills).toBe(1);
  expect(slow.lines).toEqual(["lara-server: the math service was not ready within 1 s; going on without math"]);

  const early = edges({ healthAfter: Number.POSITIVE_INFINITY, endsWith: 1 });
  expect(await startMath(early.e, { serviceDir: "/svc" })).toBeNull();
  expect(early.lines.at(-1)).toBe("lara-server: the math service ended before it was ready (exit 1); going on without math");
});

test("childEnv drops an inherited secret; serverEnv gives the door the child's address and secret", () => {
  expect(childEnv({ FUNDERA_SECRET: "old", FUNDERA_LEAN_PROJECT: "/x", A: "1", B: undefined }, "new", null)).toEqual({ A: "1", FUNDERA_SECRET: "new" });
  const base = (n: string) => (n === "X" ? "x" : n === "FUNDERA_SECRET" ? "outer" : undefined);
  const env = serverEnv(base, { url: "http://127.0.0.1:5", secret: "s", pid: 1, stop: () => undefined });
  expect([env("FUNDERA_SECRET"), env("FUNDERA_URL"), env("X")]).toEqual(["s", "http://127.0.0.1:5", "x"]);
  expect(serverEnv(base, null)("FUNDERA_SECRET")).toBe("outer");
});

function upHarness(options: { noMath?: boolean; serverFails?: boolean } = {}) {
  const child = { kills: 0 };
  const signals = new Map<string, () => void>();
  const exits: Array<() => void> = [];
  const codes: number[] = [];
  const lines: string[] = [];
  let serverStops = 0;
  let envSeen: ((n: string) => string | undefined) | null = null;
  let mathStarts = 0;
  const run = runUp({
    noMath: options.noMath ?? false,
    startMath: async () => {
      mathStarts += 1;
      return { url: "http://127.0.0.1:5", secret: "s", pid: 9, stop: () => (child.kills += 1) };
    },
    startServer: async (env) => {
      envSeen = env;
      if (options.serverFails) throw new Error("port in use");
      return { stop: () => (serverStops += 1) };
    },
    baseEnv: () => undefined,
    onSignal: (sig, h) => signals.set(sig, h),
    onExit: (h) => exits.push(h),
    exit: (code) => codes.push(code),
    log: (l) => lines.push(l),
  });
  return { run, child, signals, exits, codes, lines, serverStops: () => serverStops, env: () => envSeen, mathStarts: () => mathStarts };
}

test("up: SIGTERM or SIGINT stops the server and kills the child once; exit kills it too", async () => {
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    const h = upHarness();
    await h.run;
    expect(h.env()!("FUNDERA_URL")).toBe("http://127.0.0.1:5");
    h.signals.get(sig)!();
    for (const e of h.exits) e();
    expect([h.serverStops(), h.child.kills, h.codes]).toEqual([1, 1, [0]]);
  }
  const plain = upHarness();
  await plain.run;
  for (const e of plain.exits) e();
  expect(plain.child.kills).toBe(1);
});

test("up: a server that cannot start kills the child and exits 1; --no-math starts no child", async () => {
  const h = upHarness({ serverFails: true });
  await h.run;
  expect([h.child.kills, h.codes, h.lines]).toEqual([1, [1], ["lara-server: port in use"]]);
  const none = upHarness({ noMath: true });
  await none.run;
  expect(none.mathStarts()).toBe(0);
  expect(none.env()!("FUNDERA_URL")).toBeUndefined();
});
