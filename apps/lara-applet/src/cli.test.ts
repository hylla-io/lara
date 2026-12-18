import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CliDeps, runCli } from "./cli.ts";

const roots: string[] = [];
afterAll(async () => {
  for (const d of roots) await rm(d, { recursive: true, force: true });
});

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function deps(site: ReadonlyMap<string, Uint8Array>, inRepo = false): CliDeps & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    out: (l) => lines.push(l),
    err: (l) => errors.push(l),
    git: async (args) => (args[2] === "rev-parse" && inRepo ? { code: 0, stdout: args[1]! } : { code: 1, stdout: "" }),
    build: async () => async () => site,
  };
}

const goodSite = new Map([["index.html", enc('<script src="assets/a.js"></script>')], ["assets/a.js", enc('fetch("/api/x")')]]);

test("pack then verify, through the command words", async () => {
  const d = await mkdtemp(join(tmpdir(), "lara-applet-cli-"));
  roots.push(d);
  const p = deps(goodSite);
  expect(await runCli(["pack", "--out", join(d, "b")], p)).toBe(0);
  expect(p.lines.join("\n")).toMatch(/"name": "lara"/);
  expect(p.lines.join("\n")).toMatch(/total: \d+ bytes/);
  const v = deps(goodSite);
  expect(await runCli(["verify", join(d, "b"), "--name", "lara"], v)).toBe(0);
  expect(v.lines[0]).toMatch(/^ok: lara [0-9a-f]{16}, 2 files/);
  const w = deps(goodSite);
  expect(await runCli(["verify", join(d, "b"), "--name", "other"], w)).toBe(1);
});

test("a site that reaches out fails the pack with the list", async () => {
  const d = await mkdtemp(join(tmpdir(), "lara-applet-cli-"));
  roots.push(d);
  const p = deps(new Map([["index.html", enc('<script src="https://cdn.example.com/x.js"></script>')]]));
  expect(await runCli(["pack", "--out", join(d, "b")], p)).toBe(1);
  expect(p.errors.join("\n")).toContain("index.html:1 absolute-url https://cdn.example.com/x.js");
});

test("an out folder inside a work tree that git does not ignore is refused", async () => {
  const d = await mkdtemp(join(tmpdir(), "lara-applet-cli-"));
  roots.push(d);
  const p = deps(goodSite, true);
  expect(await runCli(["pack", "--out", join(d, "b")], p)).toBe(1);
  expect(p.errors.join()).toMatch(/^refused: /);
});

test("bad words give the usage", async () => {
  for (const argv of [[], ["nope"], ["pack"], ["pack", "--out"], ["pack", "--out", "x", "--odd", "1"], ["verify"], ["pack", "--out", "x", "--max-bytes", "lots"]]) {
    const p = deps(goodSite);
    expect({ argv, code: await runCli(argv, p) }).toEqual({ argv, code: 2 });
    expect(p.errors.join()).toMatch(/usage/);
  }
});
