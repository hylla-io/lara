import { expect, test } from "bun:test";

const src = new URL("./", import.meta.url).pathname;

/** Every file reachable from an entry by static relative imports, and every bare package it names. */
async function reach(entry: string): Promise<{ files: Set<string>; packages: Set<string> }> {
  const files = new Set<string>();
  const packages = new Set<string>();
  const todo = [entry];
  while (todo.length > 0) {
    const path = todo.pop() ?? "";
    if (files.has(path)) continue;
    files.add(path);
    const text = await Bun.file(path).text();
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)[^"';]*?from\s*"([^"]+)"|import\(\s*"([^"]+)"\s*\)/g)) {
      const spec = m[1] ?? m[2] ?? "";
      if (spec.startsWith(".")) todo.push(new URL(spec, "file://" + path).pathname);
      else packages.add(spec);
    }
  }
  return { files, packages };
}

test("the main entry reaches no math code and no kvot, so a user without math pays nothing", async () => {
  const { files, packages } = await reach(src + "index.ts");
  expect([...packages]).toEqual([]);
  expect([...files].some((f) => f.includes("/math/") || f.includes("completing-square"))).toBe(false);
});

test("the math and demo entries do reach kvot", async () => {
  expect((await reach(src + "math/index.ts")).packages.has("kvot")).toBe(true);
  expect((await reach(src + "demo/all.ts")).packages.has("kvot")).toBe(true);
});

test("package.json names the subpaths", async () => {
  const pkg = (await Bun.file(src + "../package.json").json()) as { exports: Record<string, string> };
  expect(pkg.exports).toEqual({ ".": "./src/index.ts", "./math": "./src/math/index.ts", "./demo": "./src/demo/all.ts", "./explainer": "./src/explainer/index.ts" });
});

test("the subpaths resolve by package name", async () => {
  const m = await import("@hylla-io/paj/math");
  for (const n of ["math", "writeOn", "morph", "highlight", "carryIds", "canvasGlyphs", "completingSquareScene"]) expect([n, n in m]).toEqual([n, true]);
  const d = await import("@hylla-io/paj/demo");
  expect(d.demoScenes.map((s) => s.title)).toEqual([
    "The unit circle draws a sine wave",
    "Completing the square",
    "The derivative is a slope",
    "A matrix moves the plane",
    "Sine from the unit circle",
  ]);
  const x = await import("@hylla-io/paj/explainer");
  for (const n of ["validateExplainer", "parseExplainer", "explainerScene", "formatSpec", "explainerText"]) expect([n, n in x]).toEqual([n, true]);
  const e = await import("@hylla-io/paj/math");
  for (const n of ["makeDerivative", "makeMatrix", "makeUnitCircle", "sequence", "validateSpec", "buildSpec", "editSpec"]) expect([n, n in e]).toEqual([n, true]);
});
