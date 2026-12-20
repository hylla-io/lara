/**
 * The server program's subcommands: up (the server with the math service), pair, devices and
 * revoke. With none, it serves.
 * The pairing link goes to the terminal once, through out(), and nowhere else.
 */
import { join } from "node:path";
import { createDeviceRegistry, type DeviceRegistry, nodeDeviceFiles } from "./devices.ts";
import { parseArgs, type ServerArgs, USAGE } from "./rules.ts";

export type Command =
  | { readonly kind: "serve"; readonly args: ServerArgs }
  | { readonly kind: "up"; readonly args: ServerArgs; readonly noMath: boolean }
  | { readonly kind: "pair"; readonly base: string; readonly label: string; readonly dataDir: string | null }
  | { readonly kind: "devices"; readonly dataDir: string | null }
  | { readonly kind: "revoke"; readonly id: string; readonly dataDir: string | null };

/** The flag a test harness gives the server so it can never outlive the process that started it. */
export const EXIT_WITH_PARENT_FLAG = "--exit-when-stdin-closes";

/** Takes the flag out of argv (off unless given), so the rest parses as before. */
export function takeExitWithParent(argv: readonly string[]): { readonly argv: string[]; readonly on: boolean } {
  return { argv: argv.filter((a) => a !== EXIT_WITH_PARENT_FLAG), on: argv.includes(EXIT_WITH_PARENT_FLAG) };
}

/**
 * Calls onGone once when the parent is gone, by two independent signs: stdin (a pipe the parent
 * holds the write end of) reaches its end, which the OS does however the parent dies, SIGKILL
 * included; or the parent's process id changes (the child was handed to init). Returns a stop.
 */
export function watchParent(edges: {
  readonly stdin: ReadableStream<Uint8Array>;
  readonly ppid: () => number;
  readonly onGone: () => void;
  readonly pollMs: number;
}): () => void {
  let fired = false;
  const gone = (): void => {
    if (fired) return;
    fired = true;
    edges.onGone();
  };
  const first = edges.ppid();
  const timer = setInterval(() => {
    if (edges.ppid() !== first) gone();
  }, edges.pollMs);
  const reader = edges.stdin.getReader();
  void (async () => {
    try {
      for (;;) if ((await reader.read()).done) break;
    } catch {
      // A broken pipe is the parent gone as well.
    }
    gone();
  })();
  return () => {
    fired = true;
    clearInterval(timer);
    void reader.cancel().catch(() => undefined);
  };
}

export function parseCommand(argv: readonly string[]): Command {
  const [first, ...rest] = argv;
  if (first === "up") {
    const noMath = rest.includes("--no-math");
    return { kind: "up", args: parseArgs(rest.filter((a) => a !== "--no-math")), noMath };
  }
  if (first !== "pair" && first !== "devices" && first !== "revoke") return { kind: "serve", args: parseArgs(argv) };
  let dataDir: string | null = null;
  let base: string | null = null;
  let label = "iPad";
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = (): string => {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(arg + " needs a value\n" + USAGE);
      return v;
    };
    if (arg === "--data") dataDir = value();
    else if (arg === "--base" && first === "pair") base = value();
    else if (arg === "--label" && first === "pair") label = value();
    else if (!arg.startsWith("--")) positional.push(arg);
    else throw new Error("unknown argument " + arg + "\n" + USAGE);
  }
  if (first === "pair") {
    if (base === null) throw new Error("pair needs --base https://<mac>.<tailnet>.ts.net[:port]\n" + USAGE);
    if (positional.length > 0) throw new Error("pair takes no other words\n" + USAGE);
    return { kind: "pair", base, label, dataDir };
  }
  if (first === "devices") {
    if (positional.length > 0) throw new Error("devices takes no other words\n" + USAGE);
    return { kind: "devices", dataDir };
  }
  if (positional.length !== 1) throw new Error("revoke needs one device id\n" + USAGE);
  return { kind: "revoke", id: positional[0]!, dataDir };
}

export function deviceRegistryAt(dataDir: string): DeviceRegistry {
  return createDeviceRegistry({ files: nodeDeviceFiles(join(dataDir, "devices.json")) });
}

/** Runs pair, devices or revoke; returns the exit code. */
export async function runDeviceCommand(
  command: Exclude<Command, { kind: "serve" } | { kind: "up" }>,
  options: { devices: DeviceRegistry; out: (line: string) => void; randomBytes: (n: number) => Uint8Array; now: () => number },
): Promise<number> {
  const { devices, out } = options;
  if (command.kind === "pair") {
    const { device, link } = await devices.pair({ label: command.label, base: command.base, randomBytes: options.randomBytes, now: options.now });
    out("Paired " + device.label + " as device " + device.id + ".");
    out("Paste this link in ro: Settings › Applets, or open it on the iPhone or iPad. It holds the device's secret and is shown only now:");
    out(link);
    return 0;
  }
  if (command.kind === "devices") {
    const list = await devices.list();
    if (list.length === 0) out("No devices are paired.");
    for (const d of list) out(d.id + "  " + (d.revoked ? "revoked" : "active ") + "  " + new Date(d.pairedAt).toISOString() + "  " + d.label);
    return 0;
  }
  if (await devices.revoke(command.id)) {
    out("Revoked " + command.id + ". Its requests are refused from now on.");
    return 0;
  }
  out("No device has the id " + command.id + ".");
  return 1;
}
