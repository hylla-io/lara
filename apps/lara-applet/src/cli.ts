/**
 * bun apps/lara-applet/src/cli.ts pack --out <folder> [--name lara] [--version <v>] [--site <folder>] [--max-bytes <n>] [--reviewed <file:line,...>]
 * bun apps/lara-applet/src/cli.ts verify <folder> [--name <paired name>] [--max-bytes <n>]
 *
 * pack builds Lära's page (or takes a built --site folder), packs it into --out and prints the
 * manifest's head and the total size. --out must be outside git's tracked files or ignored.
 */
import { PackError } from "./bundle.ts";
import { checkOutPlace, type GitRunner } from "./out-place.ts";
import { pack, type SiteBuild } from "./pack.ts";
import { verify } from "./verify.ts";

export const USAGE = [
  "usage:",
  "  bun apps/lara-applet/src/cli.ts pack --out <folder> [--name lara] [--version <v>] [--site <folder>] [--max-bytes <n>] [--reviewed <file:line,...>]",
  "  bun apps/lara-applet/src/cli.ts verify <folder> [--name <paired name>] [--max-bytes <n>]",
].join("\n");

export interface CliDeps {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly git: GitRunner;
  /** Builds Lära's page when no --site is given. */
  readonly build: () => Promise<SiteBuild>;
}

type Flags = { positional: string[]; values: Map<string, string> };

function parseFlags(args: readonly string[], allowed: readonly string[]): Flags {
  const positional: string[] = [];
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    if (!allowed.includes(a)) throw new Error("unknown option " + a);
    const v = args[++i];
    if (v === undefined || v.startsWith("--")) throw new Error(a + " needs a value");
    values.set(a, v);
  }
  return { positional, values };
}

function byteCap(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  if (!/^[1-9][0-9]{0,11}$/.test(text)) throw new Error("--max-bytes must be a whole number of bytes");
  return Number(text);
}

/** Runs one command; resolves the exit code (0 done, 1 refused or failed, 2 bad usage). */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = argv;
  let flags: Flags;
  try {
    if (command === "pack") flags = parseFlags(rest, ["--out", "--name", "--version", "--site", "--max-bytes", "--reviewed"]);
    else if (command === "verify") flags = parseFlags(rest, ["--name", "--max-bytes"]);
    else throw new Error(command === undefined ? "no command" : "unknown command " + command);
    byteCap(flags.values.get("--max-bytes"));
  } catch (e) {
    deps.err((e as Error).message + "\n" + USAGE);
    return 2;
  }
  const maxBytes = byteCap(flags.values.get("--max-bytes"));
  const cap = maxBytes === undefined ? {} : { maxBytes };

  if (command === "verify") {
    const dir = flags.positional[0];
    if (dir === undefined || flags.positional.length > 1) {
      deps.err("verify takes one folder\n" + USAGE);
      return 2;
    }
    const name = flags.values.get("--name");
    const r = await verify(dir, { ...cap, ...(name === undefined ? {} : { name }) });
    if (r.ok) {
      deps.out("ok: " + r.manifest!.name + " " + r.manifest!.version + ", " + r.manifest!.files.length + " files, " + r.totalBytes + " bytes");
      return 0;
    }
    deps.err("the bundle fails its checks:");
    for (const p of r.problems) deps.err("  " + p);
    return 1;
  }

  const outArg = flags.values.get("--out");
  if (outArg === undefined || flags.positional.length > 0) {
    deps.err("pack needs --out <folder> and takes no other words\n" + USAGE);
    return 2;
  }
  const place = await checkOutPlace(outArg, deps.git);
  if (!place.ok) {
    deps.err("refused: " + place.reason);
    return 1;
  }
  const site = flags.values.get("--site");
  const version = flags.values.get("--version");
  const reviewedText = flags.values.get("--reviewed");
  const reviewed = reviewedText === undefined ? {} : { reviewed: reviewedText.split(",").map((s) => s.trim()).filter((s) => s !== "") };
  try {
    const source = site !== undefined ? { siteDir: site } : { build: await deps.build() };
    const r = await pack({ ...source, ...cap, out: place.path, name: flags.values.get("--name") ?? "lara", ...(version === undefined ? {} : { version }), ...reviewed });
    deps.out("packed " + r.manifest.files.length + " files into " + r.out);
    deps.out("manifest head:");
    for (const line of r.manifestText.split("\n").slice(0, 12)) deps.out("  " + line);
    deps.out("total: " + r.totalBytes + " bytes (" + (r.totalBytes / 1024).toFixed(1) + " KiB)");
    deps.out("network references: none");
    if (r.unchecked.length > 0) {
      deps.out("network calls the scan cannot judge, passed as reviewed: " + r.unchecked.length);
      for (const u of r.unchecked.slice(0, 20)) deps.out("  " + u.file + ":" + u.line + " " + u.text.replace(/\s+/g, " "));
    }
    return 0;
  } catch (e) {
    if (e instanceof PackError) {
      deps.err(e.message);
      return 1;
    }
    deps.err("pack failed: " + (e as Error).message);
    return 1;
  }
}

async function realGit(args: readonly string[]): Promise<{ code: number; stdout: string }> {
  const p = Bun.spawn(["git", ...args], { stdout: "pipe", stderr: "ignore" });
  const stdout = await new Response(p.stdout).text();
  return { code: await p.exited, stdout };
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2), {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    git: realGit,
    // Loaded only for a pack without --site, so verify never builds the page.
    build: async () => (await import("./lara-site.ts")).laraSiteBuild,
  });
  process.exit(code);
}
