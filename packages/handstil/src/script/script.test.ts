import { tempDirSync, removeTempDirs } from "./test-tmp.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";

import { join } from "node:path";
import { BUILTIN_HAND } from "../builtin.ts";
import { HandError } from "../form.ts";
import { strokePath } from "../linje.ts";
import { fittedHand } from "../test-hands.ts";
import { write } from "../write.ts";
import { drawText, exportScript, packHand, type ScriptOptions, type ScriptResult, unpackHand } from "./index.ts";

afterAll(removeTempDirs);

type Module = { write(text: string, options: ScriptOptions): ScriptResult; characters: readonly string[]; name: string };

const dir = tempDirSync("handstil-script-");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function load(code: string, file: string): Promise<Module> {
  const path = join(dir, file);
  writeFileSync(path, code);
  return (await import(path)) as Module;
}

const TEXTS = ["Hello, world 42", "ginger & lime", "a\nb c"];
const SEEDS = [0, 1, 77, 0xffffffff];

describe("exportScript", () => {
  test("the module imports nothing and draws what the library draws, as JS and as TS", async () => {
    const out = await exportScript(BUILTIN_HAND, { name: "stand-in" });
    for (const code of [out.javascript, out.typescript]) {
      expect(code).not.toMatch(/(^|[;\s])import[\s{("']|\bimport\(|\brequire\(/);
    }
    const js = await load(out.javascript, "hand.js");
    const ts = await load(out.typescript, "hand.ts");
    expect(js.name).toBe("stand-in");
    expect(ts.characters).toEqual(Object.keys(BUILTIN_HAND.glyphs));
    for (const text of TEXTS) {
      for (const seed of SEEDS) {
        const lib = write(text, BUILTIN_HAND, { seed, size: 40 });
        const paths = lib.strokes.map((s) => strokePath(s, { profile: lib.widthProfile }).d);
        const a = js.write(text, { seed, size: 40 });
        expect(a.paths).toEqual(paths);
        expect(a).toEqual(drawText(text, BUILTIN_HAND, { seed, size: 40 }));
        expect(ts.write(text, { seed, size: 40 })).toEqual(a);
      }
    }
    // In a box, and loose, it still matches the library.
    const boxed = { seed: 3, size: 60, width: 300, height: 120, align: "center" as const, clean: 0.3 };
    expect(js.write("Fresh lemon and ginger", boxed)).toEqual(drawText("Fresh lemon and ginger", BUILTIN_HAND, boxed));
    // The size, for the report: the built-in hand's whole module, and its data alone.
    console.info(`handstil script bytes: js ${out.bytes.javascript}, ts ${out.bytes.typescript}, hand data ${out.bytes.hand}`);
    expect(out.bytes.javascript).toBeLessThan(80_000);
  });

  test("a fitted hand, with spread and shape modes, survives packing exactly", async () => {
    const hand = fittedHand();
    expect(unpackHand(JSON.parse(JSON.stringify(packHand(hand))))).toEqual({ ...hand });
    const js = await load((await exportScript(hand, { name: "fitted" })).javascript, "fitted.js");
    for (const seed of [2, 9]) {
      for (const clean of [1, 0.5, 0]) expect(js.write("lull all", { seed, clean })).toEqual(drawText("lull all", hand, { seed, clean }));
    }
  });

  test("a name that could break out of the header is refused", async () => {
    await expect(exportScript(BUILTIN_HAND, { name: "x */ alert(1) /*" })).rejects.toThrow(HandError);
    await expect(exportScript(BUILTIN_HAND, { name: "" })).rejects.toThrow(HandError);
  });
});
