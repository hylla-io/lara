/** A small flag reader for the two commands: --name value pairs, nothing else. */

export function parseFlags(argv: readonly string[], known: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    const value = argv[i + 1];
    if (name === undefined || !name.startsWith("--") || !known.includes(name.slice(2))) {
      throw new Error(`lara-rost: unknown argument ${JSON.stringify(name)}; known: ${known.map((k) => "--" + k).join(" ")}`);
    }
    if (value === undefined || value.startsWith("--")) throw new Error(`lara-rost: ${name} needs a value`);
    flags.set(name.slice(2), value);
  }
  return flags;
}

export function requireFlag(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (value === undefined) throw new Error(`lara-rost: --${name} is required`);
  return value;
}

export function numberFlag(flags: Map<string, string>, name: string, min: number, max: number): number | undefined {
  const raw = flags.get(name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`lara-rost: --${name} must be a number from ${min} to ${max}`);
  return n;
}

export function portFlag(flags: Map<string, string>): number {
  const n = Number(requireFlag(flags, "port"));
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error("lara-rost: --port must be a whole number from 1 to 65535");
  return n;
}
