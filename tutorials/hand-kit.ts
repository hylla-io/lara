/**
 * What the two tutorials on My hand share: reading the hand kept on the Mac, writing the walk's word, Next, a pen line
 * across a figure, and the way back to My hand's start.
 */
import { line } from "./handwriting.ts";
import type { Kit } from "./kit.ts";
import type { Locator } from "./pw.ts";
import { promptStrokes, promptText } from "./walk-writing.ts";

export type Stored = { hand?: unknown; progress?: { entries?: Record<string, { status?: string; samples?: unknown[] }>; walk?: { patches?: Record<string, unknown[]> } } | null };

export const stored = async (kit: Kit): Promise<Stored> => (await (await kit.page.request.get(kit.base + "/api/hand")).json()) as Stored;
export const patchesOf = async (kit: Kit, letter: string): Promise<unknown[]> => (await stored(kit)).progress?.walk?.patches?.[letter] ?? [];
export const viewOf = async (kit: Kit): Promise<number[]> => ((await kit.page.getAttribute(".walk-stage", "data-view")) ?? "0,0,1").split(",").map(Number);
export const turned = async (kit: Kit): Promise<number> => Number(await kit.page.getAttribute(".walk-handle", "aria-valuenow"));

/** Writes the word the walk asks for, with the Pencil, on its lines. */
export async function writeWord(kit: Kit): Promise<void> {
  await kit.write(await promptStrokes(kit.page), { on: ".walk-stage" });
  await kit.page.locator(".walk-again:visible").waitFor();
}

/** Next, and the walk asks for another word; the word written. */
export async function next(kit: Kit): Promise<string> {
  const was = await promptText(kit.page);
  await kit.tap(".walk-next");
  await kit.until("the next word", async () => (await promptText(kit.page)) !== was);
  return was;
}

/** A pen stroke through points on an element, given in fractions of its box; paced as kit.write's pace says. */
export async function acrossAt(kit: Kit, pace: number, selector: string, ...through: readonly (readonly [number, number])[]): Promise<void> {
  const box = await kit.page.locator(selector).boundingBox();
  if (box === null) throw new Error("no " + selector + " to draw on");
  const at = (p: readonly [number, number]): [number, number] => [box.width * p[0], box.height * p[1]];
  const stroke = through.slice(1).flatMap((p, i) => line(at(through[i]!), at(p), 10).slice(i === 0 ? 0 : 1));
  await kit.write([stroke], { on: selector, pace });
}

/** A pen stroke through points on an element, given in fractions of its box. */
export async function across(kit: Kit, selector: string, ...through: readonly (readonly [number, number])[]): Promise<void> {
  await acrossAt(kit, 1, selector, ...through);
}

/**
 * Points along the fitted shape (its longest line), from one share of its length to another, in fractions of the
 * figure's box: a part of the letter to rub out, then to draw again along the same curve.
 */
export async function alongFit(kit: Kit, from: number, to: number, n = 12): Promise<[number, number][]> {
  return kit.page.locator(".glyph-fig").evaluate(
    (svg, a) => {
      const box = svg.getBoundingClientRect();
      const paths = [...svg.querySelectorAll<SVGPathElement>("path.glyph-fit")].sort((x, y) => y.getTotalLength() - x.getTotalLength());
      const p = paths[0];
      const m = p?.getScreenCTM() ?? null;
      if (p === undefined || m === null) return [];
      const len = p.getTotalLength();
      const out: [number, number][] = [];
      for (let i = 0; i <= a.n; i++) {
        const q = p.getPointAtLength(len * (a.from + ((a.to - a.from) * i) / a.n));
        const s = new DOMPoint(q.x, q.y).matrixTransform(m);
        out.push([(s.x - box.left) / box.width, (s.y - box.top) / box.height]);
      }
      return out;
    },
    { from, to, n },
  );
}

/** Back to the start of My hand by the trail, then one of its rows. */
export async function row(kit: Kit, href: string, heading: string): Promise<void> {
  await kit.tap(kit.page.locator(".bar .crumbs a", { hasText: "My hand" }));
  await kit.page.locator("#start:not([hidden])").waitFor();
  await kit.tap('#start a.row[href="' + href + '"]');
  await kit.until("the place " + heading, async () => ((await kit.page.textContent("#place-h")) ?? "") === heading);
}

export const undoIn = (kit: Kit, scope: string): Locator => kit.page.locator(scope + " .btn", { hasText: /^Undo$/ });
