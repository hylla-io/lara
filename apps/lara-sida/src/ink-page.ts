/**
 * Browser entry of the notebook: the endless canvas. A thin layer over tested parts: lara-yta's
 * view, Board (undo and redo), chrome, jumps and rasterise; linje's capture core (pressure, tilt,
 * hover, predicted tail, hold to straighten); and this app's canvas modules (input rules, the
 * stroke sync, the sections and portals, the contract). This file wires pointer, key and server
 * events to them and paints. Model output reaches the page only through textContent or kvot.
 */
import { type Stroke, strokePath } from "linje";
import { createCaptureCore, type PenEvent, type PointerPoint, type PointerRecord } from "linje/pen";
import {
  Board, buttonPosition, centreOn, type ChromeEvent, type ChromeState, chromeStep, clampView, EMPTY_TRAIL, type Finger, fingerDown, fingerMove, fingerUp, fitRect, goBack, HOME,
  type Inertia, INITIAL_CHROME, type Insets, type Jump, type Op, jumpAt, leave, type MakeSurface, NO_GESTURE, type PanSample, panBy, planJump, rasterise, type Rect, startInertia, stepInertia,
  strokeBox, toCanvas, toScreen, union, type View, visibleRect, zoomAbout, BUTTON_SIZE,
} from "lara-yta";
import { API_PAGES, pageLabel, type PageInfo, parsePageList, parsePageReply, renameBody, renamePath } from "./api.ts";
import {
  API_CANVAS_PORTAL, API_CANVAS_REGION, API_CANVAS_VIEW, API_SETTINGS, blobPath, type CanvasSupport, canvasPath, convertBody, convertFailure, convertPath, errorCode,
  parseCanvas, parsePortalReply, parseRegionReply, parseSearch, parseSettings, type Portal, portalBody, portalDeletePath, type Region, regionBody, regionDeletePath, type RegionResult,
  resultBody, resultPath, searchPath, type Settings, settingsBody, type SettingsPatch, supportFor, viewBody, type Want,
} from "./canvas-api.ts";
import {
  type CanvasTool, canvasRecord, canvasStyle, escapeTarget, isCanvasTool, keyAction, type KeyRect, keyRectShape, keyRectStart, keyRectStep, menuClickActivates, type PointerRoute, routePointer, routesOnPenDown,
  sectionShape, viewAfterKey, viewCentre,
} from "./canvas-input.ts";
import { cornerCode, houseVars, inkColour, ytaCorner } from "./canvas-look.ts";
import {
  bytesToBase64, CONVERT_CHOICES, defaultShow, doubtSegments, editableText, editResult, fixDoubt, inkHidden, leanWords, makePortal, parseAt, parsePendingPortal, parseShowModes,
  PENDING_PORTAL_KEY, type PendingPortal, placeQuery, pngFits, pollDelay, RASTER_TRIES, rasterScale, regionName, resultPlace, sectionOf, SHOW_KEY, SHOW_MODES, SHOW_NAMES, type ShowMode,
  stateChanges, stateWords, stillConverting, strokesInShape, portalEndAt,
} from "./canvas-regions.ts";
import { moveOp, placedStrokes, thinForStore, wireOpsFor } from "./canvas-sync.ts";
import { announce, el, getJson, must, ok, postJson, reducedMotion, sendJson } from "./dom.ts";
import { createTapRecogniser } from "./gestures.ts";
import { layoutMap } from "./graph-layout.ts";
import { lassoSelect, strokesBox } from "./lasso.ts";
import { mathSvg } from "./math-view.ts";
import { dismissRefused, emptyOutbox, enqueue, type OutboxState, type SendResult, settle, syncStatus, take } from "./outbox.ts";
import { parsePencilDetail, PENCIL_EVENT } from "./pencil.ts";
import { refusedExport, refusedNotice, sendResultFor } from "./refused.ts";
import { canvasSnap, parseSnapSetting, SNAP_KEY, snapSettingText, snapWords } from "./snap-policy.ts";
import { API_STROKES, isPageId, parseSavedOutbox, parseStrokeList, requestFor, saveOutboxText, type WireOp } from "./wire.ts";

const params = new URLSearchParams(location.search);
const asked = params.get("page") ?? "p1";
const page = isPageId(asked) ? asked : "p1";
const queueKey = "lara-unsent:" + page;
const SETTINGS_KEY = "lara-canvas-settings";
const PEN_SEEN_KEY = "lara-pen-seen";
const BACK_KEY = "lara-portal-back";

const canvasEl = must<HTMLCanvasElement>("#ink");
const ctx = canvasEl.getContext("2d")!;
const overlay = must<HTMLElement>("#overlay");
const menuButton = must<HTMLButtonElement>("#menu");
const panel = must<HTMLElement>("#panel");
const more = must<HTMLElement>("#panel .more");
const undoButton = must<HTMLButtonElement>("#undo");
const redoButton = must<HTMLButtonElement>("#redo");
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-tool]")];
const message = must<HTMLElement>("#message");
const backChip = must<HTMLButtonElement>("#back-chip");
const dark = matchMedia("(prefers-color-scheme: dark)");

// ---- small helpers --------------------------------------------------------------------------

/** A random id. crypto.randomUUID needs a secure context, which plain http over Tailscale is not. */
function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function localGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function localSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode or a full store: the choice lasts until the page closes.
  }
}

function sessionGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function sessionSet(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // As above.
  }
}

let messageTimer: ReturnType<typeof setTimeout> | null = null;
/** A visible sentence that is also read out once; it fades after a while, the canvas stays clear. */
function say(text: string): void {
  if (messageTimer !== null) clearTimeout(messageTimer);
  message.hidden = false;
  message.textContent = "";
  requestAnimationFrame(() => (message.textContent = text));
  messageTimer = setTimeout(() => {
    message.hidden = true;
    messageTimer = null;
  }, 6000);
}

function size(): { width: number; height: number } {
  return { width: canvasEl.clientWidth || innerWidth, height: canvasEl.clientHeight || innerHeight };
}

// ---- the house colours ------------------------------------------------------------------------

let colours = { ink: "#1b1a18", muted: "#6c6860", accent: "#2b55c9" };
function applyHouse(): void {
  const vars = houseVars(dark.matches);
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  colours = { ink: vars["--ink"]!, muted: vars["--muted"]!, accent: vars["--accent"]! };
  redraw();
}

// ---- state ------------------------------------------------------------------------------------

const board = new Board({ historyLimit: 200 });
let view: View = HOME;
let tool: CanvasTool = "pen";
let previousTool: CanvasTool = "pencil";
let settings: Settings = parseSettings(safeJson(localGet(SETTINGS_KEY)));
let settingsOnServer = false;
let support: CanvasSupport = "unreachable";
const regions = new Map<string, Region>();
const portals = new Map<string, Portal>();
/** Regions whose first write has not been answered; a refresh keeps them. */
const unsaved = new Set<string>();
let showModes: Record<string, ShowMode> = parseShowModes(localGet(SHOW_KEY));
let penSeen = localGet(PEN_SEEN_KEY) === "1";
let snapOn = parseSnapSetting(localGet(SNAP_KEY));
let selected: ReadonlySet<string> = new Set();
let trail = EMPTY_TRAIL;
let pending: PendingPortal | null = parsePendingPortal(sessionGet(PENDING_PORTAL_KEY));
/** A section being marked by keyboard (section tool, Enter on the canvas). */
let keyRect: KeyRect | null = null;

function safeJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const regionOrder = (): Region[] => [...regions.values()].sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
const regionNumber = (id: string): number => regionOrder().findIndex((r) => r.id === id) + 1;
const nameOf = (r: Region): string => regionName(r, regionNumber(r.id));
const showOf = (r: Region): ShowMode => showModes[r.id] ?? defaultShow(r.strokeIds.some((id) => board.strokes.has(id)));
const rectOfRegion = (r: { readonly rect: Region["rect"] }): Rect => ({ minX: r.rect.x, minY: r.rect.y, maxX: r.rect.x + r.rect.w, maxY: r.rect.y + r.rect.h });

/** Ids of strokes whose region shows its result in their place. */
function hiddenInk(): Set<string> {
  const out = new Set<string>();
  for (const r of regions.values()) if (inkHidden(r, showOf(r))) for (const id of r.strokeIds) out.add(id);
  return out;
}

// ---- painting ---------------------------------------------------------------------------------

const paths = new WeakMap<Stroke, { path: Path2D; opacity: number }>();
let frame = 0;

function pathOf(s: Stroke): { path: Path2D; opacity: number } {
  let p = paths.get(s);
  if (!p) {
    const sp = strokePath(s);
    p = { path: new Path2D(sp.d), opacity: sp.opacity };
    paths.set(s, p);
  }
  return p;
}

type LiveKind = "ink" | "erase" | "lasso" | "move" | "section" | "portal";
interface Live {
  readonly kind: LiveKind;
  readonly stroke: Stroke;
  predicted: readonly Stroke["samples"][number][];
  clean: Stroke | null;
  /** For a move of the selection: where it began. */
  readonly from?: { x: number; y: number };
}
const live = new Map<number, Live>();
let dragOffset: { dx: number; dy: number } | null = null;
let hoverAt: { x: number; y: number } | null = null;

function redraw(): void {
  if (!frame) frame = requestAnimationFrame(paint);
}

function regionPath(r: Region): Path2D {
  const p = new Path2D();
  if (r.lasso && r.lasso.length >= 3) {
    r.lasso.forEach(([x, y], i) => (i === 0 ? p.moveTo(x, y) : p.lineTo(x, y)));
    p.closePath();
  } else {
    p.rect(r.rect.x, r.rect.y, r.rect.w, r.rect.h);
  }
  return p;
}

function paint(): void {
  frame = 0;
  const dpr = devicePixelRatio || 1;
  const { width, height } = size();
  if (canvasEl.width !== Math.round(width * dpr) || canvasEl.height !== Math.round(height * dpr)) {
    canvasEl.width = Math.round(width * dpr);
    canvasEl.height = Math.round(height * dpr);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  const k = dpr * view.scale;
  ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
  const px = 1 / view.scale;
  // Sections: a quiet dashed outline, there without being chrome.
  ctx.lineWidth = 1.25 * px;
  ctx.setLineDash([5 * px, 5 * px]);
  for (const r of regions.values()) {
    ctx.globalAlpha = r.state === "converting" ? 0.9 : 0.55;
    ctx.strokeStyle = r.state === "converting" ? colours.accent : colours.muted;
    ctx.stroke(regionPath(r));
  }
  ctx.setLineDash([]);
  const hidden = hiddenInk();
  for (const s of board.strokes.inRect(visibleRect(view, { width, height }))) {
    if (hidden.has(s.meta.id)) continue;
    const p = pathOf(s);
    const moving = dragOffset !== null && selected.has(s.meta.id);
    if (moving) {
      ctx.save();
      ctx.translate(dragOffset!.dx, dragOffset!.dy);
    }
    ctx.globalAlpha = p.opacity;
    ctx.fillStyle = inkColour(s.meta.color, colours.ink);
    ctx.fill(p.path);
    if (moving) ctx.restore();
  }
  ctx.globalAlpha = 1;
  const box = selectionBox();
  if (box) {
    ctx.strokeStyle = colours.accent;
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.strokeRect(box.x + (dragOffset?.dx ?? 0), box.y + (dragOffset?.dy ?? 0), box.w, box.h);
    ctx.setLineDash([]);
  }
  for (const l of live.values()) {
    if (l.kind === "ink") {
      const s = l.clean ?? { meta: l.stroke.meta, samples: [...l.stroke.samples, ...l.predicted] };
      if (s.samples.length === 0) continue;
      const sp = strokePath(s);
      ctx.globalAlpha = sp.opacity;
      ctx.fillStyle = inkColour(s.meta.color, colours.ink);
      ctx.fill(new Path2D(sp.d));
      ctx.globalAlpha = 1;
    } else if (l.kind === "lasso" || l.kind === "section") {
      ctx.strokeStyle = colours.accent;
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([6 * px, 5 * px]);
      ctx.beginPath();
      l.stroke.samples.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  if (hoverAt) {
    ctx.fillStyle = colours.muted;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(hoverAt.x, hoverAt.y, 2.5 * px, 0, 2 * Math.PI);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (keyRect) {
    const s = keyRectShape(keyRect).rect;
    ctx.strokeStyle = colours.accent;
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([6 * px, 5 * px]);
    ctx.strokeRect(s.x, s.y, s.w, s.h);
    ctx.setLineDash([]);
  }
  if (pending && pending.page === page) {
    ctx.strokeStyle = colours.accent;
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.arc(pending.from.x, pending.from.y, 10 * px, 0, 2 * Math.PI);
    ctx.stroke();
  }
}

function updateLabel(): void {
  const n = board.strokes.size;
  const m = regions.size;
  canvasEl.setAttribute("aria-label", "Canvas, " + n + (n === 1 ? " stroke" : " strokes") + (m > 0 ? ", " + m + (m === 1 ? " section" : " sections") : ""));
  undoButton.disabled = !board.history.canUndo;
  redoButton.disabled = !board.history.canRedo;
}

// ---- the view, motion and jumps ----------------------------------------------------------------

let inertia: Inertia | null = null;
let jump: { plan: Jump; start: number } | null = null;
let motion = 0;
let viewTimer: ReturnType<typeof setTimeout> | null = null;

function setView(next: View): void {
  view = clampView(next);
  // The view in plain numbers, for the browser checks to read; nothing else uses it.
  canvasEl.dataset.view = view.x.toFixed(2) + "," + view.y.toFixed(2) + "," + view.scale.toFixed(4);
  redraw();
  placeOverlay();
  if (support !== "canvas") return;
  // The view is remembered per page, once the hand has stopped.
  if (viewTimer !== null) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = null;
    void sendJson("PUT", API_CANVAS_VIEW, viewBody(page, { x: view.x, y: view.y, zoom: view.scale }));
  }, 1200);
}

function animate(now: number): void {
  motion = 0;
  if (jump) {
    const at = jumpAt(jump.plan, now - jump.start);
    setView(at.view);
    if (at.done) jump = null;
  } else if (inertia) {
    const step = stepInertia(inertia, view, 16);
    inertia = step.inertia;
    setView(step.view);
  }
  if (jump || inertia) motion = requestAnimationFrame(animate);
}

function stopMotion(): void {
  inertia = null;
  jump = null;
  if (motion) cancelAnimationFrame(motion);
  motion = 0;
}

/** Glides to a view (at once with reduced motion), leaving a way back. */
function jumpTo(target: View, words: string): void {
  stopMotion();
  trail = leave(trail, view);
  const plan = planJump(view, target, size(), reducedMotion());
  if (plan.durationMs === 0) setView(target);
  else {
    jump = { plan, start: performance.now() };
    motion = requestAnimationFrame(animate);
  }
  paintBack();
  announce(words);
}

const backPage = params.get("back");
function paintBack(): void {
  backChip.hidden = trail.back.length === 0 && !(backPage !== null && isPageId(backPage));
}

backChip.addEventListener("click", () => {
  const r = goBack(trail, view);
  if (r) {
    stopMotion();
    trail = r.trail;
    const plan = planJump(view, r.view, size(), reducedMotion());
    if (plan.durationMs === 0) setView(r.view);
    else {
      jump = { plan, start: performance.now() };
      motion = requestAnimationFrame(animate);
    }
    paintBack();
    announce("Back.");
    if (backChip.hidden) canvasEl.focus();
    return;
  }
  const saved = safeJson(sessionGet(BACK_KEY)) as { page?: unknown; x?: unknown; y?: unknown; zoom?: unknown } | null;
  if (backPage !== null && isPageId(backPage)) {
    const ok2 = saved && saved.page === backPage && typeof saved.x === "number" && typeof saved.y === "number" && typeof saved.zoom === "number";
    location.assign(ok2 ? placeQuery({ page: backPage, x: saved.x as number, y: saved.y as number, zoom: saved.zoom as number }) : "?page=" + encodeURIComponent(backPage));
  }
});

function regionView(r: Region): View {
  return fitRect(rectOfRegion(r), size(), 64);
}

function everything(): Rect | null {
  let box: Rect | null = null;
  for (const s of board.strokes.all()) box = box ? union(box, strokeBox(s)) : strokeBox(s);
  for (const r of regions.values()) box = box ? union(box, rectOfRegion(r)) : rectOfRegion(r);
  return box;
}

/** Follows a portal: a glide on this page, or the other page opened at its end. */
function follow(p: Portal): void {
  if (p.to.page === page) {
    const target = p.to.region ? regions.get(p.to.region) : undefined;
    jumpTo(target ? regionView(target) : centreOn(p.to, view.scale, size()), "Went to " + (p.label ?? (target ? nameOf(target) : "the portal's end")) + ". Back returns.");
    return;
  }
  const c = toCanvas(view, { x: size().width / 2, y: size().height / 2 });
  sessionSet(BACK_KEY, JSON.stringify({ page, x: c.x, y: c.y, zoom: view.scale }));
  location.assign(placeQuery({ page: p.to.page, x: p.to.x, y: p.to.y, zoom: view.scale, ...(p.to.region ? { region: p.to.region } : {}), back: page }));
}

// ---- over the canvas: handles, menus, results, portal chips --------------------------------------

const handles = new Map<string, HTMLButtonElement>();
const cards = new Map<string, { el: HTMLElement; sig: string }>();
const chips = new Map<string, HTMLButtonElement>();
let menuFor: string | null = null;
let menuEl: HTMLElement | null = null;
/** A result being corrected: it is not drawn again under the person's hands. */
let editing: string | null = null;

function renderOverlay(): void {
  for (const [id, h] of handles) if (!regions.has(id)) (h.remove(), handles.delete(id));
  for (const [id, c] of cards) if (!regions.has(id)) (c.el.remove(), cards.delete(id));
  for (const r of regionOrder()) {
    let h = handles.get(r.id);
    if (!h) {
      const hb = el("button", { class: "handle", attrs: { type: "button", "aria-expanded": "false", "aria-controls": "region-menu" } });
      hb.addEventListener("click", () => (menuFor === r.id ? closeRegionMenu(true) : openRegionMenu(r.id)));
      overlay.append(hb);
      handles.set(r.id, hb);
      h = hb;
    }
    h.dataset.state = r.state;
    h.setAttribute("aria-label", nameOf(r) + ", " + stateWords(r) + ": options");
    const mode = showOf(r);
    const place = resultPlace(r, mode);
    const sig = place === null ? "" : JSON.stringify([r.changed, r.result, r.image, mode]);
    const had = cards.get(r.id);
    if (editing === r.id) continue;
    if (place === null) {
      if (had) (had.el.remove(), cards.delete(r.id));
    } else if (!had || had.sig !== sig) {
      const card = resultCard(r);
      if (had) had.el.replaceWith(card);
      else overlay.prepend(card);
      cards.set(r.id, { el: card, sig });
    }
  }
  const here = [...portals.values()].filter((p) => p.page === page);
  for (const [id, c] of chips) if (!here.some((p) => p.id === id)) (c.remove(), chips.delete(id));
  for (const p of here) {
    if (chips.has(p.id)) continue;
    const c = el("button", { class: "chip portal", text: "→", attrs: { type: "button", "aria-label": portalWords(p) } });
    c.addEventListener("click", () => follow(p));
    overlay.append(c);
    chips.set(p.id, c);
  }
  if (menuFor !== null && !regions.has(menuFor)) closeRegionMenu(false);
  else if (menuFor !== null) fillRegionMenu(menuFor);
  renderPortalList();
  updateLabel();
  placeOverlay();
  redraw();
}

function portalWords(p: Portal): string {
  const target = p.to.page === page && p.to.region ? regions.get(p.to.region) : undefined;
  const where = p.to.page !== page ? "page " + p.to.page : target ? nameOf(target) : "another place";
  return "Portal" + (p.label ? " " + p.label : "") + " to " + where + (p.by === "agent" ? ", made by the agent" : "");
}

const clampN = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function placeOverlay(): void {
  const { width, height } = size();
  const s = view.scale;
  for (const r of regions.values()) {
    const h = handles.get(r.id);
    if (!h) continue;
    const at = toScreen(view, { x: r.rect.x + r.rect.w, y: r.rect.y });
    h.style.transform = "translate(" + (at.x - 22).toFixed(1) + "px," + (at.y - 22).toFixed(1) + "px)";
    const card = cards.get(r.id)?.el;
    if (!card) continue;
    const top = toScreen(view, { x: r.rect.x, y: r.rect.y });
    if (resultPlace(r, showOf(r)) === "over") {
      card.style.width = Math.max(120, r.rect.w * s) + "px";
      card.style.minHeight = Math.max(44, r.rect.h * s) + "px";
      card.style.fontSize = clampN(16 * s, 10, 40).toFixed(1) + "px";
      card.style.transform = "translate(" + top.x.toFixed(1) + "px," + top.y.toFixed(1) + "px)";
    } else {
      card.style.width = clampN(r.rect.w * s, 220, 480) + "px";
      card.style.minHeight = "";
      card.style.fontSize = clampN(16 * s, 12, 22).toFixed(1) + "px";
      card.style.transform = "translate(" + (at.x + 28).toFixed(1) + "px," + top.y.toFixed(1) + "px)";
    }
  }
  for (const p of portals.values()) {
    const c = chips.get(p.id);
    if (!c) continue;
    const at = toScreen(view, p.from);
    c.style.transform = "translate(" + (at.x - 22).toFixed(1) + "px," + (at.y - 22).toFixed(1) + "px)";
  }
  if (menuEl && menuFor) {
    const h = handles.get(menuFor);
    const r = regions.get(menuFor);
    if (h && r) {
      const at = toScreen(view, { x: r.rect.x + r.rect.w, y: r.rect.y });
      const w = menuEl.offsetWidth || 260;
      const mh = menuEl.offsetHeight || 300;
      const x = clampN(at.x - w + 22, 8, Math.max(8, width - w - 8));
      const y = clampN(at.y + 26, 8, Math.max(8, height - mh - 8));
      menuEl.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
    }
  }
}

function openRegionMenu(id: string): void {
  closeRegionMenu(false);
  menuFor = id;
  menuEl = el("div", { class: "region-menu", attrs: { id: "region-menu", role: "group" } });
  menuEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeRegionMenu(true);
    }
  });
  overlay.append(menuEl);
  handles.get(id)?.setAttribute("aria-expanded", "true");
  fillRegionMenu(id);
  placeOverlay();
  menuEl.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
}

function closeRegionMenu(focusHandle: boolean): void {
  if (menuFor === null) return;
  const h = handles.get(menuFor);
  h?.setAttribute("aria-expanded", "false");
  menuEl?.remove();
  menuEl = null;
  menuFor = null;
  if (focusHandle) h?.focus();
}

function menuButtonOf(text: string, act: string, onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = el("button", { text, attrs: { type: "button", "data-act": act, ...attrs } });
  b.addEventListener("click", onClick);
  return b;
}

/** Fills the open menu; called again when its region changes, keeping the focus on the same choice. */
function fillRegionMenu(id: string): void {
  const r = regions.get(id);
  if (!r || !menuEl) return;
  const focusedAct = (document.activeElement as HTMLElement | null)?.closest(".region-menu") ? (document.activeElement as HTMLElement).dataset.act : undefined;
  const name = nameOf(r);
  menuEl.setAttribute("aria-label", name);
  const parts: HTMLElement[] = [el("h3", { text: name }), el("p", { class: "state", text: stateWords(r) })];
  if (support === "canvas") {
    const convertRow = el("div", { class: "row", attrs: { role: "group", "aria-label": "Convert to" } });
    for (const c of CONVERT_CHOICES) {
      const b = menuButtonOf(c.label, "convert-" + c.want, () => void convert(r.id, c.want), { "aria-label": c.want === "auto" ? "Convert: you choose" : "Convert to " + c.label.replace("Keep as image", "an image, kept as it is") });
      if (r.state === "converting") b.disabled = true;
      convertRow.append(b);
    }
    parts.push(el("p", { class: "state", text: "Convert to" }), convertRow);
  }
  if (r.state === "converted") {
    const show = el("div", { class: "row", attrs: { role: "group", "aria-label": "Show" } });
    for (const m of SHOW_MODES) {
      show.append(
        menuButtonOf(SHOW_NAMES[m], "show-" + m, () => {
          showModes = { ...showModes, [r.id]: m };
          localSet(SHOW_KEY, JSON.stringify(showModes));
          renderOverlay();
          announce(name + ": " + (m === "ink" ? "your ink." : m === "result" ? "the result in place of your ink." : "your ink and the result side by side."));
        }, { "aria-pressed": String(showOf(r) === m) }),
      );
    }
    parts.push(el("p", { class: "state", text: "Show" }), show);
  }
  parts.push(
    menuButtonOf("Remove section", "remove", () => void removeRegion(r.id), { "aria-label": "Remove " + name + ", keeping its ink" }),
    menuButtonOf("Close", "close", () => closeRegionMenu(true)),
  );
  menuEl.replaceChildren(...parts);
  if (focusedAct) menuEl.querySelector<HTMLButtonElement>('[data-act="' + focusedAct + '"]:not([disabled])')?.focus();
}

// ---- result cards ------------------------------------------------------------------------------

function resultCard(r: Region): HTMLElement {
  const name = nameOf(r);
  const card = el("div", { class: "result", attrs: { role: "group", "aria-label": name + ", result" } });
  const res = r.result;
  if (!res) return card;
  switch (res.kind) {
    case "text":
      card.append(textWithDoubts(r, res.text ?? ""));
      break;
    case "latex": {
      const svg = res.latex !== undefined ? mathSvg({ latex: res.latex, em: 18 }) : null;
      card.append(svg ?? el("pre", { text: res.latex ?? "" }));
      break;
    }
    case "lean": {
      if (res.lean) {
        card.append(el("pre", { text: res.lean.statement }), el("p", { class: "check " + res.lean.checked, text: leanWords(res.lean) }));
        if (res.lean.errors && res.lean.errors.length > 0) card.append(el("ul", {}, res.lean.errors.slice(0, 20).map((e) => el("li", { text: e }))));
      } else if (res.latex !== undefined) card.append(el("pre", { text: res.latex }));
      break;
    }
    case "graph":
      card.append(res.graph ? graphSvg(res.graph) : el("p", { class: "meta", text: "The graph came back empty." }));
      break;
    case "image":
      card.append(
        r.image ? el("img", { attrs: { src: blobPath(r.image.blob), alt: name + ", your writing kept as an image", width: String(r.image.width), height: String(r.image.height) } }) : el("p", { class: "meta", text: "Kept as an image." }),
      );
      break;
  }
  if (res.note) card.append(el("p", { class: "meta", text: res.note }));
  const field = editableText(res);
  const doubts = res.doubts ?? [];
  const listed = res.kind === "text" ? doubtSegments(field ?? "", doubts).unplaced : doubts.map((_, i) => i);
  if (listed.length > 0) {
    const row = el("div", { class: "row", attrs: { role: "group", "aria-label": "Unsure parts" } });
    for (const i of listed) row.append(doubtButton(r, i, "Unsure: " + doubts[i]!.text));
    card.append(row);
  }
  if (field !== undefined && support === "canvas") {
    const edit = el("button", { text: "Edit", attrs: { type: "button", "aria-label": "Edit " + name + "'s result" } });
    edit.addEventListener("click", () => openEditor(r, card, field, null));
    card.append(el("div", { class: "row" }, [edit]));
  }
  return card;
}

function textWithDoubts(r: Region, text: string): HTMLElement {
  const p = el("p", { class: "text" });
  const { segments } = doubtSegments(text, r.result?.doubts ?? []);
  for (const s of segments) p.append(s.doubt === undefined ? document.createTextNode(s.text) : doubtButton(r, s.doubt, s.text));
  return p;
}

function doubtButton(r: Region, index: number, text: string): HTMLButtonElement {
  const b = el("button", { class: "doubt", text, attrs: { type: "button", "aria-label": "Unsure: " + (r.result?.doubts?.[index]?.text ?? text) + ". Fix it" } });
  b.addEventListener("click", () => {
    const card = cards.get(r.id)?.el;
    const d = r.result?.doubts?.[index];
    if (card && d) openEditor(r, card, d.text, index);
  });
  return b;
}

/** A small form inside the card: fix one doubt, or the whole text; Save sends the correction. */
function openEditor(r: Region, card: HTMLElement, value: string, doubt: number | null): void {
  card.querySelector(".fix")?.remove();
  editing = r.id;
  const label = doubt === null ? "Result of " + nameOf(r) : "Correct the unsure part";
  const id = "fix-" + r.id;
  const input = doubt === null ? el("textarea", { attrs: { id, rows: "4" } }) : el("input", { attrs: { id, type: "text", maxlength: "2000", autocomplete: "off" } });
  input.value = value;
  const form = el("form", { class: "fix" }, [el("label", { text: label, attrs: { for: id } }), input]);
  const alternatives = doubt === null ? [] : (r.result?.doubts?.[doubt]?.alternatives ?? []);
  if (alternatives.length > 0) {
    const row = el("div", { class: "row", attrs: { role: "group", "aria-label": "Suggestions" } });
    for (const a of alternatives.slice(0, 6)) {
      const b = el("button", { text: a, attrs: { type: "button" } });
      b.addEventListener("click", () => {
        input.value = a;
        input.focus();
      });
      row.append(b);
    }
    form.append(row);
  }
  const save = el("button", { text: "Save", attrs: { type: "submit" } });
  const cancel = el("button", { text: "Cancel", attrs: { type: "button" } });
  form.append(el("div", { class: "row" }, [save, cancel]));
  const done = (): void => {
    editing = null;
    form.remove();
    cards.delete(r.id);
    card.remove();
    renderOverlay();
    handles.get(r.id)?.focus();
  };
  cancel.addEventListener("click", done);
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      done();
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const now = regions.get(r.id);
    if (!now?.result) return done();
    const next: RegionResult = doubt === null ? editResult(now.result, input.value) : fixDoubt(now.result, doubt, input.value);
    void saveResult(r.id, next).then(done);
  });
  card.append(form);
  input.focus();
}

async function saveResult(id: string, result: RegionResult): Promise<void> {
  const answer = await postJson(resultPath(id), resultBody(page, result));
  const got = ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (got) {
    regions.set(id, got);
    announce("Saved.");
  } else say("The correction was not saved. Try again.");
}

/** A graph result as nodes and edges, laid out in layers; labels go in as text only. */
function graphSvg(g: NonNullable<RegionResult["graph"]>): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const size2 = { nodeW: 120, nodeH: 36, gapX: 48, gapY: 16 };
  const layout = layoutMap(g.nodes.map((n) => n.id), g.edges.map((e) => [e.from, e.to] as const), size2);
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "graph");
  svg.setAttribute("viewBox", "-4 -4 " + (layout.width + 8) + " " + (layout.height + 8));
  svg.setAttribute("role", "img");
  const label = new Map(g.nodes.map((n) => [n.id, n.label]));
  svg.setAttribute("aria-label", "Graph of " + g.nodes.length + " nodes: " + g.nodes.slice(0, 20).map((n) => n.label).join(", ") + ". " + g.edges.slice(0, 20).map((e) => (label.get(e.from) ?? "") + " to " + (label.get(e.to) ?? "") + (e.label ? " (" + e.label + ")" : "")).join("; "));
  for (const e of layout.edges) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", e.d);
    svg.append(path);
  }
  for (const n of layout.nodes) {
    const rect = document.createElementNS(NS, "rect");
    rect.setAttribute("x", String(n.x));
    rect.setAttribute("y", String(n.y));
    rect.setAttribute("width", String(size2.nodeW));
    rect.setAttribute("height", String(size2.nodeH));
    rect.setAttribute("rx", "8");
    const text = document.createElementNS(NS, "text");
    text.setAttribute("x", String(n.x + 8));
    text.setAttribute("y", String(n.y + 23));
    const words = label.get(n.id) ?? n.id;
    text.textContent = words.length > 16 ? words.slice(0, 15) + "…" : words;
    svg.append(rect, text);
  }
  return svg;
}

// ---- sections: make, join, remove, convert ---------------------------------------------------

async function putRegion(r: Region): Promise<boolean> {
  unsaved.add(r.id);
  const answer = await sendJson("PUT", API_CANVAS_REGION, regionBody(page, { id: r.id, rect: r.rect, ...(r.lasso ? { lasso: r.lasso } : {}), ...(r.title !== undefined ? { title: r.title } : {}), strokeIds: r.strokeIds }));
  unsaved.delete(r.id);
  const got = ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (got) {
    // The server's copy, but the person's newest stroke list stays if more ink joined meanwhile.
    const now = regions.get(r.id);
    regions.set(r.id, now && now.strokeIds.length > got.strokeIds.length ? { ...got, strokeIds: now.strokeIds } : got);
    renderOverlay();
    return true;
  }
  return false;
}

async function makeRegion(shape: { rect: Region["rect"]; lasso?: Region["lasso"] }, strokeIds: readonly string[], words: boolean): Promise<Region | null> {
  if (support !== "canvas") {
    say("This server keeps strokes only, so sections wait for a newer server.");
    return null;
  }
  const now = Date.now();
  const r: Region = { id: randomId(), page, rect: shape.rect, ...(shape.lasso ? { lasso: shape.lasso } : {}), state: "ink", strokeIds, created: now, changed: now };
  regions.set(r.id, r);
  renderOverlay();
  if (!(await putRegion(r))) {
    regions.delete(r.id);
    renderOverlay();
    say("The section was not kept by the server. Try again.");
    return null;
  }
  if (words) announce(nameOf(r) + " made around " + strokeIds.length + (strokeIds.length === 1 ? " stroke" : " strokes") + ". Its handle is at its top right.");
  return regions.get(r.id) ?? r;
}

/** New ink written inside a section that is still ink joins it, so a section can be marked first and written in after. */
function joinRegions(stroke: Stroke): void {
  for (const r of regions.values()) {
    if (r.state !== "ink" || r.strokeIds.includes(stroke.meta.id)) continue;
    if (strokesInShape(r, [stroke]).length === 0) continue;
    const next = { ...r, strokeIds: [...r.strokeIds, stroke.meta.id] };
    regions.set(r.id, next);
    void putRegion(next);
  }
}

async function removeRegion(id: string): Promise<void> {
  const r = regions.get(id);
  if (!r) return;
  const name = nameOf(r);
  closeRegionMenu(false);
  const answer = await sendJson("DELETE", regionDeletePath(id, page));
  if (!ok(answer)) return say("The section was not removed. Try again.");
  regions.delete(id);
  renderOverlay();
  canvasEl.focus();
  announce(name + " removed; its ink stays.");
}

const makeSurface: MakeSurface = (width, height) => {
  const off = Object.assign(document.createElement("canvas"), { width, height });
  const c = off.getContext("2d")!;
  const context = {
    get fillStyle(): string {
      return String(c.fillStyle);
    },
    set fillStyle(v: string) {
      c.fillStyle = v;
    },
    get globalAlpha(): number {
      return c.globalAlpha;
    },
    set globalAlpha(v: number) {
      c.globalAlpha = v;
    },
    setTransform: (a: number, b: number, cc: number, d: number, e: number, f: number) => c.setTransform(a, b, cc, d, e, f),
    fillRect: (x: number, y: number, w: number, h: number) => c.fillRect(x, y, w, h),
    fillPath: (d: string) => c.fill(new Path2D(d)),
  };
  return {
    context,
    png: async () => {
      const blob = await new Promise<Blob>((res, rej) => off.toBlob((b) => (b ? res(b) : rej(new Error("no PNG"))), "image/png"));
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
};

async function convert(id: string, want: Want): Promise<void> {
  const r = regions.get(id);
  if (!r || r.state === "converting") return;
  const get = (sid: string): Stroke | undefined => board.strokes.get(sid);
  const strokes = r.strokeIds.map(get).filter((s): s is Stroke => s !== undefined);
  if (strokes.length === 0) return say("This section holds no ink to convert.");
  let raster: Awaited<ReturnType<typeof rasterise>> | null = null;
  try {
    for (const maxPixels of RASTER_TRIES) {
      // Dark ink on white, whatever the scheme: the reader always gets the same picture.
      const tried = await rasterise(sectionOf(r), get, { scale: rasterScale(strokes), background: "#ffffff", ink: () => "#000000", maxPixels }, makeSurface);
      if (pngFits(tried.png.length)) {
        raster = tried;
        break;
      }
    }
  } catch {
    raster = null;
  }
  if (!raster) return say("This section could not be drawn as a picture small enough to send. Make it smaller.");
  const name = nameOf(r);
  regions.set(id, { ...r, state: "converting" });
  renderOverlay();
  announce("Converting " + name + ".");
  const answer = await postJson(convertPath(id), convertBody({ page, want, png: bytesToBase64(raster.png), width: raster.width, height: raster.height }));
  const got = answer.status === 202 || ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (!got) {
    regions.set(id, r);
    renderOverlay();
    return say(convertFailure(answer.status, errorCode(answer.body)));
  }
  regions.set(id, got);
  renderOverlay();
  if (got.state === "converting") startPolling();
  else announce(name + ": " + stateWords(got) + ".");
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollAttempt = 0;

function startPolling(): void {
  if (pollTimer !== null) return;
  pollAttempt = 0;
  schedulePoll();
}

function schedulePoll(): void {
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    await refreshCanvas();
    if (stillConverting(regions.values())) {
      pollAttempt += 1;
      schedulePoll();
    }
  }, pollDelay(pollAttempt));
}

/** Reads the canvas again: new results, an agent's portals. Each finished conversion is said once, together. */
async function refreshCanvas(): Promise<void> {
  const answer = await getJson(canvasPath(page));
  const c = ok(answer) ? parseCanvas(answer.body, page) : undefined;
  if (!c) return;
  const before = new Map(regions);
  const changed = stateChanges(before, c.regions);
  for (const id of [...regions.keys()]) if (!unsaved.has(id)) regions.delete(id);
  for (const r of c.regions) if (!unsaved.has(r.id)) regions.set(r.id, r);
  portals.clear();
  for (const p of c.portals) portals.set(p.id, p);
  renderOverlay();
  if (changed.length > 0) announce(changed.map((r) => nameOf(r) + ": " + stateWords(r) + ".").join(" "));
}

/** "Convert everything in view": one section round the ink on screen, converted as the reader sees fit. */
async function convertView(): Promise<void> {
  const hidden = hiddenInk();
  const strokes = board.strokes.inRect(visibleRect(view, size())).filter((s) => !hidden.has(s.meta.id));
  const box = strokesBox(strokes, 8);
  if (!box || strokes.length === 0) return say("There is no ink on screen to convert.");
  applyChrome({ type: "escape" });
  const r = await makeRegion({ rect: box }, strokes.map((s) => s.meta.id), false);
  if (r) await convert(r.id, "auto");
}

// ---- portals -----------------------------------------------------------------------------------

const portalBar = must<HTMLElement>("#portal-bar");
const portalText = must<HTMLElement>("#portal-text");

function paintPortalBar(): void {
  portalBar.hidden = pending === null;
  portalText.textContent = pending === null ? "" : pending.page === page ? "Portal: now go where it leads and tap there." : "Portal from another page: tap where it leads.";
}

async function portalTap(at: { x: number; y: number }): Promise<void> {
  if (support !== "canvas") return say("This server keeps strokes only, so portals wait for a newer server.");
  const end = portalEndAt(at, regions.values());
  if (pending === null) {
    pending = { page, from: end };
    sessionSet(PENDING_PORTAL_KEY, JSON.stringify(pending));
    paintPortalBar();
    redraw();
    announce("Portal started. Go where it leads, on this page or another, and tap there.");
    return;
  }
  const from = pending;
  pending = null;
  sessionSet(PENDING_PORTAL_KEY, null);
  paintPortalBar();
  const p = makePortal({ id: randomId(), page: from.page, from: from.from, toPage: page, to: end, created: Date.now() });
  const answer = await sendJson("PUT", API_CANVAS_PORTAL, portalBody(from.page, p));
  const got = ok(answer) ? parsePortalReply(answer.body) : undefined;
  if (!got) return say("The portal was not kept by the server. Try again.");
  if (got.page === page) portals.set(got.id, got);
  renderOverlay();
  announce(from.page === page ? "Portal made. Its arrow is where it starts." : "Portal made from page " + from.page + ".");
}

must<HTMLButtonElement>("#portal-cancel").addEventListener("click", () => {
  pending = null;
  sessionSet(PENDING_PORTAL_KEY, null);
  paintPortalBar();
  redraw();
  canvasEl.focus();
  announce("Portal cancelled.");
});

function renderPortalList(): void {
  const list = must<HTMLUListElement>("#portal-list");
  const here = [...portals.values()].filter((p) => p.page === page);
  list.replaceChildren(
    ...here.map((p) => {
      const go = el("button", { text: "Go", attrs: { type: "button", "aria-label": "Go: " + portalWords(p) } });
      go.addEventListener("click", () => {
        applyChrome({ type: "escape" });
        follow(p);
      });
      const remove = el("button", { text: "Remove", attrs: { type: "button", "aria-label": "Remove " + portalWords(p) } });
      remove.addEventListener("click", async () => {
        const answer = await sendJson("DELETE", portalDeletePath(p.id, page));
        if (!ok(answer)) return say("The portal was not removed. Try again.");
        portals.delete(p.id);
        renderOverlay();
        menuButton.focus();
        announce("Portal removed.");
      });
      return el("li", {}, [el("span", { text: portalWords(p) }), go, remove]);
    }),
  );
  if (here.length === 0) list.append(el("li", { class: "note", text: "None yet." }));
}

// ---- selection -------------------------------------------------------------------------------------

const selectBar = must<HTMLElement>("#select-bar");
const selectCount = must<HTMLElement>("#select-count");

function selectionBox(): { x: number; y: number; w: number; h: number } | undefined {
  if (selected.size === 0) return undefined;
  return strokesBox([...selected].map((id) => board.strokes.get(id)).filter((s): s is Stroke => s !== undefined), 6);
}

function setSelection(ids: readonly string[]): void {
  const had = selected.size;
  selected = new Set(ids.filter((id) => board.strokes.has(id)));
  const n = selected.size;
  selectBar.hidden = n === 0;
  selectCount.textContent = n + (n === 1 ? " stroke selected" : " strokes selected");
  if (n !== had) announce(n === 0 ? "Selection cleared." : selectCount.textContent + ". Drag inside the box, or use the arrow keys, to move.");
  redraw();
}

function moveSelection(dx: number, dy: number): void {
  if (selected.size === 0 || (dx === 0 && dy === 0)) return;
  const { op, ids } = moveOp(placedStrokes(board, selected), dx, dy, randomId);
  board.do(op);
  setSelection(ids);
}

must<HTMLButtonElement>("#select-delete").addEventListener("click", () => {
  const n = selected.size;
  board.do(board.removal(selected));
  setSelection([]);
  canvasEl.focus();
  announce(n + (n === 1 ? " stroke deleted." : " strokes deleted.") + " Undo brings it back.");
});
must<HTMLButtonElement>("#select-done").addEventListener("click", () => {
  setSelection([]);
  canvasEl.focus();
});
must<HTMLButtonElement>("#select-section").addEventListener("click", () => {
  const box = selectionBox();
  const ids = [...selected];
  if (!box) return;
  setSelection([]);
  void makeRegion({ rect: box }, ids, true);
});

// ---- ink: capture through linje, every change through the Board ---------------------------------

let eraseOps: Op[] = [];
let loading = false;
let known = new Set<string>();
let inkMemoryOnly = false;

function commitInk(stroke: Stroke, original: Stroke | undefined): void {
  const level = settings.ink.level;
  if (original) {
    // Two steps, so Undo first gives back the ink as written, then takes it away.
    const written = thinForStore(original, level);
    const clean = thinForStore(stroke, level);
    board.do({ kind: "add", strokes: [{ stroke: written }] });
    board.do({ kind: "batch", ops: [{ kind: "remove", strokes: placedStrokes(board, [written.meta.id]) }, { kind: "add", strokes: [{ stroke: clean }] }] });
    joinRegions(clean);
    return;
  }
  const kept = thinForStore(stroke, level);
  board.do({ kind: "add", strokes: [{ stroke: kept }] });
  joinRegions(kept);
}

function eraseAt(points: readonly { x: number; y: number }[]): void {
  const radius = 10 / view.scale;
  const hidden = hiddenInk();
  for (const p of points) {
    const hits = board.strokes.hit(p, radius).filter((id) => !hidden.has(id));
    if (hits.length === 0) continue;
    const op = board.removal(hits);
    board.apply(op);
    eraseOps.push(op);
  }
}

function insideSelection(p: { x: number; y: number }): boolean {
  const b = selectionBox();
  return b !== undefined && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
}

function kindFor(t: CanvasTool, first: { x: number; y: number }): LiveKind {
  switch (t) {
    case "pen":
    case "pencil":
      return "ink";
    case "eraser":
      return "erase";
    case "select":
      return insideSelection(first) ? "move" : "lasso";
    case "section":
      return "section";
    case "portal":
      return "portal";
  }
}

function onPen(events: readonly PenEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case "start": {
        hoverAt = null;
        const first = ev.stroke.samples[0] ?? { x: 0, y: 0 };
        const kind = kindFor(tool, first);
        live.set(ev.pointerId, { kind, stroke: ev.stroke, predicted: [], clean: null, ...(kind === "move" ? { from: { x: first.x, y: first.y } } : {}) });
        if (kind === "erase") {
          eraseOps = [];
          eraseAt(ev.stroke.samples);
        }
        break;
      }
      case "point": {
        const l = live.get(ev.pointerId);
        if (!l) break;
        l.predicted = ev.predicted;
        if (l.kind === "erase") eraseAt(ev.added);
        else if (l.kind === "move" && l.from) {
          const last = ev.added[ev.added.length - 1];
          if (last) dragOffset = { dx: last.x - l.from.x, dy: last.y - l.from.y };
        }
        break;
      }
      case "snap":
      case "adjust": {
        const l = live.get(ev.pointerId);
        if (l) l.clean = ev.stroke;
        if (ev.type === "snap") announce(snapWords(ev.shape.kind));
        break;
      }
      case "end": {
        const l = live.get(ev.pointerId);
        live.delete(ev.pointerId);
        if (l) finish(l, ev.stroke, ev.original);
        break;
      }
      case "cancel": {
        const l = live.get(ev.pointerId);
        live.delete(ev.pointerId);
        if (l?.kind === "erase" && eraseOps.length > 0) {
          // A cancelled eraser drag gives back what it took.
          board.apply({ kind: "batch", ops: [...eraseOps].reverse().map((op) => (op.kind === "remove" ? { kind: "add", strokes: op.strokes } : op)) });
          eraseOps = [];
        }
        if (l?.kind === "move") dragOffset = null;
        break;
      }
      case "hover":
        hoverAt = { x: ev.hover.x, y: ev.hover.y };
        break;
      case "hover-end":
        hoverAt = null;
        break;
    }
  }
  schedule();
  redraw();
}

function finish(l: Live, stroke: Stroke, original: Stroke | undefined): void {
  const pts = stroke.samples;
  switch (l.kind) {
    case "ink":
      if (pts.length > 0) commitInk(stroke, original);
      return;
    case "erase":
      if (eraseOps.length > 0) {
        board.record({ kind: "batch", ops: eraseOps });
        announce("Erased. Undo brings it back.");
      }
      eraseOps = [];
      return;
    case "lasso": {
      const box = strokesBox([stroke]);
      const near = box ? board.strokes.inRect({ minX: box.x - 20, minY: box.y - 20, maxX: box.x + box.w + 20, maxY: box.y + box.h + 20 }) : [];
      setSelection(lassoSelect({ strokes: near, path: pts, tapArea: 64 / (view.scale * view.scale), tapRadius: 12 / view.scale }));
      return;
    }
    case "move": {
      const off = dragOffset;
      dragOffset = null;
      if (off) moveSelection(off.dx, off.dy);
      return;
    }
    case "section": {
      const shape = sectionShape(pts, 12 / view.scale);
      if (!shape) {
        const first = pts[0];
        const hit = first ? [...regions.values()].find((r) => first.x >= r.rect.x && first.x <= r.rect.x + r.rect.w && first.y >= r.rect.y && first.y <= r.rect.y + r.rect.h) : undefined;
        if (hit) openRegionMenu(hit.id);
        return;
      }
      const box = shape.rect;
      const near = board.strokes.inRect({ minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h });
      void makeRegion(shape, strokesInShape(shape, near), true);
      return;
    }
    case "portal": {
      const first = pts[0];
      const box = strokesBox([stroke]);
      // A tap, not a drag: the pen stayed within a finger's width.
      if (first && box && Math.max(box.w, box.h) * view.scale < 16) void portalTap(first);
      return;
    }
  }
}

const core = createCaptureCore({
  style: () => canvasStyle(tool, view.scale, snapOn),
  seed: Math.floor(performance.timeOrigin + performance.now()) >>> 0,
  // Fingers reach the core only when this page routes them there: to draw on a device with no
  // pen, or to shape a snapped line while the Pencil holds it.
  palm: { touch: "draw", mouse: "draw" },
  snap: canvasSnap(() => view.scale),
  makeId: randomId,
});

let holdTimer: ReturnType<typeof setTimeout> | undefined;
/** A Pencil held perfectly still sends no events, so a timer wakes the hold check (event times share performance.now()'s origin). */
function schedule(): void {
  if (holdTimer !== undefined) clearTimeout(holdTimer);
  holdTimer = undefined;
  const at = core.nextDeadline();
  if (at === undefined) return;
  holdTimer = setTimeout(() => {
    holdTimer = undefined;
    onPen(core.tick(performance.now()));
  }, Math.max(0, at - performance.now()));
}

type SensorEvent = PointerEvent & { readonly altitudeAngle?: number; readonly azimuthAngle?: number; readonly getPredictedEvents?: () => PointerEvent[] };

function pointOf(e: SensorEvent, origin: DOMRect): PointerPoint {
  const pen = e.pointerType === "pen";
  return {
    x: e.clientX - origin.left,
    y: e.clientY - origin.top,
    timeStamp: e.timeStamp,
    pressure: e.pressure,
    ...(pen ? { tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist } : {}),
    ...(pen && typeof e.altitudeAngle === "number" ? { altitudeAngle: e.altitudeAngle } : {}),
    ...(pen && typeof e.azimuthAngle === "number" ? { azimuthAngle: e.azimuthAngle } : {}),
  };
}

/** The event as linje's record, in canvas units. getCoalescedEvents is missing over plain http; then the move's own reading serves. */
function recordOf(e: SensorEvent, kind: PointerRecord["kind"]): PointerRecord {
  const origin = canvasEl.getBoundingClientRect();
  const coalesced = kind === "move" && typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
  const predicted = kind === "move" && typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : [];
  return canvasRecord(view, {
    ...pointOf(e, origin),
    kind,
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    button: e.button,
    buttons: e.buttons,
    ...(coalesced.length > 0 ? { coalesced: coalesced.map((c) => pointOf(c, origin)) } : {}),
    ...(predicted.length > 0 ? { predicted: predicted.map((c) => pointOf(c, origin)) } : {}),
  });
}

// ---- pointers: route each one, then follow it --------------------------------------------------

let routes = new Map<number, PointerRoute>();
const fingers = new Map<number, Finger>();
let gesture = NO_GESTURE;
let panTrail: PanSample[] = [];
let mousePan: { x: number; y: number } | null = null;
let spaceHeld = false;
let lastPenAt = -Infinity;
const taps = createTapRecogniser();
/** The touches on the glass, and where each was last, so a finger stroke can turn into a pinch without a jump. */
const touchIds = new Set<number>();
const lastTouch = new Map<number, { x: number; y: number }>();

function local(e: PointerEvent): { x: number; y: number } {
  const r = canvasEl.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function markPen(): void {
  lastPenAt = performance.now();
  if (penSeen) return;
  penSeen = true;
  localSet(PEN_SEEN_KEY, "1");
}

function startFinger(id: number, at: { x: number; y: number }, time: number): void {
  routes.set(id, "finger");
  fingers.set(id, { id, ...at });
  gesture = fingerDown(gesture, view, { id, ...at });
  panTrail = [{ t: time, ...at }];
}

function touchTap(e: PointerEvent, kind: "down" | "move" | "up" | "cancel"): void {
  const result = taps.handle({ kind, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, time: e.timeStamp });
  if (result) (result.action === "undo" ? undo : redo)();
}

canvasEl.addEventListener("pointerdown", (e) => {
  if (chrome.open && chrome.mode === "zen") applyChrome({ type: "escape" });
  closeRegionMenu(false);
  stopMotion();
  if (e.pointerType === "pen") markPen();
  // The tap recogniser hears the Pencil too, so a palm near the writing never undoes.
  if (e.pointerType === "touch" || e.pointerType === "pen") touchTap(e, "down");
  if (e.pointerType === "touch") {
    // A palm landing just after the Pencil lifted is not a pan.
    if (penSeen && performance.now() - lastPenAt < 300 && core.activeCount === 0) return;
  }
  const at = local(e);
  const touches = [...routes.keys()].filter((id) => touchIds.has(id)).length;
  if (e.pointerType === "touch") {
    touchIds.add(e.pointerId);
    lastTouch.set(e.pointerId, at);
  }
  const route = routePointer({ pointerType: e.pointerType, penSeen, panKey: spaceHeld || e.button === 1, drawing: core.activeCount > 0, fingers: touches });
  if (route === "ignore") return;
  try {
    canvasEl.setPointerCapture(e.pointerId);
  } catch {
    // The pointer may be gone already; up or cancel still ends it.
  }
  if (route === "draw" || route === "constrain") {
    if (e.pointerType === "pen" && [...routes.values()].includes("finger")) {
      // The hand resting to write: its fingers stop panning, so the canvas holds still under the Pencil.
      routes = routesOnPenDown(routes);
      fingers.clear();
      gesture = NO_GESTURE;
      panTrail = [];
    }
    routes.set(e.pointerId, "core");
    onPen(core.handleAll(recordOf(e, "down")));
    e.preventDefault();
    return;
  }
  if (e.pointerType === "mouse") {
    routes.set(e.pointerId, "mouse-pan");
    mousePan = at;
    return;
  }
  // A second finger on a device with no pen: the finger stroke stops and both fingers pan and pinch.
  for (const [id, r] of [...routes]) {
    if (r !== "core" || !touchIds.has(id) || id === e.pointerId) continue;
    onPen(core.handleAll({ kind: "cancel", pointerId: id, pointerType: "touch", x: 0, y: 0, timeStamp: e.timeStamp, pressure: 0 }));
    routes.delete(id);
    const first = lastTouch.get(id);
    if (first) startFinger(id, first, e.timeStamp);
  }
  startFinger(e.pointerId, at, e.timeStamp);
});

canvasEl.addEventListener("pointermove", (e) => {
  const at = local(e);
  if (e.pointerType === "touch") {
    lastTouch.set(e.pointerId, at);
    touchTap(e, "move");
  }
  const route = routes.get(e.pointerId);
  if (route === "core" || (route === undefined && e.pointerType === "pen")) {
    if (e.pointerType === "pen") markPen();
    onPen(core.handleAll(recordOf(e, "move")));
    return;
  }
  if (route === "mouse-pan" && mousePan) {
    setView(panBy(view, at.x - mousePan.x, at.y - mousePan.y));
    mousePan = at;
    return;
  }
  if (route === "finger") {
    fingers.set(e.pointerId, { id: e.pointerId, ...at });
    const step = fingerMove(gesture, { id: e.pointerId, ...at });
    gesture = step.gesture;
    setView(step.view);
    panTrail.push({ t: e.timeStamp, ...at });
    if (panTrail.length > 12) panTrail.shift();
  }
});

function endPointer(e: PointerEvent, cancelled: boolean): void {
  if (e.pointerType === "touch") {
    lastTouch.delete(e.pointerId);
    touchIds.delete(e.pointerId);
    touchTap(e, cancelled ? "cancel" : "up");
  }
  const route = routes.get(e.pointerId);
  routes.delete(e.pointerId);
  if (route === "core") {
    onPen(core.handleAll(recordOf(e, cancelled ? "cancel" : "up")));
    return;
  }
  if (route === "mouse-pan") {
    mousePan = null;
    return;
  }
  if (route === "finger") {
    fingers.delete(e.pointerId);
    gesture = fingerUp(gesture, view, e.pointerId);
    if (fingers.size === 0 && !cancelled) {
      inertia = startInertia(panTrail, reducedMotion());
      if (inertia) motion = requestAnimationFrame(animate);
    }
  }
}

canvasEl.addEventListener("pointerup", (e) => endPointer(e, false));
canvasEl.addEventListener("pointercancel", (e) => endPointer(e, true));
canvasEl.addEventListener("pointerleave", (e) => {
  if (e.pointerType === "pen" && !routes.has(e.pointerId)) onPen(core.handleAll(recordOf(e, "leave")));
});
// iOS turns a long press into a callout, a text selection or a scroll, each of which cancels the
// pointer: the hold that makes a straight line would never finish. The canvas keeps every touch.
for (const type of ["touchstart", "touchmove"] as const) canvasEl.addEventListener(type, (e) => e.preventDefault(), { passive: false });
canvasEl.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("selectstart", (e) => {
  if (e.target === canvasEl || e.target === document.body) e.preventDefault();
});

canvasEl.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    stopMotion();
    const r = canvasEl.getBoundingClientRect();
    const at = { x: e.clientX - r.left, y: e.clientY - r.top };
    // A trackpad pinch arrives as a wheel with Control held.
    if (e.ctrlKey || e.metaKey) setView(zoomAbout(view, at, Math.exp(-e.deltaY * 0.01)));
    else setView(panBy(view, -e.deltaX, -e.deltaY));
  },
  { passive: false },
);

// ---- keys --------------------------------------------------------------------------------------------

function undo(): void {
  if (board.undo()) announce("Undone.");
}
function redo(): void {
  if (board.redo()) announce("Redone.");
}
undoButton.addEventListener("click", undo);
redoButton.addEventListener("click", redo);

const inField = (t: EventTarget | null): boolean => t instanceof HTMLElement && t.closest("input, textarea, select, [contenteditable]") !== null;
const onCanvas = (t: EventTarget | null): boolean => t === canvasEl || t === document.body || t === null;

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const t = e.target instanceof Node ? e.target : null;
    const target = escapeTarget({
      chromeOpen: chrome.open,
      focusInChrome: t !== null && (menuButton.contains(t) || panel.contains(t)),
      regionMenuOpen: menuFor !== null,
      keyRect: keyRect !== null,
      portalPending: pending !== null,
      selection: selected.size > 0,
    });
    if (target === "region-menu") return closeRegionMenu(true);
    if (target === "chrome") {
      applyChrome({ type: "escape" });
      menuButton.focus();
      return;
    }
    if (target === "key-rect") {
      keyRect = null;
      redraw();
      announce("Section cancelled.");
      return;
    }
    if (target === "portal") return must<HTMLButtonElement>("#portal-cancel").click();
    if (target === "selection") return setSelection([]);
    return;
  }
  if (inField(e.target)) return;
  if (e.key === " " && onCanvas(e.target)) {
    spaceHeld = true;
    e.preventDefault();
    return;
  }
  if (keyRect && onCanvas(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
    // Marking a section by keyboard: arrows size the box, Enter makes the section.
    if (e.key === "Enter") {
      e.preventDefault();
      const shape = keyRectShape(keyRect);
      keyRect = null;
      redraw();
      const box = shape.rect;
      const near = board.strokes.inRect({ minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h });
      void makeRegion(shape, strokesInShape(shape, near), true);
      return;
    }
    const next = keyRectStep(keyRect, e.key, e.shiftKey, view.scale);
    if (next) {
      e.preventDefault();
      keyRect = next;
      redraw();
      return;
    }
  }
  if (e.key === "Enter" && onCanvas(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey && (tool === "section" || tool === "portal")) {
    e.preventDefault();
    if (tool === "portal") return void portalTap(viewCentre(view, size()));
    if (support !== "canvas") return say("This server keeps strokes only, so sections wait for a newer server.");
    keyRect = keyRectStart(view, size());
    redraw();
    announce("Marking a section at the centre of the view. Arrow keys change its size, Enter makes it, Escape cancels.");
    return;
  }
  if (selected.size > 0 && onCanvas(e.target) && (e.key === "Delete" || e.key === "Backspace")) {
    e.preventDefault();
    return must<HTMLButtonElement>("#select-delete").click();
  }
  const action = keyAction(e);
  if (!action) return;
  if (action.kind === "undo" || action.kind === "redo") {
    e.preventDefault();
    return action.kind === "undo" ? undo() : redo();
  }
  if (!onCanvas(e.target)) return;
  e.preventDefault();
  if (action.kind === "pan" && selected.size > 0) {
    const n = (e.shiftKey ? 32 : 8) / view.scale;
    return moveSelection(-Math.sign(action.dx) * n, -Math.sign(action.dy) * n);
  }
  stopMotion();
  setView(viewAfterKey(view, action, size(), everything()));
  if (action.kind === "zoom") announce("Zoom " + Math.round(view.scale * 100) + " percent.");
  if (action.kind === "fit") announce("Everything in view.");
});
document.addEventListener("keyup", (e) => {
  if (e.key === " ") spaceHeld = false;
});
addEventListener("blur", () => (spaceHeld = false));

// ---- tools ---------------------------------------------------------------------------------------------

function setTool(next: CanvasTool, words = true): void {
  if (next !== tool) previousTool = tool;
  tool = next;
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
  if (tool !== "select") setSelection([]);
  if (tool !== "section" && keyRect) {
    keyRect = null;
    redraw();
  }
  if (words) announce(toolButtons.find((b) => b.dataset.tool === tool)?.textContent + ".");
}

for (const b of toolButtons) {
  b.addEventListener("click", () => {
    const t = b.dataset.tool;
    if (!isCanvasTool(t)) return;
    if (b.getAttribute("aria-disabled") === "true") return say("This server keeps strokes only, so sections and portals wait for a newer server.");
    setTool(t);
  });
}

globalThis.addEventListener(PENCIL_EVENT, (event) => {
  const detail = parsePencilDetail((event as CustomEvent<unknown>).detail);
  if (detail?.kind !== "tap") return;
  if (detail.preferred === "switch-eraser") setTool(tool === "eraser" ? previousTool : "eraser");
  else if (detail.preferred === "switch-previous") setTool(previousTool);
});

// ---- chrome: the menu button and the panel ---------------------------------------------------------

let chrome: ChromeState = { ...INITIAL_CHROME, mode: settings.chrome.mode, corner: ytaCorner(settings.chrome.corner) };

function insets(): Insets {
  const cs = getComputedStyle(document.documentElement);
  const n = (name: string): number => parseFloat(cs.getPropertyValue(name)) || 0;
  return { top: n("--sat"), right: n("--sar"), bottom: n("--sab"), left: n("--sal") };
}

function applyChrome(e: ChromeEvent | null): void {
  const before = chrome;
  if (e) chrome = chromeStep(chrome, e);
  // One open menu at a time: the panel opening closes a section's menu.
  if (!before.open && chrome.open) closeRegionMenu(false);
  if (before.mode !== chrome.mode || before.corner !== chrome.corner) void saveSettings({ chrome: { mode: chrome.mode, corner: cornerCode(chrome.corner) } });
  document.body.classList.toggle("standard", chrome.mode === "standard");
  document.body.classList.toggle("zen", chrome.mode === "zen");
  const vp = { width: innerWidth, height: innerHeight };
  const pos = buttonPosition(chrome, vp, insets());
  menuButton.style.left = pos.x + "px";
  menuButton.style.top = pos.y + "px";
  menuButton.classList.toggle("dragging", chrome.drag?.moved === true);
  menuButton.setAttribute("aria-expanded", String(chrome.open));
  panel.hidden = !(chrome.mode === "standard" || chrome.open);
  more.hidden = !chrome.open;
  if (chrome.mode === "zen" && chrome.open) {
    // The panel opens beside the button, toward the middle of the screen.
    const right = chrome.corner.endsWith("right");
    const bottom = chrome.corner.startsWith("bottom");
    panel.style.left = right ? "" : pos.x + "px";
    panel.style.right = right ? vp.width - pos.x - BUTTON_SIZE + "px" : "";
    panel.style.top = bottom ? "" : pos.y + BUTTON_SIZE + 8 + "px";
    panel.style.bottom = bottom ? vp.height - pos.y + 8 + "px" : "";
  } else {
    panel.style.left = panel.style.right = panel.style.top = panel.style.bottom = "";
  }
  must<HTMLButtonElement>("#mode").setAttribute("aria-checked", String(chrome.mode === "standard"));
  must<HTMLSelectElement>("#corner").value = cornerCode(chrome.corner);
}

/** When a pointer was last released on the menu button; its click is then already handled. */
let releasedAt = -Infinity;
menuButton.addEventListener("pointerdown", (e) => {
  try {
    menuButton.setPointerCapture(e.pointerId);
  } catch {
    // The pointer may be gone already; its release still ends the press.
  }
  applyChrome({ type: "press", x: e.clientX, y: e.clientY });
});
menuButton.addEventListener("pointermove", (e) => {
  if (chrome.drag) applyChrome({ type: "drag", x: e.clientX, y: e.clientY });
});
menuButton.addEventListener("pointerup", (e) => {
  if (!chrome.drag) return;
  releasedAt = performance.now();
  const moved = chrome.drag.moved;
  if (moved) {
    // The button glides the last bit into its corner; at any other time it is simply there.
    menuButton.classList.add("settling");
    setTimeout(() => menuButton.classList.remove("settling"), 300);
  }
  applyChrome({ type: "release", x: e.clientX, y: e.clientY, viewport: { width: innerWidth, height: innerHeight } });
  if (moved) announce("Menu button moved to the " + chrome.corner.replace("-", " ") + " corner.");
});
menuButton.addEventListener("pointercancel", () => applyChrome({ type: "cancel" }));
menuButton.addEventListener("click", (e) => {
  // A pointer tap was handled on release; Enter or Space (detail 0) always acts.
  if (!menuClickActivates(e.detail, performance.now() - releasedAt)) return;
  releasedAt = -Infinity;
  applyChrome({ type: "activate" });
});
must<HTMLButtonElement>("#mode").addEventListener("click", () => {
  applyChrome({ type: "mode", mode: chrome.mode === "zen" ? "standard" : "zen" });
  announce(chrome.mode === "zen" ? "Whole-screen canvas; the menu button opens the tools." : "Toolbar kept on screen.");
  menuButton.focus();
});
must<HTMLSelectElement>("#corner").addEventListener("change", (e) => {
  const v = (e.target as HTMLSelectElement).value;
  if (v !== "tl" && v !== "tr" && v !== "bl" && v !== "br") return;
  chrome = { ...chrome, corner: ytaCorner(v) };
  void saveSettings({ chrome: { mode: chrome.mode, corner: v } });
  applyChrome(null);
});
addEventListener("resize", () => {
  applyChrome(null);
  placeOverlay();
  redraw();
});

// ---- settings ----------------------------------------------------------------------------------------

const levelSelect = must<HTMLSelectElement>("#ink-level");
const keepSelect = must<HTMLSelectElement>("#ink-keep");
const snapButton = must<HTMLButtonElement>("#snap-shapes");

function paintSettings(): void {
  levelSelect.value = settings.ink.level;
  keepSelect.value = settings.ink.keep;
  snapButton.setAttribute("aria-checked", String(snapOn));
}

async function saveSettings(patch: SettingsPatch): Promise<void> {
  settings = { ink: { ...settings.ink, ...patch.ink }, chrome: { ...settings.chrome, ...patch.chrome } };
  localSet(SETTINGS_KEY, JSON.stringify(settings));
  if (!settingsOnServer) return;
  const answer = await sendJson("PUT", API_SETTINGS, settingsBody(patch));
  if (ok(answer)) settings = parseSettings(answer.body);
  else say("The setting holds on this device; the server did not keep it.");
}

levelSelect.addEventListener("change", () => {
  const v = levelSelect.value;
  if (v === "least" || v === "default" || v === "full") void saveSettings({ ink: { level: v } });
});
keepSelect.addEventListener("change", () => {
  const v = keepSelect.value;
  if (v === "keep" || v === "drop-after-convert" || v === "never-store") void saveSettings({ ink: { keep: v } });
  if (v === "never-store") announce("New ink stays on this screen only, until you leave the page.");
});
snapButton.addEventListener("click", () => {
  snapOn = !snapOn;
  localSet(SNAP_KEY, snapSettingText(snapOn));
  paintSettings();
});

// ---- pages and search ---------------------------------------------------------------------------------

let pages: PageInfo[] = [{ id: page, title: "", created: 0, updated: 0, strokes: 0 }];
const pageList = must<HTMLUListElement>("#page-list");
const current = (): PageInfo => pages.find((p) => p.id === page) ?? { id: page, title: "", created: 0, updated: 0, strokes: 0 };

function paintPages(): void {
  pageList.replaceChildren(
    ...pages.map((p) => {
      const a = el("a", { text: pageLabel(p), attrs: { href: "?page=" + encodeURIComponent(p.id) } });
      if (p.id === page) a.setAttribute("aria-current", "page");
      return el("li", {}, [a]);
    }),
  );
  document.title = "Lära: " + pageLabel(current());
}

async function loadPages(): Promise<void> {
  const answer = await getJson(API_PAGES);
  if (ok(answer)) {
    const got = parsePageList(answer.body);
    pages = got.some((p) => p.id === page) ? got : [current(), ...got];
  }
  paintPages();
}

const newPage = must<HTMLButtonElement>("#page-new");
newPage.addEventListener("click", async () => {
  newPage.disabled = true;
  const answer = await postJson(API_PAGES, "{}");
  const made = ok(answer) ? parsePageReply(answer.body) : undefined;
  newPage.disabled = false;
  if (made) return location.assign("?page=" + encodeURIComponent(made.id));
  say(answer.status === 404 ? "This server cannot make new pages yet." : "The new page was not made. Try again.");
});

const renameButton = must<HTMLButtonElement>("#page-rename");
const renameForm = must<HTMLFormElement>("#rename-form");
const renameInput = must<HTMLInputElement>("#rename-input");
renameButton.addEventListener("click", () => {
  renameForm.hidden = false;
  renameButton.hidden = true;
  renameInput.value = current().title;
  renameInput.focus();
  renameInput.select();
});
const endRename = (): void => {
  renameForm.hidden = true;
  renameButton.hidden = false;
  renameButton.focus();
};
must<HTMLButtonElement>("#rename-cancel").addEventListener("click", endRename);
renameForm.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    endRename();
  }
});
renameForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const answer = await postJson(renamePath(page), renameBody(renameInput.value));
  const renamed = ok(answer) ? parsePageReply(answer.body) : undefined;
  if (renamed) {
    pages = pages.map((p) => (p.id === renamed.id ? renamed : p));
    paintPages();
    announce("Renamed to " + pageLabel(renamed) + ".");
  } else say(answer.status === 404 ? "This server cannot rename pages yet." : "The page was not renamed. Try again.");
  endRename();
});

const searchInput = must<HTMLInputElement>("#search-input");
const searchMode = must<HTMLSelectElement>("#search-mode");
const searchNote = must<HTMLElement>("#search-note");
const searchHits = must<HTMLUListElement>("#search-hits");

must<HTMLFormElement>("#search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = searchInput.value.trim();
  if (q === "") return;
  const mode = searchMode.hidden ? "words" : searchMode.value === "meaning" || searchMode.value === "both" ? searchMode.value : "words";
  searchNote.textContent = "Searching…";
  const answer = await getJson(searchPath(q, mode));
  if (!ok(answer)) {
    searchNote.textContent = answer.status === 404 ? "This server cannot search yet." : "The search did not answer. Try again.";
    return;
  }
  const found = parseSearch(answer.body);
  // Meaning is offered only when the server has an embedder for it.
  searchMode.hidden = found.meaning !== "on";
  must<HTMLElement>("#search-mode-label").hidden = found.meaning !== "on";
  searchHits.replaceChildren(
    ...found.hits.map((h) => {
      const where = h.page === page ? (h.region && regions.get(h.region) ? nameOf(regions.get(h.region)!) : "This page") : "Page " + (pages.find((p) => p.id === h.page) ? pageLabel(pages.find((p) => p.id === h.page)!) : h.page);
      const b = el("button", { attrs: { type: "button" } }, [el("span", { text: where }), el("span", { class: "snippet", text: h.snippet })]);
      b.addEventListener("click", () => {
        const r = h.page === page && h.region ? regions.get(h.region) : undefined;
        if (r) {
          applyChrome({ type: "escape" });
          jumpTo(regionView(r), "Went to " + nameOf(r) + ".");
          handles.get(r.id)?.focus();
          return;
        }
        if (h.page !== page) {
          const c = toCanvas(view, { x: size().width / 2, y: size().height / 2 });
          sessionSet(BACK_KEY, JSON.stringify({ page, x: c.x, y: c.y, zoom: view.scale }));
        }
        location.assign("?page=" + encodeURIComponent(h.page) + (h.region ? "&region=" + encodeURIComponent(h.region) : "") + (h.page !== page ? "&back=" + encodeURIComponent(page) : ""));
      });
      return el("li", {}, [b]);
    }),
  );
  searchNote.textContent = found.hits.length === 0 ? "Nothing found." : found.hits.length + (found.hits.length === 1 ? " place found." : " places found.");
});

must<HTMLButtonElement>("#convert-view").addEventListener("click", () => void convertView());

// ---- the server: strokes through the outbox ------------------------------------------------------------

let outbox: OutboxState<WireOp> = emptyOutbox(parseSavedOutbox(localGet(queueKey)));
let serverDown = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

board.listen((op) => {
  redraw();
  updateLabel();
  if (loading) return;
  if (inkMemoryOnly || settings.ink.keep === "never-store") return;
  const w = wireOpsFor(op, known);
  known = w.known;
  if (w.ops.length === 0) return;
  outbox = enqueue(outbox, w.ops);
  saveQueue();
  void flush();
});

function saveQueue(): void {
  localSet(queueKey, outbox.pending.length === 0 && outbox.refused.length === 0 ? null : saveOutboxText(outbox));
}

function showStatus(): void {
  const text = inkMemoryOnly ? "Ink is not stored on this server; it stays on this screen until you leave." : syncStatus(outbox, serverDown);
  must<HTMLElement>("#sync-status").textContent = text;
}

const refusedBox = must<HTMLElement>("#refused");
const refusedText = must<HTMLElement>("#refused-text");
const refusedActions = must<HTMLElement>("#refused-actions");
const refusedData = must<HTMLTextAreaElement>("#refused-data");
const refusedDataLabel = must<HTMLElement>("#refused-data-label");
const refusedCopyStatus = must<HTMLElement>("#refused-copy-status");

/** The refused changes: a visible notice, read once, with a way to copy them out; it is never dropped unseen. */
function showRefused(): void {
  const text = refusedNotice(outbox.refused);
  const any = text !== "";
  refusedBox.classList.toggle("visually-hidden", !any);
  refusedActions.hidden = !any;
  if (refusedText.textContent !== text) refusedText.textContent = text;
  if (!any) {
    refusedData.hidden = true;
    refusedDataLabel.hidden = true;
    refusedData.value = "";
    refusedCopyStatus.textContent = "";
  }
}

must<HTMLButtonElement>("#refused-copy").addEventListener("click", () => {
  const data = refusedExport(outbox.refused);
  refusedData.value = data;
  const showBox = (): void => {
    refusedData.hidden = false;
    refusedDataLabel.hidden = false;
    refusedData.focus();
    refusedData.select();
    refusedCopyStatus.textContent = "The stroke data is selected in the box below. Copy it from there.";
  };
  // The clipboard needs a secure context, which plain http over Tailscale is not.
  const clip = globalThis.isSecureContext ? navigator.clipboard : undefined;
  if (clip === undefined) return showBox();
  clip.writeText(data).then(() => (refusedCopyStatus.textContent = "Copied the stroke data."), showBox);
});
must<HTMLButtonElement>("#refused-dismiss").addEventListener("click", () => {
  outbox = dismissRefused(outbox);
  saveQueue();
  showRefused();
  canvasEl.focus();
});

async function send(op: WireOp): Promise<SendResult> {
  const { path, body } = requestFor(op, page);
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    const text = res.ok ? "" : await res.text().catch(() => "");
    if (res.status === 409 && errorCode(safeJson(text)) === "ink-not-stored") {
      // The server keeps no ink: from now on it lives only on this screen. Said once.
      if (!inkMemoryOnly) announce("This server does not store ink. Your strokes stay on this screen until you leave the page.");
      inkMemoryOnly = true;
      return { outcome: "stored" };
    }
    return sendResultFor({ status: res.status, body: text });
  } catch {
    return { outcome: "unreachable" };
  }
}

async function flush(): Promise<void> {
  for (;;) {
    if (inkMemoryOnly) {
      outbox = { ...outbox, pending: [], inFlight: false };
      saveQueue();
      break;
    }
    const next = take(outbox, Date.now());
    if (!next) break;
    outbox = next.state;
    const result = await send(next.item);
    outbox = settle(outbox, result, Date.now());
    saveQueue();
    if (result.outcome === "refused") showRefused();
    if (result.outcome === "unreachable") break;
  }
  showStatus();
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  if (outbox.retryAt !== null && outbox.pending.length > 0) {
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, Math.max(0, outbox.retryAt - Date.now()));
  }
}

/** Puts strokes on the board without sending them back: they are the server's already, or queued. */
function quietly(run: () => void): void {
  loading = true;
  try {
    run();
  } finally {
    loading = false;
  }
}

async function loadStrokes(): Promise<void> {
  try {
    const res = await fetch(API_STROKES + "?page=" + encodeURIComponent(page), { cache: "no-store" });
    if (!res.ok) throw new Error("status " + res.status);
    const { strokes } = parseStrokeList(await res.json());
    quietly(() => board.apply({ kind: "add", strokes: strokes.filter((s) => !board.strokes.has(s.meta.id)).map((stroke) => ({ stroke })) }));
    for (const s of strokes) known.add(s.meta.id);
    // Hides still waiting in the queue apply over what the server sent.
    for (const op of outbox.pending) if (op.kind === "hide") quietly(() => board.apply(board.removal(op.ids)));
    serverDown = false;
  } catch {
    serverDown = true;
    setTimeout(() => void loadStrokes(), 5000);
  }
  redraw();
  await flush();
}

// ---- start ---------------------------------------------------------------------------------------------

function initialView(state: { view?: { x: number; y: number; zoom: number } } | undefined): void {
  const at = parseAt(params.get("at"));
  const regionId = params.get("region");
  const r = regionId ? regions.get(regionId) : undefined;
  if (r) setView(regionView(r));
  else if (at) setView(centreOn(at, at.zoom ?? 1, size()));
  else if (state?.view) setView({ x: state.view.x, y: state.view.y, scale: state.view.zoom });
  if (r) handles.get(r.id)?.focus();
}

async function start(): Promise<void> {
  // Unsent strokes from an earlier visit show at once; the server's strokes join them.
  quietly(() => {
    for (const op of outbox.pending) {
      if (op.kind !== "add") continue;
      try {
        const stroke = parseStrokeList({ strokes: [op.stroke] }).strokes[0];
        if (stroke && !board.strokes.has(stroke.meta.id)) board.apply({ kind: "add", strokes: [{ stroke }] });
        if (stroke) known.add(stroke.meta.id);
      } catch {
        // parseSavedOutbox moved anything unreadable to the refused list already.
      }
    }
  });
  showRefused();
  const [settingsAnswer, canvasAnswer] = await Promise.all([getJson(API_SETTINGS), getJson(canvasPath(page)), loadStrokes(), loadPages()]);
  if (ok(settingsAnswer)) {
    settingsOnServer = true;
    settings = parseSettings(settingsAnswer.body);
    localSet(SETTINGS_KEY, JSON.stringify(settings));
    chrome = { ...chrome, mode: settings.chrome.mode, corner: ytaCorner(settings.chrome.corner) };
    applyChrome(null);
  }
  paintSettings();
  support = supportFor(canvasAnswer.status);
  const state = support === "canvas" ? parseCanvas(canvasAnswer.body, page) : undefined;
  for (const r of state?.regions ?? []) regions.set(r.id, r);
  for (const p of state?.portals ?? []) portals.set(p.id, p);
  const note = must<HTMLElement>("#canvas-note");
  note.hidden = support === "canvas";
  note.textContent = support === "strokes-only" ? "This server keeps strokes only: sections, portals and converting wait for a newer server." : support === "unreachable" ? "Sections and portals cannot be reached right now." : "";
  for (const b of toolButtons) if (b.dataset.tool === "section" || b.dataset.tool === "portal") b.setAttribute("aria-disabled", String(support !== "canvas"));
  must<HTMLButtonElement>("#convert-view").setAttribute("aria-disabled", String(support !== "canvas"));
  renderOverlay();
  initialView(state);
  if ([...regions.values()].some((r) => r.state === "converting")) startPolling();
}

canvasEl.dataset.view = "0.00,0.00,1.0000";
applyHouse();
dark.addEventListener("change", applyHouse);
paintSettings();
applyChrome(null);
paintBack();
paintPortalBar();
updateLabel();
redraw();
void start();
