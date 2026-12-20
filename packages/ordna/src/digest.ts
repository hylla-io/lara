/**
 * The scene digest: the page as the agent sees it, as compact JSON. Sections, loose ink groups,
 * text boxes, neat layers and portals, each named by the reference an action uses; numbers in
 * whole page units. It is budgeted: items go in biggest and nearest the screen's middle first
 * until the cap in characters, a long text is cut first, and what was left out is counted.
 * One picture (the part on screen) may go with it: the caller supplies it; it is not counted
 * in the budget.
 */
import { type ClusterOptions, inkGroups } from "./cluster.ts";
import { area, centre, type Rect, roundRect } from "./geometry.ts";
import { pageBounds } from "./validate.ts";
import type { PageView } from "./view.ts";

export interface DigestSection {
  readonly ref: string;
  readonly rect: Rect;
  /** What it holds: "ink", or its result's kind ("text", "latex", "lean", "graph", "image"). */
  readonly kind: string;
  readonly state: string;
  readonly title?: string;
  readonly text?: string;
  readonly latex?: string;
  /** How it is shown: its result, its ink, both, or in the person's hand. */
  readonly show?: string;
  readonly strokes: number;
  readonly neat?: string;
}
export interface DigestInk {
  readonly ref: string;
  readonly rect: Rect;
  readonly strokes: number;
  readonly neat?: string;
}
export interface DigestText {
  readonly ref: string;
  readonly rect: Rect;
  readonly text: string;
}
export interface DigestNeat {
  readonly ref: string;
  readonly rect: Rect;
  readonly covers: string;
  readonly show: string;
  readonly shapes: number;
  readonly labels: number;
}
export interface DigestPortal {
  readonly ref: string;
  readonly at: readonly [number, number];
  readonly to: { readonly page: string; readonly x: number; readonly y: number };
  readonly label?: string;
}

/** The picture the caller supplies: the part of the page on screen, as an image the model takes. */
export interface Picture {
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  /** Base64 of the bytes. */
  readonly data: string;
  /** The part of the page it shows, in page units. */
  readonly rect: Rect;
}

export interface Digest {
  readonly page: string;
  readonly title?: string;
  readonly paper?: { readonly colour: string; readonly style: string };
  readonly size?: { readonly w: number; readonly h: number };
  readonly visible?: Rect;
  /** Everything on the page lies inside this. */
  readonly bounds: Rect;
  readonly sections: readonly DigestSection[];
  readonly ink: readonly DigestInk[];
  readonly textBoxes: readonly DigestText[];
  readonly neat: readonly DigestNeat[];
  readonly portals: readonly DigestPortal[];
  /** Projects a page may be filed in, when the host gives them. */
  readonly projects?: readonly { readonly id: string; readonly name: string }[];
  /** What the budget left out, by list, and texts cut short. */
  readonly omitted?: { readonly sections?: number; readonly ink?: number; readonly textBoxes?: number; readonly neat?: number; readonly portals?: number; readonly cutTexts?: number; readonly note: string };
  readonly picture?: Picture;
}

export interface DigestOptions {
  /** The cap on the digest's JSON, in characters, picture not counted. Default 12000. */
  readonly budget?: number;
  /** The longest text or LaTeX kept whole; a longer one is cut first when the budget is tight. Default 600. */
  readonly textCap?: number;
  readonly picture?: Picture;
  readonly projects?: readonly { readonly id: string; readonly name: string }[];
  readonly cluster?: ClusterOptions;
}

export const DEFAULT_BUDGET = 12000;
export const DEFAULT_TEXT_CAP = 600;

type List = "sections" | "ink" | "textBoxes" | "neat" | "portals";
interface Candidate {
  readonly list: List;
  readonly rect: Rect;
  readonly full: object;
  readonly short: object;
}

function cut(s: string | undefined, cap: number): string | undefined {
  return s === undefined || s.length <= cap ? s : s.slice(0, cap) + "…";
}

/** The page as the agent sees it, within the budget. Pure. */
export function digest(view: PageView, options: DigestOptions = {}): Digest {
  const budget = options.budget ?? DEFAULT_BUDGET;
  const cap = options.textCap ?? DEFAULT_TEXT_CAP;
  const groups = inkGroups(view, options.cluster);
  const neat = view.neat ?? [];
  const neatOfRegion = (id: string) => neat.find((n) => n.cover.region === id)?.id;
  const cands: Candidate[] = [];
  for (const r of view.regions) {
    const rect = roundRect(r.rect);
    if (r.strokeIds.length === 0 && r.result?.kind === "text") {
      const t = r.result.text ?? "";
      cands.push({ list: "textBoxes", rect, full: { ref: "text:" + r.id, rect, text: t }, short: { ref: "text:" + r.id, rect, text: cut(t, cap) } });
      continue;
    }
    const n = neatOfRegion(r.id);
    const base = {
      ref: "section:" + r.id,
      rect,
      kind: r.result?.kind ?? "ink",
      state: r.state,
      ...(r.title !== undefined ? { title: r.title } : {}),
      ...(r.show !== undefined ? { show: r.show } : {}),
      strokes: r.strokeIds.length,
      ...(n !== undefined ? { neat: "neat:" + n } : {}),
    };
    const text = r.result?.text;
    const latex = r.result?.latex;
    cands.push({
      list: "sections",
      rect,
      full: { ...base, ...(text !== undefined ? { text } : {}), ...(latex !== undefined ? { latex } : {}) },
      short: { ...base, ...(text !== undefined ? { text: cut(text, cap) } : {}), ...(latex !== undefined ? { latex: cut(latex, cap) } : {}) },
    });
  }
  for (const g of groups) {
    const rect = roundRect(g.rect);
    const item = { ref: "group:" + g.id, rect, strokes: g.strokeIds.length, ...(g.neat !== undefined ? { neat: "neat:" + g.neat } : {}) };
    cands.push({ list: "ink", rect, full: item, short: item });
  }
  for (const n of neat) {
    const rect = roundRect(n.rect);
    const covers = n.cover.region !== undefined ? "section:" + n.cover.region : n.cover.strokeIds.length + " strokes";
    const item = { ref: "neat:" + n.id, rect, covers, show: n.show, shapes: n.shapes.length, labels: n.labels.length };
    cands.push({ list: "neat", rect, full: item, short: item });
  }
  for (const p of view.portals) {
    const rect = { x: Math.round(p.from.x), y: Math.round(p.from.y), w: 0, h: 0 };
    const item = { ref: "portal:" + p.id, at: [rect.x, rect.y] as const, to: { page: p.to.page, x: Math.round(p.to.x), y: Math.round(p.to.y) }, ...(p.label !== undefined ? { label: p.label } : {}) };
    cands.push({ list: "portals", rect, full: item, short: item });
  }

  // A short form that cuts nothing is the full form.
  for (const [i, c] of cands.entries()) if (c.short !== c.full && JSON.stringify(c.short) === JSON.stringify(c.full)) cands[i] = { ...c, short: c.full };
  const bounds = roundRect(pageBounds(view));
  const focus = view.visible ?? bounds;
  const [fx, fy] = centre(focus);
  const diag = Math.max(1, Math.hypot(focus.w, focus.h));
  // Biggest and nearest first: area, less the further from the middle of the screen.
  const score = (c: Candidate): number => {
    const [cx, cy] = centre(c.rect);
    return (area(c.rect) + 1) / (1 + Math.hypot(cx - fx, cy - fy) / diag) ** 2;
  };
  const ranked = cands.map((c, i) => ({ c, i, s: score(c) })).sort((a, b) => b.s - a.s || a.i - b.i);

  const head = {
    page: view.page,
    ...(view.title !== undefined ? { title: view.title } : {}),
    ...(view.paper !== undefined ? { paper: view.paper } : {}),
    ...(view.size !== undefined ? { size: view.size } : {}),
    ...(view.visible !== undefined ? { visible: roundRect(view.visible) } : {}),
    bounds,
    ...(options.projects !== undefined ? { projects: options.projects } : {}),
  };
  const lists: Record<List, { i: number; v: object }[]> = { sections: [], ink: [], textBoxes: [], neat: [], portals: [] };
  const left: Record<List, number> = { sections: 0, ink: 0, textBoxes: 0, neat: 0, portals: 0 };
  let cutTexts = 0;
  // A fixed allowance for the omitted note, so adding it cannot break the cap.
  let size = JSON.stringify({ ...head, sections: [], ink: [], textBoxes: [], neat: [], portals: [] }).length + 260;
  // Pass one: everything whole while it fits; pass two: the rest with texts cut.
  const pending: typeof ranked = [];
  for (const r of ranked) {
    const n = JSON.stringify(r.c.full).length + 1;
    if (size + n <= budget) {
      lists[r.c.list].push({ i: r.i, v: r.c.full });
      size += n;
    } else pending.push(r);
  }
  for (const r of pending) {
    const n = JSON.stringify(r.c.short).length + 1;
    if (r.c.short !== r.c.full && size + n <= budget) {
      lists[r.c.list].push({ i: r.i, v: r.c.short });
      size += n;
      cutTexts += 1;
    } else left[r.c.list] += 1;
  }
  const ordered = (l: List) => lists[l].sort((a, b) => a.i - b.i).map((x) => x.v);
  const anyLeft = Object.values(left).some((n) => n > 0);
  const omitted: { omitted?: NonNullable<Digest["omitted"]> } =
    anyLeft || cutTexts > 0
      ? {
          omitted: {
            ...Object.fromEntries(Object.entries(left).filter(([, n]) => n > 0)),
            ...(cutTexts > 0 ? { cutTexts } : {}),
            note: "Items far from the screen or small were left out to keep this short; texts ending in … were cut. Ask the person to scroll there, or act only on what is listed.",
          },
        }
      : {};
  return {
    ...head,
    sections: ordered("sections") as DigestSection[],
    ink: ordered("ink") as DigestInk[],
    textBoxes: ordered("textBoxes") as DigestText[],
    neat: ordered("neat") as DigestNeat[],
    portals: ordered("portals") as DigestPortal[],
    ...omitted,
    ...(options.picture !== undefined ? { picture: options.picture } : {}),
  };
}

/** The digest as the model reads it: JSON without the picture's bytes (the picture goes as an image). */
export function digestText(d: Digest): string {
  const { picture, ...rest } = d;
  return JSON.stringify(picture !== undefined ? { ...rest, picture: { rect: picture.rect, note: "the image sent with this message shows this part of the page" } } : rest);
}
