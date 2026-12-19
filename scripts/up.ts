#!/usr/bin/env bun
/**
 * bun run up: starts the notebook server (lara-server, with the math service) and the voice server
 * (lara-rost) as two child processes, from one settings file, lara.local.json at the repository's
 * root (git ignores it; lara.example.json shows its fields). With no file, both run on this Mac only.
 *
 * Keys are never read from the file, never put on a command line and never printed: the servers
 * inherit them from the shell that runs this. On Ctrl-C or SIGTERM both servers are stopped; when
 * one of them ends by itself, the other is stopped and this exits 1.
 *
 *   bun run up [--settings <file>]
 */
import { join } from "node:path";
import {
  addresses, buildCommands, childEnv, DEFAULT_SETTINGS, featuresOff, parseSettings, SETTINGS_FILE, SettingsError, tailscaleLines, type UpSettings,
} from "./up-settings.ts";

const ROOT = join(import.meta.dir, "..");
/** How long a server may take to answer its first page (the notebook builds its page at start). */
const READY_TIMEOUT_MS = 120_000;
/** How long a server may take to stop before it is killed. */
const STOP_TIMEOUT_MS = 10_000;

const say = (line: string): void => console.log(line);

function settingsPath(argv: readonly string[]): string {
  const i = argv.indexOf("--settings");
  if (i < 0) return join(ROOT, SETTINGS_FILE);
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) throw new SettingsError("--settings needs a file");
  return v;
}

async function readSettings(path: string): Promise<{ settings: UpSettings; found: boolean }> {
  const f = Bun.file(path);
  if (!(await f.exists())) return { settings: DEFAULT_SETTINGS, found: false };
  return { settings: parseSettings(await f.text(), path === join(ROOT, SETTINGS_FILE) ? SETTINGS_FILE : path), found: true };
}

/** True when nothing listens on 127.0.0.1:port: the probe binds it and lets go at once. */
function portFree(port: number): boolean {
  try {
    const probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response(null, { status: 404 }) });
    probe.stop(true);
    return true;
  } catch {
    return false;
  }
}

interface Child {
  readonly name: string;
  readonly proc: ReturnType<typeof Bun.spawn>;
  code: number | null;
  ended: boolean;
}

function start(name: string, argv: string[], env: Record<string, string>): Child {
  const proc = Bun.spawn(argv, { cwd: ROOT, env, stdin: "ignore", stdout: "inherit", stderr: "inherit" });
  const child: Child = { name, proc, code: null, ended: false };
  void proc.exited.then((code) => {
    child.code = code;
    child.ended = true;
  });
  return child;
}

/** Waits until the server answers its root page with 200; false when it ended first or took too long. */
async function ready(child: Child, port: number): Promise<boolean> {
  const until = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < until) {
    if (child.ended) return false;
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/", { signal: AbortSignal.timeout(2000) });
      await res.body?.cancel();
      if (res.status === 200) return true;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(250);
  }
  return false;
}

/** Stops a child this script started, by its handle: SIGTERM, then SIGKILL if it has not ended in time. */
async function stop(child: Child): Promise<void> {
  if (child.ended) return;
  child.proc.kill("SIGTERM");
  const ended = await Promise.race([child.proc.exited.then(() => true), Bun.sleep(STOP_TIMEOUT_MS).then(() => false)]);
  if (!ended) {
    child.proc.kill("SIGKILL");
    await child.proc.exited;
  }
}

async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    say("usage: bun run up [--settings <file>]   (settings: " + SETTINGS_FILE + " at the repository's root; see lara.example.json)");
    return 0;
  }
  let settings: UpSettings;
  let found: boolean;
  try {
    ({ settings, found } = await readSettings(settingsPath(argv)));
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    say("Lära: " + e.message);
    say("Nothing started.");
    return 2;
  }
  for (const port of [settings.server.port, settings.voices.port]) {
    if (!portFree(port)) {
      say("Lära is already running on port " + port + "; nothing started.");
      return 1;
    }
  }
  if (!found) say("No " + SETTINGS_FILE + ": running on this Mac only (127.0.0.1), with safe defaults. Copy lara.example.json to " + SETTINGS_FILE + " to change that.");

  const env = childEnv(settings, process.env);
  const commands = buildCommands(settings, { bun: process.execPath, root: ROOT });
  const children: Child[] = [];
  let stopping = false;
  let done: (code: number) => void = () => {};
  const finished = new Promise<number>((resolve) => (done = resolve));
  const stopAll = async (code: number): Promise<void> => {
    if (stopping) return;
    stopping = true;
    await Promise.all(children.map(stop));
    done(code);
  };
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      if (!stopping) say("Stopping Lära.");
      void stopAll(0);
    });
  }

  const server = start("notebook server", commands.server, env);
  children.push(server);
  const voices = start("voice server", commands.voices, env);
  children.push(voices);
  for (const child of children) {
    void child.proc.exited.then((code) => {
      if (stopping) return;
      // Ctrl-C in the terminal reaches the whole group: a server stopped by it is a stop, not a fault.
      if (child.proc.signalCode === "SIGINT") {
        say("Stopping Lära.");
        void stopAll(0);
        return;
      }
      const other = children.find((c) => c !== child)!;
      say("Lära: the " + child.name + " stopped (exit " + code + "); stopping the " + other.name + " too.");
      void stopAll(1);
    });
  }

  const [serverUp, voicesUp] = await Promise.all([ready(server, settings.server.port), ready(voices, settings.voices.port)]);
  if (stopping) return finished;
  if (!serverUp || !voicesUp) {
    say("Lära: the " + (!serverUp ? "notebook server" : "voice server") + " did not answer in time; stopping both.");
    await stopAll(1);
    return finished;
  }

  const at = addresses(settings);
  say("");
  say("Lära is up.");
  say("  Notebook: " + at.notebook.join("  or  "));
  say("  Voices:   " + at.voices.join("  or  "));
  if (settings.host !== null && settings.behindHttps) say("  The https addresses work once tailscale serve is set up (see the README): " + tailscaleLines(settings).join(" ; "));
  for (const line of featuresOff(settings, process.env)) say("  " + line);
  say("Press Ctrl-C to stop both.");
  return finished;
}

process.exit(await main(Bun.argv.slice(2)));
