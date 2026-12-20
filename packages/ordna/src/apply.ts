/**
 * apply: one agent turn to the entries that do it, all under one undo group, the intents the host
 * performs, and the problems met. inverse: the entries that take a turn back.
 *
 * - The person's ink is never deleted: a move copies strokes under new ids and hides the old ones
 *   (as the page's own move does); a tidy lays a neat layer over the ink and hides nothing.
 * - Ids made in a turn come from the turn's id and a counter, so applying the same turn twice
 *   writes the same ids; a turn already on the page (view.turns) writes nothing.
 * - Conflict-safe: an item that no longer exists is skipped and named in problems; the rest goes on.
 * - Undo checks each thing is still as the turn left it; one changed since is left as it is and named.
 */
import { type InkGroup, inkGroups } from "./cluster.ts";
import { boxOfXy, centre, grow, hash, intersects, type Pt, type Rect, round2, stable, translate, union } from "./geometry.ts";
import type { Problem } from "./spec.ts";
import { contextOf, validateReply } from "./validate.ts";
import { type Action, type ActionOf, LIMITS, parseRef, type RefKind, TURN_ID, type Turn } from "./vocabulary.ts";
import { type Intent, KIND_AGENT_TURN, KIND_NEAT_REMOVE, KIND_NEAT_SET, type OutEntry, projectEntry, type TurnRecord, type UndoPlan, type UndoStep, type Work, workOf } from "./entries.ts";
import type { NeatLabel, NeatLayer, NeatShape, PageView, PortalIn, RegionIn, StrokeIn } from "./view.ts";

export interface ApplyOptions {
  /** Put meta.group on every entry (lara-delat must accept it first: docs/wiring.md). Default true. */
  readonly groupInMeta?: boolean;
  /** Who a text the agent wrote is by: "reader" with the model's name, as today's contract allows, or "agent" once lara-delat takes it. */
  readonly agentBy?: "reader" | "agent";
}

export interface ApplyResult {
  /** Entries to append, in order; the last is the turn's agent.turn record. */
  readonly entries: readonly OutEntry[];
  readonly intents: readonly Intent[];
  readonly problems: readonly Problem[];
  /** The chat reply: what the agent said and asked. */
  readonly reply: { readonly say: readonly string[]; readonly ask?: string };
  readonly undo: UndoPlan;
  /** The turn was already on the page: nothing was written. */
  readonly already?: true;
}

/** The undo group of a turn and of its undo. */
export const groupOf = (turn: string): string => "turn-" + turn;
export const undoGroupOf = (turn: string): string => "turn-" + turn + "-undo";

/** A thing's state in a few characters: what undo compares. */
export function fingerprint(w: Work, target: string): string {
  const [kind, id] = target.split(/:(.*)/s) as [string, string];
  switch (kind) {
    case "region": {
      const r = w.regions.get(id);
      return r === undefined ? "absent" : hash(stable({ rect: r.rect, lasso: r.lasso, title: r.title, strokeIds: r.strokeIds, show: r.show, state: r.state, result: r.result }));
    }
    case "neat": {
      const n = w.neat.get(id);
      return n === undefined ? "absent" : hash(stable(n));
    }
    case "portal": {
      const p = w.portals.get(id);
      return p === undefined ? "absent" : hash(stable(p));
    }
    case "page": {
      const n = w.pages.get(id);
      return n === undefined ? "absent" : n === 0 ? "empty" : "used";
    }
    default:
      return "absent";
  }
}

/** A deep copy with every {x, y} point moved: linje's shapes keep their points so. */
function movePoints(v: unknown, dx: number, dy: number): unknown {
  if (Array.isArray(v)) return v.map((x) => movePoints(x, dx, dy));
  if (typeof v !== "object" || v === null) return v;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = movePoints(x, dx, dy);
  if (typeof o.x === "number" && typeof o.y === "number") {
    out.x = round2(o.x + dx);
    out.y = round2(o.y + dy);
  }
  return out;
}

const moveXy = (xy: readonly number[], dx: number, dy: number): number[] => xy.map((v, i) => round2(v + (i % 2 === 0 ? dx : dy)));

/** A stroke copied to a new place under a new id; the ink as written that a clean stroke carries moves with it. */
export function movedStroke(s: StrokeIn, dx: number, dy: number, id: string): StrokeIn {
  const out: Record<string, unknown> = { ...s, id, xy: moveXy(s.xy, dx, dy) };
  const written = s.written as { id?: unknown; xy?: unknown } | undefined;
  if (written !== undefined && typeof written === "object" && Array.isArray(written.xy)) out.written = { ...written, id: id + "-w", xy: moveXy(written.xy as number[], dx, dy) };
  if (s.shape !== undefined) out.shape = movePoints(s.shape, dx, dy);
  return out as StrokeIn;
}

function moveShape(s: NeatShape, dx: number, dy: number): NeatShape {
  const p = (q: Pt): Pt => [round2(q[0] + dx), round2(q[1] + dy)];
  switch (s.k) {
    case "line":
      return { ...s, a: p(s.a), b: p(s.b) };
    case "arrow":
      return { ...s, a: p(s.a), b: p(s.b) };
    case "polyline":
      return { ...s, points: s.points.map(p) };
    case "rect":
      return { ...s, x: round2(s.x + dx), y: round2(s.y + dy) };
    case "ellipse":
    case "arc":
      return { ...s, cx: round2(s.cx + dx), cy: round2(s.cy + dy) };
  }
}

/** The box a neat shape takes. */
export function shapeBox(s: NeatShape): Rect {
  switch (s.k) {
    case "line":
    case "arrow":
      return boxOfXy([s.a[0], s.a[1], s.b[0], s.b[1]])!;
    case "polyline":
      return boxOfXy(s.points.flatMap((q) => [q[0], q[1]]))!;
    case "rect":
      return { x: s.x, y: s.y, w: s.w, h: s.h };
    case "ellipse": {
      const r = Math.max(s.rx, s.ry);
      return { x: s.cx - r, y: s.cy - r, w: 2 * r, h: 2 * r };
    }
    case "arc":
      return { x: s.cx - s.r, y: s.cy - s.r, w: 2 * s.r, h: 2 * s.r };
  }
}

/** A label's box, guessed from its length: about 0.55 of its size a character. */
export function labelBox(l: NeatLabel): Rect {
  return { x: l.at[0], y: l.at[1], w: Math.min(l.text.length, 80) * l.size * 0.55, h: l.size * Math.max(1, Math.ceil(l.text.length / 80)) };
}

function regionShape(r: RegionIn): Record<string, unknown> {
  return {
    id: r.id,
    rect: r.rect,
    ...(r.lasso !== undefined ? { lasso: r.lasso } : {}),
    ...(r.title !== undefined ? { title: r.title } : {}),
    strokeIds: r.strokeIds,
    ...(r.show !== undefined ? { show: r.show } : {}),
    ...(r.keepInk === true ? { keepInk: true } : {}),
  };
}

/** The state entry that makes a section's copy what it was: its result (and picture), or nothing for one not converted. */
function stateOf(r: RegionIn, id: string): Record<string, unknown> | null {
  if (r.state !== "converted" || r.result === undefined) return null;
  return { region: id, state: "converted", result: r.result, ...(r.image !== undefined ? { image: r.image } : {}), ...(r.by !== undefined ? { by: r.by } : {}), ...(r.by === "reader" && r.model !== undefined ? { model: r.model } : {}) };
}

const isTextBox = (r: RegionIn): boolean => r.strokeIds.length === 0 && r.result?.kind === "text";

/** Applies a turn to a page. Pure: the view is not changed. */
export function apply(turn: Turn, view: PageView, options: ApplyOptions = {}): ApplyResult {
  const plan = (steps: UndoStep[], intents: Intent[]): UndoPlan => ({ turn: turn.id, page: view.page, steps, intents });
  const empty = (problems: Problem[], already?: true): ApplyResult => ({ entries: [], intents: [], problems, reply: { say: [] }, undo: plan([], []), ...(already ? { already } : {}) });
  if (!TURN_ID.test(turn.id)) return empty([{ path: "turn.id", reason: "must be 1 to 48 of a-z, 0-9 and -, starting with a letter or digit" }]);
  if (turn.page !== view.page) return empty([{ path: "turn.page", reason: "is " + turn.page + " but the page given is " + view.page }]);
  if ((view.turns ?? []).some((t) => t.id === turn.id)) return empty([{ path: "turn.id", reason: "this turn is already on the page; nothing was written again" }], true);
  // A turn is applied as the page sent it or as the model's reply was read: the page's own actions are taken here.
  const checked = validateReply({ actions: turn.actions }, { ...contextOf(view), fromPage: true });
  if (!checked.ok) return empty([...checked.problems]);

  const groupInMeta = options.groupInMeta ?? true;
  const agentBy = options.agentBy ?? "reader";
  const model = turn.model ?? "agent";
  const w = workOf(view);
  const page = view.page;
  const groups0 = inkGroups(view);
  const renamed = new Map<string, string>();
  const entries: OutEntry[] = [];
  const steps: UndoStep[] = [];
  const intents: Intent[] = [];
  const problems: Problem[] = [];
  const say: string[] = [];
  let ask: string | undefined;
  let counter = 0;
  const newId = (letter: string): string => turn.id + "-" + letter + counter++;
  const meta = groupInMeta ? { meta: { group: groupOf(turn.id) } } : {};
  const emit = (kind: string, payload: Record<string, unknown>): void => {
    const e = { kind, payload: { v: 1, page, ...payload, ...meta } };
    entries.push(e);
    projectEntry(w, e);
  };
  /** Writes an entry and, as its undo, the entry given, guarded by the target's state after. */
  const emitWithUndo = (kind: string, payload: Record<string, unknown>, target: string, undo: OutEntry): void => {
    emit(kind, payload);
    steps.push({ kind: "entry", entry: undo, guard: { target, expect: fingerprint(w, target) } });
  };
  const undoEntry = (kind: string, payload: Record<string, unknown>): OutEntry => ({ kind, payload: { v: 1, page, ...payload } });
  const current = (id: string): string => {
    let at = id;
    while (renamed.has(at)) at = renamed.get(at)!;
    return at;
  };

  type Item = { ref: string; kind: RefKind; id: string; box: Rect; strokes: string[]; region?: RegionIn; portal?: PortalIn; neat?: NeatLayer; group?: InkGroup };
  const resolve = (ref: string, path: string): Item | null => {
    const r = parseRef(ref);
    const gone = (why: string): null => {
      problems.push({ path, reason: ref + " " + why + "; skipped" });
      return null;
    };
    if (r === null) return gone("is not a reference");
    switch (r.kind) {
      case "section":
      case "text": {
        const region = w.regions.get(r.id);
        if (region === undefined) return gone("is not on the page now");
        if (r.kind === "text" && !isTextBox(region)) return gone("is not a text box");
        return { ref, kind: r.kind, id: r.id, box: region.rect, strokes: region.strokeIds.filter((s) => w.strokes.has(s)), region };
      }
      case "group": {
        const group = groups0.find((g) => g.id === r.id);
        if (group === undefined) return gone("is not on the page now (the ink changed since the page was described)");
        const strokes = group.strokeIds.map(current).filter((s) => w.strokes.has(s));
        if (strokes.length === 0) return gone("has no ink left");
        return { ref, kind: "group", id: r.id, box: union(strokes.map((s) => boxOfXy(w.strokes.get(s)!.xy)))!, strokes, group };
      }
      case "portal": {
        const portal = w.portals.get(r.id);
        if (portal === undefined) return gone("is not on the page now");
        return { ref, kind: "portal", id: r.id, box: { x: portal.from.x, y: portal.from.y, w: 0, h: 0 }, strokes: [], portal };
      }
      case "stroke": {
        // One stroke of the person's own selection; a stroke a section holds moves with it only when the section moves.
        const s = w.strokes.get(current(r.id));
        if (s === undefined) return gone("is not on the page now");
        return { ref, kind: "stroke", id: r.id, box: boxOfXy(s.xy) ?? { x: 0, y: 0, w: 0, h: 0 }, strokes: [current(r.id)] };
      }
      case "neat": {
        const neat = w.neat.get(r.id);
        if (neat === undefined) return gone("is not on the page now");
        return { ref, kind: "neat", id: r.id, box: neat.rect, strokes: neat.cover.strokeIds.map(current).filter((s) => w.strokes.has(s)), neat };
      }
    }
  };

  const moveItems = (items: readonly Item[], dx: number, dy: number): void => {
    if (dx === 0 && dy === 0) return;
    const strokes = new Set<string>();
    const regions = new Set<string>();
    const neats = new Set<string>();
    const portals = new Set<string>();
    for (const it of items) {
      for (const s of it.strokes) strokes.add(s);
      if (it.region !== undefined) regions.add(it.region.id);
      if (it.neat !== undefined) neats.add(it.neat.id);
      if (it.portal !== undefined) portals.add(it.portal.id);
    }
    for (const n of w.neat.values()) {
      const cover = n.cover.strokeIds.map(current).filter((s) => w.strokes.has(s));
      if ((n.cover.region !== undefined && regions.has(n.cover.region)) || (cover.length > 0 && cover.every((s) => strokes.has(s)))) neats.add(n.id);
    }
    for (const p of w.portals.values()) if (p.from.region !== undefined && regions.has(p.from.region)) portals.add(p.id);
    // Ink: copies at the new place, the originals hidden.
    const pairs: [string, string][] = [];
    const now = new Map<string, string>();
    for (const old of strokes) {
      const s = w.strokes.get(old);
      if (s === undefined) continue;
      const id = newId("k");
      emit("stroke.add", { stroke: movedStroke(s, dx, dy, id) });
      pairs.push([id, old]);
      now.set(old, id);
    }
    if (pairs.length > 0) {
      emit("stroke.hide", { ids: pairs.map(([, old]) => old) });
      for (const [id, old] of pairs) renamed.set(old, id);
      steps.push({ kind: "swap", pairs });
    }
    const mapIds = (ids: readonly string[]): string[] => ids.map((s) => now.get(s) ?? s);
    for (const r of [...w.regions.values()]) {
      const moves = regions.has(r.id);
      if (!moves && !r.strokeIds.some((s) => now.has(s))) continue;
      const next: RegionIn = {
        ...r,
        rect: moves ? translate(r.rect, dx, dy) : r.rect,
        ...(r.lasso !== undefined ? { lasso: moves ? r.lasso.map((q) => [round2(q[0] + dx), round2(q[1] + dy)] as const) : r.lasso } : {}),
        strokeIds: mapIds(r.strokeIds),
      };
      emitWithUndo("canvas.region.set", { region: regionShape(next) }, "region:" + r.id, undoEntry("canvas.region.set", { region: regionShape(r) }));
    }
    for (const n of [...w.neat.values()]) {
      const moves = neats.has(n.id);
      if (!moves && !n.cover.strokeIds.some((s) => now.has(s))) continue;
      const next: NeatLayer = {
        ...n,
        rect: moves ? translate(n.rect, dx, dy) : n.rect,
        cover: { ...n.cover, strokeIds: mapIds(n.cover.strokeIds) },
        shapes: moves ? n.shapes.map((s) => moveShape(s, dx, dy)) : n.shapes,
        labels: moves ? n.labels.map((l) => ({ ...l, at: [round2(l.at[0] + dx), round2(l.at[1] + dy)] as const })) : n.labels,
      };
      emitWithUndo(KIND_NEAT_SET, { neat: next }, "neat:" + n.id, undoEntry(KIND_NEAT_SET, { neat: n }));
    }
    for (const id of portals) {
      const p = w.portals.get(id)!;
      const next: PortalIn = { ...p, from: { ...p.from, x: round2(p.from.x + dx), y: round2(p.from.y + dy) } };
      emitWithUndo("canvas.portal.set", { portal: next }, "portal:" + id, undoEntry("canvas.portal.set", { portal: p }));
    }
  };

  const resolveAll = (refs: readonly string[], path: string): Item[] => refs.map((r, j) => resolve(r, path + ".items[" + j + "]")).filter((x): x is Item => x !== null);

  const makeRegion = (strokes: readonly string[], rect: Rect, title: string | undefined): string => {
    const id = newId("s");
    const shape = { id, rect, ...(title !== undefined ? { title } : {}), strokeIds: [...strokes] };
    emitWithUndo("canvas.region.set", { region: shape }, "region:" + id, undoEntry("canvas.region.remove", { region: id }));
    return id;
  };
  const inkBox = (strokes: readonly string[]): Rect | null => union(strokes.map((s) => (w.strokes.has(s) ? boxOfXy(w.strokes.get(s)!.xy) : null)));
  const agentResult = agentBy === "agent" ? { by: "agent" } : { by: "reader", model };

  const actions: readonly Action[] = checked.reply.actions;
  actions.forEach((a, ai) => {
    const path = "actions[" + ai + "]";
    switch (a.do) {
      case "move":
        moveItems(resolveAll(a.items, path), a.dx, a.dy);
        break;
      case "resize": {
        const it = resolve(a.section, path + ".section");
        if (it === null || it.region === undefined) break;
        const r = it.region;
        const sx = r.rect.w === 0 ? 1 : a.rect.w / r.rect.w;
        const sy = r.rect.h === 0 ? 1 : a.rect.h / r.rect.h;
        const lasso = r.lasso?.map((q) => [round2(a.rect.x + (q[0] - r.rect.x) * sx), round2(a.rect.y + (q[1] - r.rect.y) * sy)] as const);
        const next: RegionIn = { ...r, rect: a.rect, ...(lasso !== undefined ? { lasso } : {}) };
        emitWithUndo("canvas.region.set", { region: regionShape(next) }, "region:" + r.id, undoEntry("canvas.region.set", { region: regionShape(r) }));
        break;
      }
      case "align":
        align(a, path);
        break;
      case "distribute":
        distribute(a, path);
        break;
      case "tidy":
        tidy(a, path);
        break;
      case "editText": {
        const it = resolve(a.section, path + ".section");
        if (it === null || it.region === undefined) break;
        const r = it.region;
        if (r.state !== "converted" || r.result === undefined || (r.result.kind !== "text" && r.result.kind !== "latex")) {
          problems.push({ path, reason: a.section + " has no text or LaTeX to edit yet; convert it first. Skipped" });
          break;
        }
        const result = { kind: a.as, [a.as]: a.value, ...(typeof r.result.note === "string" ? { note: r.result.note } : {}) };
        const heads = view.heads?.[r.id];
        const before = { region: r.id, state: "converted", result: r.result, ...(r.by !== undefined ? { by: r.by } : {}), ...(r.by === "reader" && r.model !== undefined ? { model: r.model } : {}) };
        emitWithUndo("canvas.region.state", { region: r.id, state: "converted", result, ...agentResult, ...(heads !== undefined ? { base: heads } : {}) }, "region:" + r.id, undoEntry("canvas.region.state", before));
        break;
      }
      case "convert": {
        const it = resolve(a.target, path + ".target");
        if (it === null) break;
        if (it.strokes.length === 0) {
          problems.push({ path, reason: a.target + " holds no ink to convert; skipped" });
          break;
        }
        const region = it.region !== undefined ? it.region.id : makeRegion(it.strokes, grow(it.box, 8), undefined);
        const intent: Intent = { kind: "convert", page, region, want: a.as };
        intents.push(intent);
        break;
      }
      case "makeSection": {
        if (typeof a.from === "string") {
          const it = resolve(a.from, path + ".from");
          if (it === null) break;
          makeRegion(it.strokes, grow(it.box, 8), a.title);
        } else {
          const rect = a.from;
          const held = new Set([...w.regions.values()].flatMap((r) => r.strokeIds));
          const inside = [...w.strokes.values()].filter((s) => {
            if (held.has(s.id)) return false;
            const b = boxOfXy(s.xy);
            if (b === null) return false;
            const [x, y] = centre(b);
            return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
          });
          makeRegion(inside.map((s) => s.id), rect, a.title);
        }
        break;
      }
      case "newPage": {
        const id = newId("p");
        emit("page.create", { page: id, title: a.name ?? "New page" });
        steps.push({ kind: "entry", entry: { kind: "page.remove", payload: { v: 1, page: id } }, guard: { target: "page:" + id, expect: "empty" } });
        break;
      }
      case "fileInProject":
        intents.push({ kind: "file", page: a.page, project: a.project });
        break;
      case "addText": {
        const id = newId("t");
        emit("canvas.region.set", { region: { id, rect: a.rect, strokeIds: [] } });
        emit("canvas.region.state", { region: id, state: "converted", result: { kind: "text", text: a.text }, ...agentResult });
        steps.push({ kind: "entry", entry: undoEntry("canvas.region.remove", { region: id }), guard: { target: "region:" + id, expect: fingerprint(w, "region:" + id) } });
        break;
      }
      case "addPortal": {
        const fromRegion = a.from.region;
        if (fromRegion !== undefined && !w.regions.has(fromRegion)) {
          problems.push({ path: path + ".from.region", reason: "section:" + fromRegion + " is not on the page now; skipped" });
          break;
        }
        const id = newId("l");
        const portal: PortalIn = { id, from: a.from, to: a.to, ...(a.label !== undefined ? { label: a.label } : {}), by: "agent" };
        emitWithUndo("canvas.portal.set", { portal }, "portal:" + id, undoEntry("canvas.portal.remove", { portal: id }));
        break;
      }
      case "remove":
        removeItems(resolveAll(a.items, path), path);
        break;
      case "duplicate":
        duplicateItems(resolveAll(a.items, path), a.dx, a.dy, path);
        break;
      case "say":
        say.push(a.text);
        break;
      case "ask":
        ask = a.question;
        break;
    }
  });

  /**
   * The person's Delete, as one step: a section goes with its result and its ink, loose ink goes, a portal goes. Ink is
   * hidden, never deleted. A removed id never comes back (lara-delat), so undo makes the section again under a new id,
   * with its shape, result and picture, and shows its ink.
   */
  function removeItems(items: readonly Item[], path: string): void {
    const hide = new Set<string>();
    const regions: RegionIn[] = [];
    const portals = new Map<string, PortalIn>();
    for (const it of items) {
      if (it.kind === "neat") {
        problems.push({ path, reason: it.ref + " is a neat drawing; take it back with its own tap. Skipped" });
        continue;
      }
      if (it.region !== undefined) {
        regions.push(it.region);
        for (const s of it.region.strokeIds) if (w.strokes.has(s)) hide.add(s);
        for (const p of w.portals.values()) if (p.from.region === it.region.id) portals.set(p.id, p);
      } else if (it.portal !== undefined) portals.set(it.portal.id, it.portal);
      else for (const s of it.strokes) hide.add(s);
    }
    // Undo runs its steps backwards: so the last pushed here runs first (the ink shown, then the sections, their results, their portals).
    const again = new Map<string, string>();
    for (const r of regions) again.set(r.id, newId("u"));
    for (const p of portals.values()) {
      emit("canvas.portal.remove", { portal: p.id });
      const from = p.from.region !== undefined && again.has(p.from.region) ? { ...p.from, region: again.get(p.from.region)! } : p.from;
      steps.push({ kind: "entry", entry: undoEntry("canvas.portal.set", { portal: { ...p, id: newId("u"), from } }) });
    }
    for (const r of regions) {
      const id = again.get(r.id)!;
      emit("canvas.region.remove", { region: r.id });
      const state = stateOf(r, id);
      if (state !== null) steps.push({ kind: "entry", entry: undoEntry("canvas.region.state", state) });
      steps.push({ kind: "entry", entry: undoEntry("canvas.region.set", { region: regionShape({ ...r, id }) }), guard: { target: "region:" + id, expect: "absent" } });
    }
    if (hide.size > 0) {
      emit("stroke.hide", { ids: [...hide] });
      steps.push({ kind: "entry", entry: undoEntry("stroke.show", { ids: [...hide] }) });
    }
  }

  /** The person's Duplicate, as one step: copies by dx, dy under new ids, sections with their results, their ink and their portals. */
  function duplicateItems(items: readonly Item[], dx: number, dy: number, path: string): void {
    const strokes = new Set<string>();
    const regions = new Map<string, RegionIn>();
    const portals = new Map<string, PortalIn>();
    for (const it of items) {
      if (it.kind === "neat") {
        problems.push({ path, reason: it.ref + " is a neat drawing; it is not copied. Skipped" });
        continue;
      }
      if (it.region !== undefined) {
        regions.set(it.region.id, it.region);
        for (const s of it.region.strokeIds) if (w.strokes.has(s)) strokes.add(s);
        for (const p of w.portals.values()) if (p.from.region === it.region.id) portals.set(p.id, p);
      } else if (it.portal !== undefined) portals.set(it.portal.id, it.portal);
      else for (const s of it.strokes) strokes.add(s);
    }
    const copyOf = new Map<string, string>();
    const made: string[] = [];
    for (const old of strokes) {
      const id = newId("c");
      emit("stroke.add", { stroke: movedStroke(w.strokes.get(old)!, dx, dy, id) });
      copyOf.set(old, id);
      made.push(id);
    }
    if (made.length > 0) steps.push({ kind: "entry", entry: undoEntry("stroke.hide", { ids: made }) });
    const regionCopy = new Map<string, string>();
    for (const r of regions.values()) {
      const id = newId("d");
      regionCopy.set(r.id, id);
      const next: RegionIn = {
        ...r,
        id,
        rect: translate(r.rect, dx, dy),
        ...(r.lasso !== undefined ? { lasso: r.lasso.map((q) => [round2(q[0] + dx), round2(q[1] + dy)] as const) } : {}),
        strokeIds: r.strokeIds.flatMap((s) => (copyOf.has(s) ? [copyOf.get(s)!] : [])),
      };
      emit("canvas.region.set", { region: regionShape(next) });
      const state = stateOf(r, id);
      if (state !== null) emit("canvas.region.state", state);
      steps.push({ kind: "entry", entry: undoEntry("canvas.region.remove", { region: id }), guard: { target: "region:" + id, expect: fingerprint(w, "region:" + id) } });
    }
    for (const p of portals.values()) {
      const id = newId("l");
      const fromRegion = p.from.region !== undefined ? regionCopy.get(p.from.region) : undefined;
      const portal: PortalIn = { ...p, id, from: { ...p.from, x: round2(p.from.x + dx), y: round2(p.from.y + dy), ...(fromRegion !== undefined ? { region: fromRegion } : {}) } };
      if (portal.from.region !== undefined && fromRegion === undefined) delete (portal.from as { region?: string }).region;
      emitWithUndo("canvas.portal.set", { portal }, "portal:" + id, undoEntry("canvas.portal.remove", { portal: id }));
    }
  }

  function align(a: ActionOf<"align">, path: string): void {
    const items = resolveAll(a.items, path);
    if (items.length < 2) return void problems.push({ path, reason: "fewer than two of its items are on the page; skipped" });
    const all = union(items.map((i) => i.box))!;
    for (const it of items) {
      const b = it.box;
      let dx = 0;
      let dy = 0;
      if (a.how === "left") dx = all.x - b.x;
      if (a.how === "right") dx = all.x + all.w - (b.x + b.w);
      if (a.how === "top") dy = all.y - b.y;
      if (a.how === "bottom") dy = all.y + all.h - (b.y + b.h);
      if (a.how === "centre-x") dx = all.x + all.w / 2 - (b.x + b.w / 2);
      if (a.how === "centre-y") dy = all.y + all.h / 2 - (b.y + b.h / 2);
      moveItems([it], round2(dx), round2(dy));
    }
  }

  function distribute(a: ActionOf<"distribute">, path: string): void {
    const items = resolveAll(a.items, path);
    if (items.length < 3) return void problems.push({ path, reason: "fewer than three of its items are on the page; skipped" });
    const h = a.how === "horizontal";
    const start = (r: Rect) => (h ? r.x : r.y);
    const len = (r: Rect) => (h ? r.w : r.h);
    const sorted = [...items].sort((p, q) => start(p.box) + len(p.box) / 2 - (start(q.box) + len(q.box) / 2));
    const first = sorted[0]!.box;
    const last = sorted[sorted.length - 1]!.box;
    const span = start(last) + len(last) - start(first);
    const sizes = sorted.reduce((s, i) => s + len(i.box), 0);
    const space = (span - sizes) / (sorted.length - 1);
    let at = start(first) + len(first) + space;
    for (const it of sorted.slice(1, -1)) {
      const d = round2(at - start(it.box));
      moveItems([it], h ? d : 0, h ? 0 : d);
      at += len(it.box) + space;
    }
  }

  function tidy(a: ActionOf<"tidy">, path: string): void {
    const it = resolve(a.target, path + ".target");
    if (it === null) return;
    if (it.strokes.length === 0) return void problems.push({ path, reason: a.target + " holds no ink to tidy; skipped" });
    const cover = inkBox(it.strokes)!;
    const shapes = a.shapes as readonly NeatShape[];
    const labels = a.labels as readonly NeatLabel[];
    const drawn = union([...shapes.map(shapeBox), ...labels.map(labelBox)])!;
    const near = grow(cover, Math.max(50, 0.5 * Math.max(cover.w, cover.h)));
    if (!intersects(drawn, near)) return void problems.push({ path, reason: "its shapes are not where the ink of " + a.target + " is; a neat version goes over the ink it tidies. Skipped" });
    const region = it.region?.id;
    const old = [...w.neat.values()].find((n) => (region !== undefined && n.cover.region === region) || (region === undefined && n.cover.region === undefined && stable([...n.cover.strokeIds].map(current).sort()) === stable([...it.strokes].sort())));
    const id = old?.id ?? newId("n");
    const layer: NeatLayer = {
      id,
      rect: union([cover, drawn])!,
      cover: { strokeIds: it.strokes, ...(region !== undefined ? { region } : {}) },
      shapes,
      labels,
      show: "neat",
      by: turn.model === "rule" ? "rule" : "agent",
      ...(turn.model !== undefined && turn.model !== "rule" ? { model: turn.model } : {}),
    };
    emitWithUndo(KIND_NEAT_SET, { neat: layer }, "neat:" + id, old !== undefined ? undoEntry(KIND_NEAT_SET, { neat: old }) : undoEntry(KIND_NEAT_REMOVE, { neat: id }));
  }

  const undo = plan(steps, intents);
  const record: TurnRecord = {
    v: 1,
    page,
    turn: turn.id,
    state: "applied",
    ...(turn.model !== undefined ? { model: turn.model } : {}),
    ...(turn.cost !== undefined ? { cost: turn.cost } : {}),
    ...(turn.request !== undefined ? { request: turn.request.slice(0, LIMITS.sayText) } : {}),
    ...(say.length > 0 ? { say } : {}),
    ...(ask !== undefined ? { ask } : {}),
    undo,
    ...(problems.length > 0 ? { problems } : {}),
  };
  emit(KIND_AGENT_TURN, { ...record });
  return { entries, intents, problems, reply: { say, ...(ask !== undefined ? { ask } : {}) }, undo };
}

export interface InverseResult {
  readonly entries: readonly OutEntry[];
  /** Things changed since the turn, left as they are. */
  readonly problems: readonly Problem[];
  /** The intents the turn asked; the host takes these back itself. */
  readonly intents: readonly Intent[];
  readonly already?: true;
}

/** The entries that take a turn back on the page as it is now. Pure. */
export function inverse(plan: UndoPlan, view: PageView, options: Pick<ApplyOptions, "groupInMeta"> = {}): InverseResult {
  const state = (view.turns ?? []).find((t) => t.id === plan.turn)?.state;
  if (state === "undone") return { entries: [], problems: [{ path: "turn", reason: "this turn is already undone" }], intents: [], already: true };
  const w = workOf(view);
  const meta = (options.groupInMeta ?? true) ? { meta: { group: undoGroupOf(plan.turn) } } : {};
  const entries: OutEntry[] = [];
  const problems: Problem[] = [];
  const emit = (e: OutEntry): void => {
    const out = { kind: e.kind, payload: { ...e.payload, ...meta } };
    entries.push(out);
    projectEntry(w, out);
  };
  for (const step of [...plan.steps].reverse()) {
    if (step.kind === "swap") {
      const back = step.pairs.filter(([moved]) => w.strokes.has(moved));
      const kept = step.pairs.length - back.length;
      if (kept > 0) problems.push({ path: "strokes", reason: kept + " moved strokes were changed since; they stay as they are" });
      if (back.length > 0) {
        emit({ kind: "stroke.hide", payload: { v: 1, page: plan.page, ids: back.map(([moved]) => moved) } });
        emit({ kind: "stroke.show", payload: { v: 1, page: plan.page, ids: back.map(([, original]) => original) } });
      }
      continue;
    }
    if (step.guard !== undefined && fingerprint(w, step.guard.target) !== step.guard.expect) {
      problems.push({ path: step.guard.target, reason: "was changed after the turn; it stays as it is" });
      continue;
    }
    emit(step.entry);
  }
  emit({ kind: KIND_AGENT_TURN, payload: { v: 1, page: plan.page, turn: plan.turn, state: "undone" } });
  return { entries, problems, intents: plan.intents };
}
