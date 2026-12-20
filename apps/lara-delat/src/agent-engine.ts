/**
 * The agent's engine, the same on the server and on a device: a page's view from its log entries
 * (the folds of board.ts and agent.ts, handed to ordna as plain data), a turn applied as log entries
 * under one undo group, undo and redo of a turn, the neat layer's one tap, quick actions by rule
 * (tidy, line up, make a section, with no model), and one model turn with ordna's contract and one
 * repair round. Where the entries go and which model answers are the caller's (AgentLog,
 * AgentModel): the Mac's change log and the tutor's harness, or the device's log and its connection.
 */
import {
  type Action,
  apply,
  contextOf,
  type Cost,
  digest,
  type HistoryTurn,
  inkGroups,
  inverse,
  nextStep,
  type OutEntry,
  type PageView,
  parse,
  type Problem,
  type Intent,
  type RegionIn,
  type StrokeIn,
  systemPrompt,
  tidyByRule,
  TURN_ID,
  type UndoPlan,
  userMessage,
} from "ordna";
import { foldCanvas } from "./board.ts";
import { isPurgedStubAdd } from "./kinds.ts";
import type { LoggedEntry } from "./conflicts.ts";
import { isRecord, type Json, MAX_PAYLOAD_BYTES, payloadBytes } from "./entry.ts";
import { type ChangeLine, changesForModel, describeActions, foldChanges, foldNeat, foldTurns, MODEL_RULE, MODEL_YOU, namesOf, type TurnRecordView } from "./agent.ts";
import { NEAT_SHOWS, type NeatShow } from "./agent-kinds.ts";

/** Where a page's entries are read and a turn's entries written. */
export interface AgentLog {
  /** The entries naming a page, in log order. */
  ofPage(page: string): Promise<readonly LoggedEntry[]>;
  /** Appends a turn's entries, in order, as one write where the log can. */
  append(entries: readonly OutEntry[]): Promise<void>;
}

/** The part of a model connection the agent uses (uttag's Model fits it). */
export interface AgentModel {
  readonly id?: string;
  complete(request: {
    readonly system?: string;
    readonly messages: readonly { readonly role: "user" | "assistant"; readonly parts: readonly ({ readonly type: "text"; readonly text: string } | { readonly type: "image"; readonly mediaType: string; readonly data: string })[] }[];
    readonly maxOutputTokens?: number;
    readonly tag?: string;
    readonly signal?: AbortSignal;
  }): Promise<{ readonly text: string; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly costUsd?: number }; readonly model: string }>;
}

export type Rect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** What the person has picked: refs (a section, a text box, a neat drawing), and strokes of a lasso. */
export interface Selection {
  readonly refs?: readonly string[];
  readonly strokes?: readonly string[];
}

/** The quick asks of the sheet; each can be done by rule with no model. */
export const QUICK = ["tidy", "line-up", "section"] as const;
export type Quick = (typeof QUICK)[number];

export interface TurnOutcome {
  readonly ok: boolean;
  /** The turn written; absent when nothing was. */
  readonly turn?: string;
  readonly say: readonly string[];
  readonly ask?: string;
  readonly problems: readonly Problem[];
  /** What the page does after: a conversion it starts as any other. */
  readonly intents: readonly Intent[];
  readonly model: string;
  readonly cost?: Cost;
  /** Model calls made: 0 by rule, 1, or 2 with a repair round. */
  readonly calls: number;
}

// ---- the page as ordna sees it ---------------------------------------------------------------------

/** A page's view from its entries: visible strokes and the hidden ones still held, sections, portals, neat layers, turns. Pure. */
export function viewFromEntries(entries: readonly LoggedEntry[], page: string, visible?: Rect): PageView {
  const all = new Map<string, StrokeIn>();
  const order: string[] = [];
  const hidden = new Set<string>();
  const purged = new Set<string>();
  for (const { entry } of entries) {
    const p = entry.payload;
    if (!isRecord(p) || p.page !== page) continue;
    if (isPurgedStubAdd(entry.kind, p)) {
      // A stub is the stroke's purge (kinds.ts isPurgedStubAdd): no later add of it shows.
      purged.add((p.stroke as { id: string }).id);
    } else if (entry.kind === "stroke.add" && isRecord(p.stroke)) {
      const s = p.stroke as unknown as StrokeIn;
      if (typeof s.id === "string" && Array.isArray(s.xy) && !all.has(s.id)) {
        all.set(s.id, s);
        order.push(s.id);
      }
    } else if ((entry.kind === "stroke.hide" || entry.kind === "stroke.show") && Array.isArray(p.ids)) {
      for (const id of p.ids) if (typeof id === "string") (entry.kind === "stroke.hide" ? hidden.add(id) : hidden.delete(id));
    } else if (entry.kind === "stroke.purge" && Array.isArray(p.ids)) {
      // Removed for good, as foldStrokes has it: the same view whether the server has reclaimed the bytes (a stub, no xy) or not.
      for (const id of p.ids) if (typeof id === "string") purged.add(id);
    }
  }
  for (const id of purged) all.delete(id);
  const folded = foldCanvas(entries, page);
  const regions: RegionIn[] = folded.regions.map((r) => ({
    id: r.id,
    rect: r.rect,
    ...(r.lasso !== undefined ? { lasso: r.lasso } : {}),
    ...(r.title !== undefined ? { title: r.title } : {}),
    strokeIds: r.strokeIds,
    state: r.state,
    ...(r.result !== undefined ? { result: r.result as unknown as NonNullable<RegionIn["result"]> } : {}),
    ...(r.show !== undefined ? { show: r.show } : {}),
    ...(r.by !== undefined ? { by: r.by as NonNullable<RegionIn["by"]> } : {}),
    ...(r.model !== undefined ? { model: r.model } : {}),
    ...(r.image !== undefined ? { image: r.image } : {}),
    ...(r.keepInk === true ? { keepInk: true } : {}),
  }));
  return {
    page,
    strokes: order.filter((id) => !hidden.has(id) && all.has(id)).map((id) => all.get(id)!),
    hiddenStrokes: order.filter((id) => hidden.has(id) && all.has(id)).map((id) => all.get(id)!),
    regions,
    portals: folded.portals.map((p) => ({ id: p.id, from: p.from, to: p.to, ...(p.label !== undefined ? { label: p.label } : {}), by: p.by })),
    neat: foldNeat(entries, page).map(({ created: _c, ...n }) => n),
    heads: Object.fromEntries(folded.heads),
    turns: foldTurns(entries, page).map((t) => ({ id: t.turn, state: t.state })),
    ...(visible !== undefined ? { visible } : {}),
  };
}

/** The pages a turn of this page made (its undo removes them only while they are empty), with their stroke counts. */
async function madePages(log: AgentLog, turns: readonly TurnRecordView[]): Promise<{ id: string; strokes: number }[]> {
  const ids = new Set<string>();
  for (const t of turns) {
    const steps = (t.undo as { steps?: unknown } | undefined)?.steps;
    if (!Array.isArray(steps)) continue;
    for (const s of steps) if (isRecord(s) && isRecord(s.entry) && s.entry.kind === "page.remove" && isRecord(s.entry.payload) && typeof s.entry.payload.page === "string") ids.add(s.entry.payload.page);
  }
  const out: { id: string; strokes: number }[] = [];
  for (const id of ids) {
    const entries = await log.ofPage(id);
    if (!entries.some((e) => e.entry.kind === "page.create") || entries.some((e) => e.entry.kind === "page.remove")) continue;
    out.push({ id, strokes: viewFromEntries(entries, id).strokes.length });
  }
  return out;
}

/** The page now, as apply and inverse need it. */
export async function readView(log: AgentLog, page: string, visible?: Rect): Promise<{ view: PageView; entries: readonly LoggedEntry[] }> {
  const entries = await log.ofPage(page);
  const view = viewFromEntries(entries, page, visible);
  const pages = await madePages(log, foldTurns(entries, page));
  return { view: pages.length > 0 ? { ...view, pages } : view, entries };
}

// ---- writing a turn --------------------------------------------------------------------------------

const rand36 = (random: () => number, n: number): string => Array.from({ length: n }, () => Math.floor(random() * 36).toString(36)).join("");

/** A fresh turn id: "t" and ten of a-z, 0-9. */
export const newTurnId = (random: () => number = Math.random): string => "t" + rand36(random, 10);

/** The keys ordna's record has past v, page and meta, plus what the engine adds (actions, redoOf). */
function withRecord(entries: readonly OutEntry[], extra: { actions: readonly Action[]; redoOf?: string }): OutEntry[] {
  const out = [...entries];
  const last = out.at(-1);
  if (last === undefined || last.kind !== "agent.turn") return out;
  const payload = { ...last.payload, actions: extra.actions as unknown as Json, ...(extra.redoOf !== undefined ? { redoOf: extra.redoOf } : {}) };
  // A record too large to keep its actions keeps the rest: the turn can still be undone, not done again.
  out[out.length - 1] = { kind: last.kind, payload: payloadBytes(payload as Json) > MAX_PAYLOAD_BYTES - 1024 ? last.payload : payload };
  return out;
}

export interface ActOptions {
  readonly page: string;
  readonly actions: readonly Action[];
  readonly model: string;
  readonly request?: string;
  readonly cost?: Cost;
  readonly redoOf?: string;
  readonly turn: string;
  readonly visible?: Rect;
  readonly calls?: number;
  /** The view already read for the model: the turn is applied to it (ordna names what moved since). */
  readonly view?: PageView;
}

/** Applies actions as one turn and appends its entries. */
export async function act(log: AgentLog, o: ActOptions): Promise<TurnOutcome> {
  const view = o.view ?? (await readView(log, o.page, o.visible)).view;
  const base = { model: o.model, calls: o.calls ?? 0, ...(o.cost !== undefined ? { cost: o.cost } : {}) };
  if (!TURN_ID.test(o.turn)) return { ok: false, say: [], problems: [{ path: "turn", reason: "is not a turn id" }], intents: [], ...base };
  const result = apply({ id: o.turn, page: o.page, actions: o.actions, model: o.model, ...(o.request !== undefined ? { request: o.request } : {}), ...(o.cost !== undefined ? { cost: o.cost } : {}) }, view, { agentBy: "agent" });
  if (result.entries.length === 0) return { ok: false, say: [], problems: result.problems, intents: [], ...base };
  await log.append(withRecord(result.entries, { actions: o.actions, ...(o.redoOf !== undefined ? { redoOf: o.redoOf } : {}) }));
  return { ok: true, turn: o.turn, say: result.reply.say, ...(result.reply.ask !== undefined ? { ask: result.reply.ask } : {}), problems: result.problems, intents: result.intents, ...base };
}

export interface UndoOutcome {
  readonly ok: boolean;
  /** Things changed since the turn, left as they are; or why nothing was done. */
  readonly problems: readonly Problem[];
  readonly intents: readonly Intent[];
}

/** Takes a turn back: one group of entries; what changed since stays and is named. */
export async function undoTurn(log: AgentLog, page: string, turn: string): Promise<UndoOutcome> {
  const { view, entries } = await readView(log, page);
  const record = foldTurns(entries, page).find((t) => t.turn === turn);
  if (record === undefined) return { ok: false, problems: [{ path: "turn", reason: "is not on this page" }], intents: [] };
  if (record.state === "undone") return { ok: false, problems: [{ path: "turn", reason: "is already undone" }], intents: [] };
  if (record.undo === undefined) return { ok: false, problems: [{ path: "turn", reason: "keeps no way back" }], intents: [] };
  const plan = record.undo as unknown as UndoPlan;
  let inv = inverse(plan, view);
  // Showing the ink, or the neat drawing again, is a look, not a change: a layer the person only tapped is still taken back.
  const tapped = new Set(inv.problems.filter((p) => p.path.startsWith("neat:")).map((p) => p.path.slice("neat:".length)));
  if (tapped.size > 0) {
    for (const show of NEAT_SHOWS) {
      const looked = { ...view, neat: (view.neat ?? []).map((n) => (tapped.has(n.id) ? { ...n, show } : n)) };
      const tried = inverse(plan, looked);
      if (tried.problems.length < inv.problems.length) inv = tried;
    }
  }
  if (inv.entries.length > 0) await log.append(inv.entries);
  return { ok: inv.already !== true, problems: inv.problems, intents: inv.intents };
}

/** Does an undone turn again, under a fresh turn id: its actions applied to the page as it is now. */
export async function redoTurn(log: AgentLog, page: string, turn: string, fresh: string): Promise<TurnOutcome> {
  const { view, entries } = await readView(log, page);
  const record = foldTurns(entries, page).find((t) => t.turn === turn);
  const none = (reason: string): TurnOutcome => ({ ok: false, say: [], problems: [{ path: "turn", reason }], intents: [], model: record?.model ?? MODEL_YOU, calls: 0 });
  if (record === undefined) return none("is not on this page");
  if (record.state !== "undone") return none("is not undone, so there is nothing to do again");
  if (record.actions === undefined) return none("keeps no actions to do again");
  const again = foldTurns(entries, page).find((t) => t.redoOf === turn);
  if (again !== undefined) return none("was done again already, as " + again.turn);
  return act(log, { page, actions: record.actions as unknown as Action[], model: record.model ?? MODEL_YOU, ...(record.request !== undefined ? { request: record.request } : {}), redoOf: turn, turn: fresh, view });
}

/** The neat layer's one tap: its show set; null when the page has no such layer. */
export async function setNeatShow(log: AgentLog, page: string, neat: string, show: NeatShow): Promise<boolean> {
  const layer = foldNeat(await log.ofPage(page), page).find((n) => n.id === neat);
  if (layer === undefined) return false;
  if (layer.show === show) return true;
  const { created: _c, ...rest } = layer;
  await log.append([{ kind: "canvas.neat.set", payload: { v: 1, page, neat: { ...rest, show } } }]);
  return true;
}

// ---- the selection, and the quick asks by rule -----------------------------------------------------

const boxOf = (xy: readonly number[]): Rect | null => {
  if (xy.length < 2) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < xy.length; i += 2) {
    x0 = Math.min(x0, xy[i]!);
    x1 = Math.max(x1, xy[i]!);
    y0 = Math.min(y0, xy[i + 1]!);
    y1 = Math.max(y1, xy[i + 1]!);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
const unionOf = (rs: readonly (Rect | null)[]): Rect | null => {
  const list = rs.filter((r): r is Rect => r !== null);
  if (list.length === 0) return null;
  const x = Math.min(...list.map((r) => r.x));
  const y = Math.min(...list.map((r) => r.y));
  return { x, y, w: Math.max(...list.map((r) => r.x + r.w)) - x, h: Math.max(...list.map((r) => r.y + r.h)) - y };
};
const meets = (a: Rect, b: Rect): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
const isTextBox = (r: RegionIn): boolean => r.strokeIds.length === 0 && r.result?.kind === "text";

/** The refs a selection names: its own refs, and for its strokes the sections that hold them or the ink groups they are in. */
export function selectionRefs(view: PageView, selection: Selection | undefined): string[] {
  if (selection === undefined) return [];
  const out = new Set<string>();
  const known = new Set([...view.regions.map((r) => (isTextBox(r) ? "text:" : "section:") + r.id), ...(view.neat ?? []).map((n) => "neat:" + n.id), ...view.portals.map((p) => "portal:" + p.id)]);
  for (const r of selection.refs ?? []) if (known.has(r)) out.add(r);
  const strokes = new Set(selection.strokes ?? []);
  if (strokes.size > 0) {
    for (const r of view.regions) if (r.strokeIds.some((s) => strokes.has(s))) out.add("section:" + r.id);
    for (const g of inkGroups(view)) if (g.strokeIds.some((s) => strokes.has(s))) out.add("group:" + g.id);
  }
  return [...out];
}

/** What is on screen to act on when nothing is picked: ink groups and sections (text boxes too for lining up). */
function onScreen(view: PageView, withText: boolean): string[] {
  const seen = view.visible;
  const inView = (r: Rect): boolean => seen === undefined || meets(r, seen);
  return [
    ...view.regions.filter((r) => inView(r.rect) && (withText || !isTextBox(r))).map((r) => (isTextBox(r) ? "text:" : "section:") + r.id),
    ...inkGroups(view).filter((g) => inView(g.rect)).map((g) => "group:" + g.id),
  ];
}

function itemBox(view: PageView, ref: string): Rect | null {
  const [kind, id] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
  if (kind === "section" || kind === "text") return view.regions.find((r) => r.id === id)?.rect ?? null;
  if (kind === "neat") return (view.neat ?? []).find((n) => n.id === id)?.rect ?? null;
  if (kind === "group") return inkGroups(view).find((g) => g.id === id)?.rect ?? null;
  return null;
}

const things = (n: number): string => (n === 1 ? "one thing" : n + " things");

/** A quick ask done by rule: tidy (ordna's tidy by rule), line up (top or left, by how the things lie), or a section round the selection. */
export function quickActions(view: PageView, quick: Quick, selection: Selection | undefined): Action[] {
  const picked = selectionRefs(view, selection);
  if (quick === "tidy") {
    const targets = (picked.length > 0 ? picked : onScreen(view, false)).filter((r) => r.startsWith("section:") || r.startsWith("group:"));
    const tidies = targets.flatMap((r) => {
      const t = tidyByRule(view, r);
      return t === null ? [] : [t.action as Action];
    });
    if (tidies.length === 0) return [{ do: "say", text: "Nothing here looks like lines or shapes, so there is nothing to tidy by rule. Writing is left as you wrote it." }];
    return [...tidies, { do: "say", text: "Tidied " + (tidies.length === 1 ? "your drawing" : tidies.length + " drawings") + " by rule, with no model. Tap Show my ink to see your ink." }];
  }
  if (quick === "line-up") {
    const items = (picked.length > 0 ? picked : onScreen(view, true)).filter((r) => !r.startsWith("portal:"));
    const boxes = items.map((r) => itemBox(view, r)).filter((b): b is Rect => b !== null);
    if (items.length < 2 || boxes.length < 2) return [{ do: "say", text: "Pick two or more things to line up." }];
    const all = unionOf(boxes)!;
    const how = all.w >= all.h ? "top" : "left";
    return [{ do: "align", items, how }, { do: "say", text: "Lined up " + things(items.length) + " along the " + how + "." }];
  }
  const strokes = selection?.strokes ?? [];
  if (strokes.length > 0) {
    const ids = new Set(strokes);
    const box = unionOf(view.strokes.filter((s) => ids.has(s.id)).map((s) => boxOf(s.xy)));
    if (box !== null) return [{ do: "makeSection", from: { x: box.x - 8, y: box.y - 8, w: box.w + 16, h: box.h + 16 } }, { do: "say", text: "Made a section round your selection." }];
  }
  const group = picked.find((r) => r.startsWith("group:"));
  if (group !== undefined) return [{ do: "makeSection", from: group }, { do: "say", text: "Made a section round that ink." }];
  return [{ do: "say", text: "Select some ink first (the Select tool), then ask again." }];
}

// ---- one model turn --------------------------------------------------------------------------------

/** The agent's past turns as ordna's history: what was asked, done and said, the undone ones marked. */
export function historyOf(turns: readonly TurnRecordView[], names: Parameters<typeof describeActions>[1], last = 8): HistoryTurn[] {
  return turns
    .filter((t) => t.by === "agent")
    .slice(-last)
    .map((t) => {
      const did = describeActions(t.actions ?? [], names, true);
      return { request: t.request ?? "", ...(t.say !== undefined ? { say: t.say } : {}), ...(t.ask !== undefined ? { ask: t.ask } : {}), ...(did !== "" ? { did } : {}), ...(t.state === "undone" ? { undone: true } : {}) };
    });
}

/** The user message's text: ordna's (the page, the agent's past turns, the request) with the page's change history before the request. */
export function messageText(view: PageView, request: string, o: { history?: readonly HistoryTurn[]; changes?: readonly string[]; selected?: readonly string[]; budget?: number }): string {
  const d = digest(view, { budget: o.budget ?? 8000 });
  const asked = request + (o.selected !== undefined && o.selected.length > 0 ? "\n(They have selected: " + o.selected.join(", ") + ". \"This\" means these.)" : "");
  const first = userMessage(d, asked, o.history ?? []).content[0];
  const text = first !== undefined && first.type === "text" ? first.text : "";
  if (o.changes === undefined || o.changes.length === 0) return text;
  const at = text.lastIndexOf("\n\nThe learner asks:\n");
  const block = "\n\nWhat changed on this page lately, newest last (you = the learner):\n" + o.changes.join("\n");
  return at < 0 ? text + block : text.slice(0, at) + block + text.slice(at);
}

export interface AskResult {
  readonly ok: boolean;
  readonly actions: readonly Action[];
  readonly problems: readonly Problem[];
  readonly model: string;
  readonly cost: Cost;
  readonly calls: number;
}

/** One model turn: the page, the history and the request in; ordna's reply read, with one repair round. Model errors are thrown. */
export async function askModel(model: AgentModel, input: { view: PageView; text: string; signal?: AbortSignal; tag?: string }): Promise<AskResult> {
  const system = systemPrompt();
  type Msg = Parameters<AgentModel["complete"]>[0]["messages"][number];
  const messages: Msg[] = [{ role: "user", parts: [{ type: "text", text: input.text }] }];
  let usd: number | undefined = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let name = model.id ?? "agent";
  let calls = 0;
  const context = contextOf(input.view);
  for (let attempt = 0; ; attempt++) {
    const reply = await model.complete({ system, messages, maxOutputTokens: 8000, tag: attempt === 0 ? (input.tag ?? "agent") : (input.tag ?? "agent") + "-repair", ...(input.signal !== undefined ? { signal: input.signal } : {}) });
    calls += 1;
    inputTokens += reply.usage.inputTokens;
    outputTokens += reply.usage.outputTokens;
    usd = usd === undefined || reply.usage.costUsd === undefined ? undefined : usd + reply.usage.costUsd;
    if (reply.model !== "") name = reply.model;
    const parsed = parse(reply.text, context);
    const step = nextStep(parsed, attempt);
    const cost: Cost = { ...(usd !== undefined ? { usd } : {}), inputTokens, outputTokens };
    if (step === "use" && parsed.ok) return { ok: true, actions: parsed.reply.actions, problems: [], model: name, cost, calls };
    if (step === "give-up" || parsed.ok) return { ok: false, actions: [], problems: parsed.ok ? [] : parsed.problems, model: name, cost, calls };
    messages.push({ role: "assistant", parts: [{ type: "text", text: reply.text }] }, { role: "user", parts: [{ type: "text", text: parsed.repair ?? "Send the reply again as one JSON object." }] });
  }
}

export interface TurnInput {
  readonly page: string;
  readonly request: string;
  readonly turn: string;
  readonly visible?: Rect;
  readonly selection?: Selection;
  readonly quick?: Quick;
  /** The page's change history the agent is told, in characters. */
  readonly changesBudget?: number;
  readonly signal?: AbortSignal;
}

/**
 * One turn the person asked for: a quick ask by rule when there is no model (or a section, always
 * by rule), else the model's reply applied. The agent acts at once; the turn is one undo.
 */
export async function runTurn(log: AgentLog, model: AgentModel | null, input: TurnInput): Promise<TurnOutcome> {
  const { view, entries } = await readView(log, input.page, input.visible);
  const byRule = input.quick !== undefined && (model === null || input.quick === "section");
  if (byRule) {
    const actions = quickActions(view, input.quick!, input.selection);
    return act(log, { page: input.page, actions, model: input.quick === "section" ? MODEL_YOU : MODEL_RULE, request: input.request, turn: input.turn, view });
  }
  if (model === null) return { ok: false, say: [], problems: [{ path: "model", reason: "no model is set up" }], intents: [], model: MODEL_RULE, calls: 0 };
  const names = namesOf(entries, input.page);
  const selected = selectionRefs(view, input.selection);
  const text = messageText(view, input.request, {
    history: historyOf(foldTurns(entries, input.page), names),
    changes: changesForModel(foldChanges(entries, input.page, names), input.changesBudget ?? 1200),
    selected,
  });
  const asked = await askModel(model, { view, text, ...(input.signal !== undefined ? { signal: input.signal } : {}) });
  if (!asked.ok) return { ok: false, say: [], problems: asked.problems, intents: [], model: asked.model, cost: asked.cost, calls: asked.calls };
  return act(log, { page: input.page, actions: asked.actions, model: asked.model, request: input.request, cost: asked.cost, turn: input.turn, view, calls: asked.calls });
}

// ---- the answers both sides give ---------------------------------------------------------------

/** What the sheet is given of a page: the newest turns and change lines. */
export const TURNS_SHOWN = 30;
export const CHANGES_SHOWN = 80;

/** A turn's outcome as the page reads it; convert intents go to the page, filing is not here yet. */
export function outcomeView(o: TurnOutcome, costKind: "reported" | "list-price-subscription"): Record<string, unknown> {
  const filing = o.intents.some((i) => i.kind === "file");
  return {
    ok: o.ok,
    ...(o.turn !== undefined ? { turn: o.turn } : {}),
    say: o.say,
    ...(o.ask !== undefined ? { ask: o.ask } : {}),
    problems: [...o.problems, ...(filing ? [{ path: "fileInProject", reason: "filing pages into projects is not here yet" }] : [])],
    convert: o.intents.flatMap((i) => (i.kind === "convert" ? [{ region: i.region, want: i.want }] : [])),
    model: o.model,
    calls: o.calls,
    ...(o.cost !== undefined ? { cost: o.cost } : {}),
    costKind,
  };
}

/** The sheet's state of a page: the conversation, the change history, the neat layers, which model answers. */
export function agentStateView(entries: readonly LoggedEntry[], page: string): { turns: unknown[]; changes: ChangeLine[]; neat: unknown[] } {
  const all = foldTurns(entries, page);
  const redone = new Set(all.flatMap((t) => (t.redoOf !== undefined ? [t.redoOf] : [])));
  const turns = all
    .slice(-TURNS_SHOWN)
    .map((t) => ({
      turn: t.turn,
      state: t.state,
      by: t.by,
      time: t.time,
      ...(t.model !== undefined ? { model: t.model } : {}),
      ...(t.cost !== undefined ? { cost: t.cost } : {}),
      ...(t.request !== undefined ? { request: t.request } : {}),
      ...(t.say !== undefined ? { say: t.say } : {}),
      ...(t.ask !== undefined ? { ask: t.ask } : {}),
      ...(t.problems !== undefined ? { problems: t.problems } : {}),
      ...(t.redoOf !== undefined ? { redoOf: t.redoOf } : {}),
      redoable: t.state === "undone" && t.actions !== undefined && !redone.has(t.turn),
    }));
  // The sheet shows the words a person says; the distances are for the agent only.
  const changes = foldChanges(entries, page, namesOf(entries, page)).slice(-CHANGES_SHOWN).map(({ exact: _exact, ...line }) => line);
  return { turns, changes, neat: foldNeat(entries, page) };
}

