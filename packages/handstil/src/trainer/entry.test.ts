import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import pkg from "../../package.json" with { type: "json" };

const src = resolve(import.meta.dir, "..");

/** Every module the file reaches by static import or re-export, inside the package and out. */
function reach(file: string, seen = new Set<string>(), outside = new Set<string>()): { files: Set<string>; outside: Set<string> } {
  if (seen.has(file)) return { files: seen, outside };
  seen.add(file);
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/g)) {
    const spec = m[1]!;
    if (spec.startsWith(".")) reach(join(dirname(file), spec), seen, outside);
    else outside.add(spec);
  }
  return { files: seen, outside };
}

test("the main entry reaches no DOM code", () => {
  const { files, outside } = reach(join(src, "index.ts"));
  expect([...files].filter((f) => f.includes("/trainer/"))).toEqual([]);
  expect([...outside].sort()).toEqual(["linje"]);
  for (const f of files) expect(readFileSync(f, "utf8")).not.toMatch(/\bdocument\.|HTMLElement|addEventListener/);
});

test("the trainer is its own subpath, holding the view", () => {
  expect(pkg.exports["./trainer"]).toBe("./src/trainer/index.ts");
  const { files, outside } = reach(join(src, "trainer", "index.ts"));
  expect([...files].some((f) => f.endsWith("dom.ts"))).toBe(true);
  expect(outside.has("linje/pen")).toBe(true);
});

test("the library imports only linje: the main and trainer entries reach no other package, and the main entry no applet or script code", () => {
  const main = reach(join(src, "index.ts"));
  const trainer = reach(join(src, "trainer", "index.ts"));
  const script = reach(join(src, "script", "index.ts"));
  expect([...main.files].filter((f) => f.includes("/trainer/") || f.includes("/script/"))).toEqual([]);
  for (const { outside } of [main, trainer, script]) {
    for (const spec of outside) expect(spec === "linje" || spec.startsWith("linje/")).toBe(true);
  }
  expect([...script.files].filter((f) => f.includes("/trainer/"))).toEqual([]);
  expect(pkg.exports["./script"]).toBe("./src/script/index.ts");
});
