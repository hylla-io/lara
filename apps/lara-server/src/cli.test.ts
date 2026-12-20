import { expect, test } from "bun:test";
import { parsePairLink } from "lara-delat";
import { parseCommand, runDeviceCommand, takeExitWithParent, watchParent } from "./cli.ts";
import { createDeviceRegistry } from "./devices.ts";
import { memoryDeviceFiles } from "./test-fakes.ts";

test("commands, case by case", () => {
  expect(parseCommand(["--port", "0"]).kind).toBe("serve");
  expect(parseCommand(["pair", "--base", "https://m.t.ts.net", "--label", "My iPad", "--data", "/d"])).toEqual({ kind: "pair", base: "https://m.t.ts.net", label: "My iPad", dataDir: "/d" });
  const up = parseCommand(["up", "--port", "0", "--no-math"]);
  expect(up.kind === "up" && up.noMath && up.args.port === 0).toBe(true);
  const upMath = parseCommand(["up"]);
  expect(upMath.kind === "up" && !upMath.noMath).toBe(true);
  expect(() => parseCommand(["up", "--nope"])).toThrow();
  expect(parseCommand(["devices"])).toEqual({ kind: "devices", dataDir: null });
  expect(parseCommand(["revoke", "abc", "--data", "/d"])).toEqual({ kind: "revoke", id: "abc", dataDir: "/d" });
  for (const bad of [["pair"], ["pair", "--base"], ["revoke"], ["revoke", "a", "b"], ["devices", "x"], ["devices", "--label", "x"]]) {
    expect(() => parseCommand(bad)).toThrow();
  }
});

test("pair prints the link once; devices never prints the secret; revoke", async () => {
  const devices = createDeviceRegistry({ files: memoryDeviceFiles() });
  const lines: string[] = [];
  const opts = { devices, out: (l: string) => lines.push(l), randomBytes: (n: number) => new Uint8Array(n).fill(n), now: () => 0 };
  expect(await runDeviceCommand({ kind: "pair", base: "https://m.t.ts.net", label: "iPad", dataDir: null }, opts)).toBe(0);
  const link = lines.find((l) => l.startsWith("ro-applet://"))!;
  const { device, secret } = parsePairLink(link);
  lines.length = 0;
  await runDeviceCommand({ kind: "devices", dataDir: null }, opts);
  expect(lines).toEqual([device + "  active   1970-01-01T00:00:00.000Z  iPad"]);
  expect(lines.join("\n")).not.toContain(secret);
  lines.length = 0;
  expect(await runDeviceCommand({ kind: "revoke", id: device, dataDir: null }, opts)).toBe(0);
  expect(await runDeviceCommand({ kind: "revoke", id: "nobody", dataDir: null }, opts)).toBe(1);
  expect(lines.join("\n")).not.toContain(secret);
});

test("the exit-with-parent flag is off unless given, and leaves the rest of argv alone", () => {
  expect(takeExitWithParent(["--port", "0"])).toEqual({ argv: ["--port", "0"], on: false });
  expect(takeExitWithParent(["--port", "0", "--exit-when-stdin-closes"])).toEqual({ argv: ["--port", "0"], on: true });
});

test("watchParent fires once when stdin ends, or when the parent id changes, and not before", async () => {
  const gone: string[] = [];
  let ppid = 50;
  let end!: () => void;
  const stdin = new ReadableStream<Uint8Array>({ start: (c) => void (end = () => c.close()) });
  const stop = watchParent({ stdin, ppid: () => ppid, onGone: () => gone.push("gone"), pollMs: 5 });
  await Bun.sleep(30);
  expect(gone).toEqual([]);
  end();
  while (gone.length === 0) await Bun.sleep(5);
  ppid = 1;
  await Bun.sleep(30);
  expect(gone).toEqual(["gone"]);
  stop();

  const byId: string[] = [];
  const quiet = new ReadableStream<Uint8Array>({ start: () => undefined });
  let pid = 7;
  const stop2 = watchParent({ stdin: quiet, ppid: () => pid, onGone: () => byId.push("gone"), pollMs: 5 });
  pid = 1;
  while (byId.length === 0) await Bun.sleep(5);
  stop2();
  expect(byId).toEqual(["gone"]);
});
