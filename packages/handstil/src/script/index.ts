/**
 * handstil/script: a hand as one standalone module, with no imports, that writes text in it.
 * For a label or a page that must redraw text in a hand without the library: the module holds
 * the hand's data and the library's own writing code, bundled at call time by Bun.build from the
 * same source files, so it draws the same strokes as the library for the same seed.
 */
import { HandError, type Hand } from "../form.ts";
import { validateHand } from "../validate.ts";
import { packHand } from "./pack.ts";

export { createScript } from "./runtime.ts";
export { drawText, type ScriptOptions, type ScriptResult } from "./draw.ts";
export { type PackedGlyph, type PackedHand, packHand, unpackHand } from "./pack.ts";

export interface ExportedScript {
  /** A TypeScript module: the bundled code, then typed `write` and `characters` exports. */
  readonly typescript: string;
  /** The same as a JavaScript module. */
  readonly javascript: string;
  readonly bytes: { readonly typescript: number; readonly javascript: number; readonly hand: number };
}

/** A name for the header: letters, digits, spaces, dots, dashes and underscores. */
const NAME = /^[\p{L}\p{N} ._-]{1,64}$/u;

const ENTRY = "handstil-script:entry";

/** Types of the exported module, written out so a TypeScript user gets them without the library. */
const TYPES = `
export interface ScriptOptions {
  /** Unsigned 32-bit: the same seed writes the same strokes. */
  readonly seed: number;
  /** Units per em; in a box, the largest size tried. */
  readonly size?: number;
  /** A box width: the text is broken into lines and shrunk until it fits. */
  readonly width?: number;
  readonly height?: number;
  readonly align?: "left" | "center" | "right";
  /** 0..1: 1 tidy (default), toward 0 as loose as the person's samples. */
  readonly clean?: number;
  /** Title of the SVG for a screen reader; default the text. */
  readonly title?: string;
}
export interface CharBox {
  readonly index: number;
  readonly char: string;
  readonly key: string | undefined;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly baseline: number;
  readonly ink: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } | undefined;
  readonly joined: boolean;
}
export interface ScriptResult {
  readonly svg: string;
  readonly paths: readonly string[];
  readonly width: number;
  readonly height: number;
  readonly boxes: readonly CharBox[];
  readonly size: number;
  readonly fits: boolean;
}
`;

const byteLength = (s: string): number => new Blob([s]).size;

/**
 * Builds the standalone module for a hand. Runs under Bun: Bun.build bundles the library's
 * script runtime and the packed hand into one minified ES module, with nothing imported.
 * Left out to keep it small: training, fitting, adjusting, math layout, validation of the hand
 * (it was validated here), and writing along a path.
 */
export async function exportScript(hand: Hand, options: { name: string }): Promise<ExportedScript> {
  if (typeof options.name !== "string" || !NAME.test(options.name)) {
    throw new HandError({ path: "name", problem: "must be 1 to 64 letters, digits, spaces, dots, dashes or underscores" });
  }
  const checked = validateHand(hand);
  if (typeof Bun === "undefined") throw new HandError({ path: "exportScript", problem: "builds with Bun.build, so it runs under Bun" });
  const packed = JSON.stringify(packHand(checked));
  const runtime = `${import.meta.dir}/runtime.ts`;
  const contents =
    `import { createScript } from ${JSON.stringify(runtime)};\n` +
    `const s = createScript(${packed});\n` +
    `export const write = s.write;\nexport const characters = s.characters;\nexport const name = ${JSON.stringify(options.name)};\n`;
  const built = await Bun.build({
    entrypoints: [ENTRY],
    target: "browser",
    format: "esm",
    minify: true,
    plugins: [
      {
        name: "handstil-script",
        setup(build) {
          build.onResolve({ filter: /^handstil-script:entry$/ }, () => ({ path: "entry", namespace: "handstil-script" }));
          build.onLoad({ filter: /.*/, namespace: "handstil-script" }, () => ({ loader: "js", contents }));
        },
      },
    ],
  });
  const out = built.outputs[0];
  if (!built.success || !out) throw new HandError({ path: "exportScript", problem: `the bundle failed: ${built.logs.map(String).join("; ").slice(0, 300)}` });
  const body = (await out.text()).trim();
  const exports = /export\s*\{([^}]*)\};?$/.exec(body);
  if (!exports) throw new HandError({ path: "exportScript", problem: "the bundle ended without its exports" });
  const local = new Map(
    exports[1]!.split(",").map((pair) => {
      const [inner, outer] = pair.trim().split(/\s+as\s+/);
      return [outer ?? inner!, inner!] as const;
    }),
  );
  const header = `/* ${options.name}: a hand from handstil, written as text by write(text, { seed }). Generated; imports nothing. */\n`;
  const javascript = `${header}${body}\n`;
  const code = body.slice(0, exports.index);
  const typescript =
    `${header}// @ts-nocheck -- the bundled body is the library's compiled code; the typed exports below are the interface.\n` +
    `${code}\n${TYPES}` +
    `export const name: string = ${local.get("name")};\n` +
    `export const characters: readonly string[] = ${local.get("characters")};\n` +
    `export function write(text: string, options: ScriptOptions): ScriptResult {\n  return ${local.get("write")}(text, options);\n}\n`;
  return { typescript, javascript, bytes: { typescript: byteLength(typescript), javascript: byteLength(javascript), hand: byteLength(packed) } };
}
