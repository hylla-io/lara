import { expect, test } from "bun:test";
import { type Child, childEnv, isReservedPort, type LauncherEdges, RESERVED_PORTS, runUp, serverEnv, type Spawn, startMath, STOP_SIGNALS } from "./launcher.ts";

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

test("no port from 8790 to 8799 is ever given to the math child", async () => {
  expect(RESERVED_PORTS).toEqual([8790, 8791, 8792, 8793, 8794, 8795, 8796, 8797, 8798, 8799]);
  expect([8789, 8790, 8795, 8799, 8800].map(isReservedPort)).toEqual([false, true, true, true, false]);
  const s = edges({ ports: [8792, 8795, 8799, 8793, 50200] });
  expect((await startMath(s.e, { serviceDir: "/svc" }))!.url).toBe("http://127.0.0.1:50200");
  expect(s.spawned.map((x) => x.argv.at(-1))).toEqual(["50200"]);
  const stuck = edges({ ports: Array.from({ length: 20 }, () => 8792) });
  expect(await startMath(stuck.e, { serviceDir: "/svc" })).toBeNull();
  expect(stuck.spawned).toEqual([]);
  expect(stuck.lines).toEqual(["lara-server: no free port for the math service outside 8790 to 8799; going on without math"]);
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
  expect(childEnv({ FUNDERA_SECRET: "old", FUNDERA_LEAN_PROJECT: "/x", PATH: "/bin", B: undefined }, "new", null)).toEqual({ PATH: "/bin", FUNDERA_SECRET: "new" });
  const base = (n: string) => (n === "X" ? "x" : n === "FUNDERA_SECRET" ? "outer" : undefined);
  const env = serverEnv(base, { url: "http://127.0.0.1:5", secret: "s", pid: 1, stop: () => undefined });
  expect([env("FUNDERA_SECRET"), env("FUNDERA_URL"), env("X")]).toEqual(["s", "http://127.0.0.1:5", "x"]);
  expect(serverEnv(base, null)("FUNDERA_SECRET")).toBe("outer");
});

test("childEnv is minimal: the path, home, locale and what uv and elan read; never the reader's keys or any credential", () => {
  const base = {
    PATH: "/bin",
    HOME: "/h",
    USER: "me",
    TMPDIR: "/t",
    LANG: "sv_SE.UTF-8",
    LC_ALL: "sv_SE.UTF-8",
    LC_CTYPE: "UTF-8",
    UV_CACHE_DIR: "/c",
    UV_PYTHON: "3.12",
    ELAN_HOME: "/e",
    XDG_CACHE_HOME: "/x",
    OPENROUTER_API_KEY: "sk-or-never",
    ANTHROPIC_API_KEY: "sk-ant-never",
    UV_PUBLISH_TOKEN: "never",
    UV_INDEX_PASSWORD: "never",
    GITHUB_TOKEN: "never",
    AWS_SECRET_ACCESS_KEY: "never",
    SHELL: "/bin/zsh",
    EDITOR: "vi",
    NODE_OPTIONS: "--x",
  };
  const env = childEnv(base, "s", "/svc/lean-project");
  expect(env).toEqual({
    PATH: "/bin",
    HOME: "/h",
    USER: "me",
    TMPDIR: "/t",
    LANG: "sv_SE.UTF-8",
    LC_ALL: "sv_SE.UTF-8",
    LC_CTYPE: "UTF-8",
    UV_CACHE_DIR: "/c",
    UV_PYTHON: "3.12",
    ELAN_HOME: "/e",
    XDG_CACHE_HOME: "/x",
    FUNDERA_SECRET: "s",
    FUNDERA_LEAN_PROJECT: "/svc/lean-project",
  });
  expect(JSON.stringify(env)).not.toContain("never");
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
    startMath: async (_track) => {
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

/**
 * "up" over the real startMath with the fake spawn: a stop can come at each stage, and the child
 * is killed at every one.
 */
function stagedUp(stage: "health" | "server" | "running", how: "signal" | "exit", sig: (typeof STOP_SIGNALS)[number] = "SIGTERM") {
  const s = edges({ healthAfter: 500 });
  const signals = new Map<string, () => void>();
  const exits: Array<() => void> = [];
  const codes: number[] = [];
  let serverStarts = 0;
  let serverStops = 0;
  const stop = (): void => {
    if (how === "signal") signals.get(sig)!();
    else for (const e of exits) e();
  };
  let stoppedInHealth = false;
  const fetch = s.e.fetch;
  const e: LauncherEdges = {
    ...s.e,
    fetch: async (url, init) => {
      // The first health poll, while uv is still making the service ready.
      if (stage === "health" && !stoppedInHealth) {
        stoppedInHealth = true;
        stop();
      }
      return fetch(url, init);
    },
  };
  const run = runUp({
    noMath: false,
    startMath: (track) => startMath(e, { serviceDir: "/svc", onChild: track }),
    startServer: async () => {
      serverStarts += 1;
      if (stage === "server") stop();
      return { stop: () => (serverStops += 1) };
    },
    baseEnv: () => undefined,
    onSignal: (name, h) => signals.set(name, h),
    onExit: (h) => exits.push(h),
    exit: (code) => codes.push(code),
    log: () => undefined,
  });
  return { run, s, signals, codes, stop, serverStarts: () => serverStarts, serverStops: () => serverStops };
}

test("up: the signal handlers and the exit hook are in place before the child is spawned", async () => {
  const h = stagedUp("running", "signal");
  // Before the first await finishes, every handler is registered and nothing is spawned yet.
  expect([...h.signals.keys()].sort()).toEqual(["SIGHUP", "SIGINT", "SIGTERM"]);
  expect(h.s.spawned.length).toBe(0);
  await h.run;
  expect(h.s.spawned.length).toBe(1);
});

test("up: a stop during the health wait kills the child and starts no server", async () => {
  for (const how of ["signal", "exit"] as const) {
    const h = stagedUp("health", how);
    await h.run;
    expect({ how, kills: h.s.children[0]!.kills, serverStarts: h.serverStarts() }).toEqual({ how, kills: 1, serverStarts: 0 });
  }
  for (const sig of STOP_SIGNALS) {
    const h = stagedUp("health", "signal", sig);
    await h.run;
    expect({ sig, kills: h.s.children[0]!.kills, codes: h.codes }).toEqual({ sig, kills: 1, codes: [0] });
  }
});

test("up: a stop while the server starts kills the child, and the server is stopped once it is up", async () => {
  for (const how of ["signal", "exit"] as const) {
    const h = stagedUp("server", how);
    await h.run;
    expect({ how, kills: h.s.children[0]!.kills }).toEqual({ how, kills: 1 });
    if (how === "signal") expect(h.serverStops()).toBe(1);
  }
});

test("up: a stop once running stops the server and kills the child once, for each signal", async () => {
  for (const sig of STOP_SIGNALS) {
    const h = stagedUp("running", "signal", sig);
    await h.run;
    expect(h.s.children[0]!.kills).toBe(0);
    h.stop();
    h.stop();
    expect({ sig, kills: h.s.children[0]!.kills, serverStops: h.serverStops() >= 1, codes: h.codes[0] }).toEqual({ sig, kills: 1, serverStops: true, codes: 0 });
  }
  const viaExit = stagedUp("running", "exit");
  await viaExit.run;
  viaExit.stop();
  expect(viaExit.s.children[0]!.kills).toBe(1);
});
