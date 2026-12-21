/**
 * Browser entry of the notebook: the endless canvas. A thin layer over tested parts: lara-yta's
 * view, Board (undo and redo), chrome, jumps and rasterise; linje's capture core (pressure, tilt,
 * hover, predicted tail, hold to straighten) and live outline; and this app's canvas modules (input
 * rules, palms, the layers, the device store, the outbox sender, the sections and portals). This
 * file wires pointer, key and server events to them and paints. Model output reaches the page
 * only through textContent or kvot.
 *
 * Writing is like paper: a pointer handler only does arithmetic and hands the work to the next
 * frame, which draws only the new piece of ink; a finished stroke is stamped once onto the
 * committed bitmap; the device keeps every stroke first and tells the server in the background.
 */
import { mountFingerSwitches } from "./finger-switches.ts";
import { pageWork } from "./busy.ts";
import { createLiveOutline, outlineCommands, polygonChange, type Sample, type Stroke, type StrokePath, strokePath } from "linje";
import { createCaptureCore, type PenEvent, type PointerPoint, type PointerRecord } from "linje/pen";
import {
  Board, centreOn, clampView, EMPTY_TRAIL, type Finger, fingerDown, fingerMove, fingerUp, fitRect, goBack, HOME, invert,
  type Inertia, type Jump, type Op, jumpAt, leave, type MakeSurface, NO_GESTURE, type PanSample, panBy, planJump, rasterise, type Rect, startInertia, stepInertia,
  strokeBox, toCanvas, toScreen, union, type View, visibleRect, zoomAbout,
} from "lara-yta";
import { API_CONFIG, API_PAGES, type PageInfo, parsePageReply, removePagePath, renameBody, renamePath } from "./api.ts";
import { isDark, PAPER_COLOURS, PAPER_NEW_KEY, paperBg, type PaperChoice, paperForNew, paperKey, paperOf, parsePaperChoice, parseRgb, ruleOn, shownInk } from "./paper.ts";
import { ruleColour } from "./paper-rule.ts";
import { eraseAt as eraseReading, sweep } from "./erase.ts";
import { besideSelection } from "./float-place.ts";
import { eraserPopBody, mountPop, penPopBody } from "./pill-pops.ts";
import { type EraserMode, eraserRadius, pxOfPt } from "./tool-sizes.ts";
import {
  API_CANVAS_PORTAL, API_CANVAS_REGION, API_SETTINGS, blobPath, type CanvasState, type CanvasSupport, canvasPath, convertBody, convertFailure, convertPath, errorCode,
  parseCanvas, parsePortalReply, parseRegionReply, parseSettings, type Portal, portalBody, portalDeletePath, type Region, regionBody, regionDeletePath, type RegionResult,
  resultPath, type ResultVersion, type Settings, settingsBody, type SettingsPatch, supportFor, type Want,
} from "./canvas-api.ts";
import { appletParts, syncRound, SYNC_FIRST_MS, type AppletStatus } from "./applet-boot.ts";
import { addLeanWaiting, convertOnDevice, LEAN_WAITING_KEY, readLeanWaiting } from "./device-convert.ts";
import { type DeviceHost, deviceModel, deviceState } from "./device-models.ts";
import { CHOOSE_CONNECTION_LINE, NO_CONNECTION_LINE } from "./device-settings.ts";
import { DeviceInk, syncMark, withRefused } from "./canvas-device.ts";
import { appletSyncWords, firstOpenWords, LogInk, type PageInk } from "./log-ink.ts";
import { inApplet, macReachable, mediaSrc, NEEDS_MAC, onMacChange, send, type SendInit } from "./transport.ts";
import { InkKeeper } from "./canvas-keeper.ts";
import { DirtyTiles } from "./canvas-tiles.ts";
import { openIdbStore } from "./canvas-idb.ts";
import {
  CANVAS_PALM, type CanvasTool, canvasRecord, canvasStyle, escapeTarget, isCanvasTool, keyAction, type KeyRect, keyRectShape, keyRectStart, keyRectStep, type PointerRoute, routePointer, routesOnPenDown,
  sectionShape, viewAfterKey, viewCentre,
} from "./canvas-input.ts";
import { layerTransform, transformCss, transformFarOff } from "./canvas-layers.ts";
import { type CanvasColours, canvasColours, foldOldWidth, INK_CHOICES, inkChoice, inkColour } from "./canvas-look.ts";
import { canvasIcon, type IconName } from "./canvas-icons.ts";
import { type Box, type CardAsk, cardWidth, DOT_IN, dotBox, fitScale, inPlaceScale, NARROW, NEAR_GAP, nearBox, overlaps, phoneCardSpot, placeCards, roomBelow, wideCardSpot } from "./card-layout.ts";
import { Measures } from "./canvas-measures.ts";
import { PalmGuard, palmSized, touchRole } from "./canvas-palm.ts";
import {
  bytesToBase64, canCheckLean, checkLeanFailure, checkLeanPath, CONVERT_CHOICES, defaultShow, doubtSegments, editableText, editResult, fixDoubt, goesLine, inkHidden, leanPieces, leanReason, leanTruthBy, leanWords, makePortal, portalWords as portalWordsFor, portalTip, parseAt, parsePendingPortal, parseShowModes,
  PENDING_PORTAL_KEY, type PendingPortal, placeQuery, pngFits, pollDelay, RASTER_TRIES, rasterScale, type ReaderSaid, regionName, regionStatus, resultPlace, afterDot, shownAs, dotOpens, outlineLook, sectionOf, SHOW_KEY, showChoices, type ShowMode,
  stateChanges, stateWords, stillConverting, strokesInShape, portalEndAt, CONFLICT_DOT_WORDS, CONFLICT_LINE, KEEP_THIS, versionName, versionText, shownWhy,
} from "./canvas-regions.ts";
import type { SenderClock, SenderEvents } from "./canvas-sender.ts";
import { type DeviceStore, MemoryDeviceStore } from "./canvas-store.ts";
import { moveOp, placedStrokes } from "./canvas-sync.ts";
import { freeFromGround, groundOf, inkKeptLine, inkRemovedLine, isEmptySection, movePlan, nearView, outlineStyle, type Rgb, sectionChrome, sectionsInLasso, selectionWords } from "./section-objects.ts";
import { type FetchLike, type HeldCount, httpTransport } from "./canvas-transport.ts";
import { type Asked, CanvasReads, HeldItems, waitingOf } from "./canvas-reads.ts";
import { createReads } from "./fresh-reads.ts";
import { type ReadCame, Rereads, Rest } from "./rereads.ts";
import { SettingsReads } from "./settings-reads.ts";
import { parseUnsent, SettingsSaves } from "./settings-saves.ts";
import { sizeWords } from "./storage-data.ts";
import { announce, el, getJson, must, ok, postJson, reducedMotion, sendJson } from "./dom.ts";
import { createTapRecogniser, type TapResult } from "./gestures.ts";
import { layoutMap } from "./graph-layout.ts";
import { lassoSelect, strokesBox } from "./lasso.ts";
import { type AgentPage, createAgentPage } from "./agent-page.ts";
import { type AgentMode, defaultAgentMode, modeSwitch } from "./agent-mode.ts";
import { pickAgentClient } from "./device-agent.ts";
import { inlineMathNodes, setInlineText, spokenTitle } from "./math-inline.ts";
import { mathSvg } from "./math-view.ts";
import type { Refused } from "./outbox.ts";
import { parsePencilDetail, pencilAction, PENCIL_EVENT } from "./pencil.ts";
import { refusedExport, refusedNotice } from "./refused.ts";
import { canvasSnap, parseSnapSetting, SNAP_KEY, snapSettingText, snapWords } from "./snap-policy.ts";
import { asksWhy, type CorrectionReason, correctionBody } from "./canvas-correct.ts";
import { handBox, reasonAsk, stepsList, textBlockContent } from "./canvas-extra-views.ts";
import { parseOpenness, readerName } from "./settings-data.ts";
import { CORNER_KEY, mountShell } from "./shell.ts";
import { createNoteTutor } from "./note-tutor.ts";
import { createNoteProject } from "./note-project.ts";
import { deviceKeep } from "./device-keep.ts";
import { installFingerHint } from "./finger-hint.ts";
import { FINGER_HINT_KEY, fingerStyle, FRAME_BAND_PX, insideAny, isPhoneSized, type KeepOutRect, nearOutline, touchEnvOf } from "./touch-rules.ts";
import { watchHostOverlays } from "./host-overlays.ts";
import { boxAround, duplicateMove } from "./duplicate-place.ts";
import { readByWords } from "./read-by.ts";
import { hintMayShow, pillSide, saidAlready, toastSpot } from "./overlay-rules.ts";
import { routeApart } from "./route-words.ts";
import { routeDetails } from "./route-view.ts";
import { noteExplainers, pageNote, sectionNote } from "./note-ask.ts";
import { micIcon, mountSpeechButton, type SpeechButton } from "./speech-button.ts";
import { EXPLAINERS_PAGE, explainersCount, keptHash, makeHref } from "./explainer-data.ts";
import { lostHereWords, notedSections, sectionsKey, unsentKey, WAITING_KEY } from "./purged-notes.ts";
import { purgedNotes, thisDevice } from "./purged-notes-here.ts";
import { AS_READ_KEY, DEFAULT_HAND_CHOICE, forgetAsRead, HAND_CHOICE_KEY, parseAsRead, parseHandChoices, rememberAsRead } from "./canvas-hand.ts";
import {
  clearQuestion, FINGER_KEY, fingerDraws, INK_KEY, ONE_FINGER_PAN_KEY, PAPER_KEY, paperMarks, paperStep, parseFinger, parseOneFingerPan, parsePaper, parsePenInUse, PEN_IN_USE_KEY, MEASURES_KEY, SETTINGS_KEY, touchPenSeen, WIDTH_KEY,
} from "./canvas-prefs.ts";
import { canCheckSteps, type CanvasSteps, canvasStepsFailure, checkStepsBody, checkStepsPath, keptSteps, readCheckReply, stepsSummary } from "./canvas-steps.ts";
import { backToInk, replaceOp, smoothed } from "./canvas-stroke-tools.ts";
import { isTextBlock, textBlockRect, textBlockResult, toggleHighlight } from "./canvas-text.ts";
import { stepsAnnouncement } from "./steps-check.ts";
import { myHand } from "./stored-hand.ts";
import { isPageId, parseSavedOutbox, parseStrokeList, saveOutboxText } from "./wire.ts";
// The pen as training writes it, the turnable page and temporary guides (one block, for the merge).
import { createRecentStrokes } from "linje/pen";
import { createPenFeel, keptSample, type PenFeel, penStyle } from "./pen-feel.ts";
import { browserLocal, createWritingStore, type Writing, type WritingSaid } from "./writing-settings.ts";
import { mountSheet } from "./notebook-sheet.ts";
import { azimuthOnSheet, pinchStep, type Pinch, type Sheet, settleAngle, sheetToStage, startPinch, tiltOnSheet, turnKey, viewKeeping } from "./notebook-turn.ts";
import { angleWords } from "./surface-rotate.ts";
import { mountPen } from "./hand-try-view.ts";
import { mountGuides } from "./guides-view.ts";
import { foldCapsFromInk } from "./hand-caps.ts";
import { writingOffer } from "./writing-offer.ts";
import { penWords, TIP_WORDS } from "./pen-profile.ts";
// Converting in two taps, the tool after Select, the price before converting, the pill's Text (one block, for the merge).
import { convertPrimary, sheetLines, toolAfterAction, typeSpot, type PerRead } from "./convert-direct.ts";
import { tipIcon } from "./tip-icons.ts";
import { modelWords } from "lara-delat";
import { corners as guideCorners, moveRigid, partOf, type Rigid, startingPitch } from "./notebook-guides.ts";
// Deleting pages safely: Recently deleted, Erased ink, the deleted page's banner (one block, for the merge).
import { LAST_PAGE_KEY, nextPageAfterDelete, parsePagesAnswer, restorePagePath } from "./page-safety.ts";
import { libraryHref, newNoteTitle, noteName } from "./library-data.ts";
/** A page's name as the Library says it: its title, or "Untitled" (never "Page" and its id). One name per thing. */
const pageLabel = (p: Pick<PageInfo, "title">): string => noteName(p.title);
import { mountPageSafety } from "./page-safety-view.ts";
// The Library's preview of this page (thumbs-page.ts; one block, for the merge).
import { type ThumbSnapshot, thumbnails } from "./thumbs-page.ts";
import { pictureBlobs, SETTLE_MS as EDITS_SETTLE_MS } from "./library-thumbs.ts";

const params = new URLSearchParams(location.search);
// The page the link names (open-page.ts opens the notebook only for one). A link naming none, or no page, is the
// Library's: Lära's home, with Continue on the page last opened. Nothing here runs on for it.
const asked = params.get("page");
if (asked === null || !isPageId(asked)) {
  location.replace(libraryHref());
  await new Promise<never>(() => undefined);
}
const page: string = asked!;
/** This page is being deleted from here: nothing more is drawn for its preview (the server refuses one for a deleted page). */
let deletedHere = false;
/** This page was deleted for good on the Mac: an answer from before that shows nothing of it and leaves nothing of it here. */
let purgedForGood = false;
/** This device in words: "this iPad". */
const deviceWord = thisDevice();
/** Where an older version of this page kept unsent changes; read once, then moved to the device store. */
const queueKey = unsentKey(page);
const PEN_SEEN_KEY = "lara-pen-seen";
const BACK_KEY = "lara-portal-back";

/**
 * The app shell (shell.ts): the one floating ≡ button with its sync dot, and the one panel it
 * opens. Mounted first, so its Escape is handled before the canvas's own keys.
 */
seedCorner();
const shell = mountShell({ place: "notebook", canvas: true, onHit: (hit) => goToHit(hit) });

/**
 * A search hit pressed in the panel: a section on this page is glided to, leaving Back; another
 * page opens with Back to here. Anything else opens as the link says.
 */
function goToHit(hit: { readonly page: string; readonly region?: string }): boolean {
  if (hit.page === page) {
    const r = hit.region ? regions.get(hit.region) : undefined;
    if (!r) return false;
    jumpTo(regionView(r), "Went to " + nameOf(r) + ". Back returns.");
    handles.get(r.id)?.focus({ preventScroll: true });
    return true;
  }
  if (!isPageId(hit.page)) return false;
  const c = toCanvas(view, { x: size().width / 2, y: size().height / 2 });
  sessionSet(BACK_KEY, JSON.stringify({ page, x: c.x, y: c.y, zoom: view.scale }));
  location.assign("?page=" + encodeURIComponent(hit.page) + (hit.region ? "&region=" + encodeURIComponent(hit.region) : "") + "&back=" + encodeURIComponent(page));
  return true;
}

/** A device that has not placed the button yet starts with the corner the server kept, from the last settings seen here. */
function seedCorner(): void {
  if (localGet(CORNER_KEY) !== null) return;
  const corner = parseSettings(safeJson(localGet(SETTINGS_KEY))).chrome.corner;
  const side = corner === "tl" ? "top-left" : corner === "bl" ? "bottom-left" : corner === "br" ? "bottom-right" : null;
  if (side !== null) localSet(CORNER_KEY, side);
}
const menuButton = shell.button;

/** The notebook's agent: the tutor in a side sheet at this page or one of its sections, opened on request (note-tutor.ts). */
const noteTutor = createNoteTutor(must<HTMLElement>("#app"));
/** The explainers kept, as their graph (GET /api/explainers/graph), so a section's card can count the ones made from it. */
let explainerGraph: unknown = null;

// One "Agent" in the menu: Do is the page agent's sheet, Explain the tutor's; a quiet switch at the top of each moves between them.
const tutorMode = modeSwitch("tutor-mode", (m) => showAgent(m, true));
const agentMode = modeSwitch("agent-mode", (m) => showAgent(m, true));
noteTutor.element.querySelector(".nt-head")?.after(tutorMode.element);

/** Shows the agent in one mode, in the one side sheet's place; from the switch, the focus stays on the switch. */
function showAgent(mode: AgentMode, fromSwitch: boolean): void {
  tutorMode.set(mode);
  agentMode.set(mode);
  if (mode === "do") {
    noteTutor.close();
    agentUi?.open(menuButton);
    if (fromSwitch) agentMode.focus();
    return;
  }
  agentUi?.close();
  openNoteTutor(null);
  if (fromSwitch) tutorMode.focus();
}

/** Opens the tutor at this page (null) or at one section, sending only its converted text. */
function openNoteTutor(sectionId: string | null): void {
  tutorMode.set("explain");
  // A talk about this page is in its project: a quiet tag beside the place chip.
  noteTutor.element.querySelector(".nt-head .proj-tag")?.remove();
  const projectTagNode = noteProject.pageTag();
  if (projectTagNode !== null) noteTutor.element.querySelector(".nt-head .nt-place")?.after(projectTagNode);
  const r = sectionId === null ? undefined : regions.get(sectionId);
  const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : menuButton;
  if (r === undefined) return noteTutor.open({ page, read: pageNote([...regions.values()]) }, sectionId === null ? menuButton : opener);
  // The sheet now holds the work: the card closes, and closing the sheet goes back to the section's dot.
  closeCard(false);
  const read = sectionNote(r);
  // Not converted yet: the sheet says so calmly, and its one action opens this section's convert sheet.
  const convert = read.kind === "unconverted" && r.strokeIds.length > 0 && support === "canvas" ? () => openRegionMenu(r.id) : undefined;
  noteTutor.open({ page, section: r.id, read, ...(convert !== undefined ? { convert } : {}) }, handles.get(r.id) ?? opener);
}

async function loadExplainerGraph(): Promise<void> {
  const res = await getJson("/api/explainers/graph");
  if (res.status !== 200) return;
  explainerGraph = res.body;
  renderOverlay();
}

/** The input surface: it takes every pointer and key and names the canvas; the layers below it are drawn. */
const canvasEl = must<HTMLCanvasElement>("#ink");
const overlay = must<HTMLElement>("#overlay");
/** The tool buttons and the undo and redo buttons, in the panel and in the tool pill; filled when the chrome is built. */
let toolButtons: HTMLButtonElement[] = [];
const undoButtons: HTMLButtonElement[] = [];
const redoButtons: HTMLButtonElement[] = [];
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
  // Already on the screen in an open sheet or card: said to a screen reader only, never a second time in a toast.
  if (saidAlready(text, shownTexts())) return announce(text);
  if (messageTimer !== null) clearTimeout(messageTimer);
  message.hidden = false;
  message.textContent = "";
  requestAnimationFrame(() => {
    message.textContent = text;
    placeToast();
  });
  messageTimer = setTimeout(() => {
    message.hidden = true;
    messageTimer = null;
  }, 6000);
}

/** The words an open sheet, card, status line or note shows now: a toast does not say them again (overlay-rules.ts). */
function shownTexts(): string[] {
  const open = document.querySelectorAll<HTMLElement>("#overlay > .region-sheet, #overlay-top > .region-sheet, #overlay > .canvas-card:not([hidden]):not(.result-plate), #overlay > .region-status, #applet-note:not([hidden])");
  return [...open].map((e) => e.textContent ?? "");
}

/** What a toast must not cover: an open sheet, the open card, the ≡ panel, a bar or the tools, as they are on the screen. */
function toastObstacles(): Box[] {
  const out: Box[] = [];
  const a = document.getElementById("app")?.getBoundingClientRect() ?? { left: 0, top: 0 };
  for (const e of document.querySelectorAll<HTMLElement>("#overlay > .region-sheet, #overlay-top > .region-sheet, #overlay > .canvas-card:not([hidden]):not(.result-plate), #shell-menu, .menu-btn, #select-bar, #portal-bar, #toolpill, #applet-note, .note-tutor, .tool-pop, #finger-hint")) {
    if (e.hidden || e.closest("[hidden]") !== null) continue;
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ x: r.left - a.left, y: r.top - a.top, w: r.width, h: r.height });
  }
  return out;
}

/** The toast placed where nothing open covers it, or is covered by it (overlay-rules.ts toastSpot). */
function placeToast(): void {
  if (message.hidden) return;
  for (const k of ["left", "top", "bottom", "transform", "maxWidth"] as const) message.style[k] = "";
  const app = document.getElementById("app");
  if (!app) return;
  const obstacles = toastObstacles();
  if (obstacles.length === 0) return;
  const spot = toastSpot({ w: app.clientWidth, h: app.clientHeight }, { w: message.offsetWidth, h: message.offsetHeight }, obstacles);
  Object.assign(message.style, { left: spot.x + "px", top: spot.y + "px", bottom: "auto", transform: "none", maxWidth: spot.maxW + "px" });
}

/**
 * The input surface's place and size, read only when the window resizes or scrolls, never in a
 * pointer handler: a layout read there would stall the frame the pen is waiting for.
 */
let origin = { left: 0, top: 0 };
let canvasSize = { width: innerWidth, height: innerHeight };
function measureCanvas(): void {
  // The stage (#main) is measured; the sheet on it is the stage upright, or the square over its diagonal turned.
  sheet.measure();
  const o = sheet.origin();
  origin = { left: o.x, top: o.y };
  const s = sheet.sheet();
  canvasSize = { width: s.width, height: s.height };
  sizeDirty = true;
  requestFrame();
}

function size(): { width: number; height: number } {
  return canvasSize;
}

// ---- the colours: lara.css's tokens, read, never written -----------------------------------------

let colours: CanvasColours = canvasColours(() => "");
/** Reads the stylesheet's colours again; called at start and when light or dark changes. */
function readColours(): void {
  const cs = getComputedStyle(document.documentElement);
  const read = canvasColours((t) => cs.getPropertyValue(t));
  // The paper's colour: the page's own, or the app's paper (--paper, else --bg) when it follows light and dark.
  paperShown = paperBg(paperChoice.colour) ?? (cs.getPropertyValue("--paper").trim() || cs.getPropertyValue("--bg").trim() || "#ffffff");
  colours = paperBg(paperChoice.colour) === null ? read : { ...read, rule: ruleOn(paperShown, read.rule) };
  ruling = ruleColour(paperShown);
  inkShown.clear();
  // A kept picture is shown in the paper's colours: its result is drawn again on a new paper.
  if (regions.size > 0) renderOverlay();
  else redraw();
}

/** The colour shown on this paper: the stored colour, mapped for contrast on a paper it does not stand out on (paper.ts, shownInk). */
let paperShown = "#ffffff";
/** The paper's lines, grid or dots: one solid, calm colour for this paper (paper-rule.ts). */
let ruling = ruleColour(paperShown);
const inkShown = new Map<string, string>();
function shown(stroke: string): string {
  let c = inkShown.get(stroke);
  if (c === undefined) inkShown.set(stroke, (c = shownInk(inkColour(stroke, colours), paperShown)));
  return c;
}

// ---- state ------------------------------------------------------------------------------------

/** Set once the pill and the finger hint are made (further down): what runs before then leaves them alone. */
let pillReady = false;
let hintReady = false;
/** Whether a hand of the person's own is stored, once known: "In my hand" is offered only then. */
let handStored: boolean | null = null;

const board = new Board({ historyLimit: 200 });
/** The agent on the page (agent-page.ts): made once the page's parts are; its neat drawings stand in for the ink they cover. */
let agentUi: AgentPage | null = null;
let view: View = HOME;
let tool: CanvasTool = "pen";
let previousTool: CanvasTool = "eraser";
/** The tool in hand before Select: an action taken in Select (Convert, Type here, Guides, Delete, Duplicate) goes back to it. */
let beforeSelect: CanvasTool = "pen";
/** Select picked again while in hand: it stays until another tool is picked (shown as a lock on the Select button). */
let selectStay = false;
/** The box of the last ink written here, in page units: the pill's Text opens its box under it. */
let lastInk: { x: number; y: number; w: number; h: number } | null = null;
let settings: Settings = parseSettings(safeJson(localGet(SETTINGS_KEY)));
/** The settings with this page's changes over an answer that may not have them yet; `settings` is what it says now. */
const settingsReads = new SettingsReads(settings);
function takeSettings(): void {
  settings = settingsReads.now;
  localSet(SETTINGS_KEY, JSON.stringify(settings));
}
/** Where this device keeps the changes of the settings the Mac has not been reached for, a list of patches. */
const SETTINGS_UNSENT_KEY = "lara.settings.unsent";
/** Every change of the settings goes to the Mac through here, one at a time; one made with no answer from it yet waits (settings-saves.ts). */
const settingsSaves = new SettingsSaves(
  {
    reads: settingsReads,
    async put(patch) {
      const answer = await sendJson("PUT", API_SETTINGS, settingsBody(patch));
      settingsAway = answer.status === null;
      return answer;
    },
    changed: takeSettings,
    keep: (unsent) => localSet(SETTINGS_UNSENT_KEY, unsent.length > 0 ? JSON.stringify(unsent) : null),
    notKept: () => say("The setting holds on this device; your Mac did not keep it."),
  },
  parseUnsent(localGet(SETTINGS_UNSENT_KEY)),
);
let settingsAsked = false;
/** The last ask got no answer: the next sign of the Mac asks again. */
let settingsAway = false;
/** Asks the Mac for the settings until it has answered once; the changes that waited for it go then. Whether it answered now. */
async function askSettings(): Promise<boolean> {
  if (settingsSaves.reached || settingsAsked) return false;
  settingsAsked = true;
  const asked = settingsReads.ask();
  const answer = await getJson(API_SETTINGS);
  settingsAsked = false;
  settingsAway = answer.status === null;
  if (!ok(answer)) return false;
  settingsSaves.took(asked, parseSettings(answer.body));
  return true;
}
let support: CanvasSupport = "unreachable";
/** Requests about a section that go past the outbox (convert, the checks), by section, while they are out. */
const asking = new Map<string, number>();
/** Each read of the canvas judged against what was changed here since it was asked for (canvas-reads.ts). */
const canvasReads = new CanvasReads(() => [...(device?.canvasWaiting() ?? []), ...[...unsaved, ...asking.keys()].map((id) => ({ id, gone: false }))]);
const regions = new HeldItems<Region>(canvasReads);
const portals = new HeldItems<Portal>(canvasReads);
/** Marks a section as asked about until the request ends, so a canvas read meanwhile leaves it as the page shows it. */
async function askingAbout<T>(id: string, request: () => Promise<T>): Promise<T> {
  asking.set(id, (asking.get(id) ?? 0) + 1);
  try {
    return await request();
  } finally {
    const left = asking.get(id)! - 1;
    if (left > 0) asking.set(id, left);
    else asking.delete(id);
  }
}
/** Regions whose first write has not been answered. */
const unsaved = new Set<string>();
let showModes: Record<string, ShowMode> = parseShowModes(localGet(SHOW_KEY));
let penSeen = deviceKeep.get(PEN_SEEN_KEY) === "1";
let snapOn = parseSnapSetting(localGet(SNAP_KEY));
let selected: ReadonlySet<string> = new Set();
/** Sections the lasso took whole, with their result and their hidden ink: one object each (section-objects.ts). */
let selSections: ReadonlySet<string> = new Set();
/** The section picked by a tap, the Select tool or the keyboard: its frame and its one handle show (agent-page.ts picks). */
let chosenSection: string | null = null;
let trail = EMPTY_TRAIL;
let pending: PendingPortal | null = parsePendingPortal(sessionGet(PENDING_PORTAL_KEY));
/** The rarer choices, kept on this device: the paper, whether a finger draws, each text's hand sliders and first reading. */
/** This page's paper (paper.ts): its colour and ruling, kept per page on this device, with a choice for new pages. */
// New pages: this device's own choice ("Only on this device"), else the one synced for every device (settings' paper).
// This device's own choice is kept by deviceKeep: localStorage in a browser, the host's kv inside ro (read at the start).
const forNewPaper = (): PaperChoice | null => paperForNew(parsePaperChoice(deviceKeep.get(PAPER_NEW_KEY)), settings.paper);
let paperChoice: PaperChoice = paperOf(parsePaperChoice(localGet(paperKey(page))), forNewPaper(), parsePaper(localGet(PAPER_KEY)));
let paperKind = paperChoice.style;
let fingerSetting = parseFinger(deviceKeep.get(FINGER_KEY));
/** A phone-sized touch screen: the finger hint's words speak of fingers there (touch-rules.ts). */
const onPhone = isPhoneSized(touchEnvOf(globalThis));
/** Whether one finger moves the page while the pen is in use; off unless chosen. */
let oneFingerPans = parseOneFingerPan(localGet(ONE_FINGER_PAN_KEY));
/** Seconds the pen counts as in use after it was last seen. */
let penInUseS = parsePenInUse(localGet(PEN_IN_USE_KEY));
let handChoices = parseHandChoices(localGet(HAND_CHOICE_KEY));
/** The ink colour picked in the Pen panel, kept on this device. The pen's width is its profile's alone (training's too). */
let inkPick = inkChoice(localGet(INK_KEY));
/** The reader as the server described it (GET /api/config), for the line under the convert button. */
let reader: ReaderSaid = null;
/** The reader's model by name and what one read costs, for the convert sheet's price line before converting. */
let readerPrice: { readonly model: string; readonly perRead: PerRead } | null = null;
let asRead = parseAsRead(localGet(AS_READ_KEY));
/** Checks of steps that came back this session, for a region whose kept pairs have not come round yet. */
const checkedSteps = new Map<string, { readonly latex: string; readonly steps: CanvasSteps }>();
const checking = new Set<string>();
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
const showOf = (r: Region): ShowMode => shownAs(r, showModes[r.id]);
const rectOfRegion = (r: { readonly rect: Region["rect"] }): Rect => ({ minX: r.rect.x, minY: r.rect.y, maxX: r.rect.x + r.rect.w, maxY: r.rect.y + r.rect.h });

/** What of a section shows now: at rest a converted one is only its content (section-objects.ts). */
const chromeOf = (r: Region): ReturnType<typeof sectionChrome> =>
  sectionChrome(r, { marking: tool === "section", chosen: r.id === chosenSection, open: r.id === cardFor || r.id === menuFor, hot: r.id === dotHot });

// ---- only the ink that shows is loaded (one block, for the merge) ------------------------------------

/** Ids of strokes a converted section keeps out of sight on this page: not loaded with the page, never on the board. */
function sectionHeld(): Set<string> {
  const out = new Set<string>();
  // A section kept as a picture is drawn from its own ink: that ink is loaded, though the paper does not draw it.
  for (const r of regions.values()) if (inkHidden(r, showOf(r)) && r.result?.kind !== "image") for (const id of r.strokeIds) out.add(id);
  return out;
}
/** Sections whose ink was asked for, by the ids then missing: asked once until those change. */
const inkAsked = new Map<string, string>();
/** Set once the page's first pull is in: before it, a section's ink may still be on its way with the page's load. */
let inkPulled = false;
/** The page's ink (the device's, or the host's log inside ro), once opened: where a section's ink is fetched from. */
let inkSource: PageInk | null = null;
/** The ink left out of the page's last load, counted per section (for the measures). */
let heldCounts: readonly HeldCount[] = [];
/**
 * Only what shows is in the page: ink a converted section now keeps out of sight leaves the board quietly (it stays on
 * the device and on the Mac), and a section shown with its ink again ("Show my ink", or a choice from another device)
 * has its ink fetched then. Cheap: one look at each section's stroke ids.
 */
function settleHeld(): void {
  const held = sectionHeld();
  const gone: string[] = [];
  for (const id of held) if (board.strokes.has(id)) gone.push(id);
  if (gone.length > 0) {
    if (gone.some((id) => selected.has(id))) selected = new Set([...selected].filter((id) => !held.has(id)));
    quietly(() => board.apply(board.removal(gone)));
  }
  const d = inkSource;
  if (!inkPulled || d === null) return;
  for (const r of regions.values()) {
    if (r.state === "ink" || r.inkRemoved !== undefined || (inkHidden(r, showOf(r)) && r.result?.kind !== "image")) continue;
    const missing = r.strokeIds.filter((id) => !board.strokes.has(id));
    const key = missing.join(",");
    if (missing.length === 0 || inkAsked.get(r.id) === key) continue;
    inkAsked.set(r.id, key);
    void d.sectionInk(r.id, missing).then((strokes) => {
      // Still shown when the ink comes: it goes on the paper.
      const now = regions.get(r.id);
      if (now === undefined || sectionHeld().has(now.strokeIds[0] ?? "")) return;
      addQuietly(strokes);
    });
  }
}

/** The ink left out of the page's load, in words: "1,800 strokes in 300 sections, 6.1 MB". */
function heldWords(): string {
  const counts = heldCounts.length > 0 ? heldCounts : inkSource instanceof LogInk ? inkSource.held : [];
  if (counts.length === 0) return "none";
  const n = counts.reduce((a, c) => a + c.count, 0);
  const bytes = counts.reduce((a, c) => a + c.bytes, 0);
  return n.toLocaleString("en-US") + (n === 1 ? " stroke" : " strokes") + " in " + counts.length + (counts.length === 1 ? " section, " : " sections, ") + sizeWords(bytes);
}

/** A section's ink, for a picture of it (converting again): what the board holds, and the rest fetched, not put on the board. */
async function inkOfSection(r: Region): Promise<Stroke[]> {
  const out: Stroke[] = [];
  const missing: string[] = [];
  for (const id of r.strokeIds) {
    const s = board.strokes.get(id);
    if (s !== undefined) out.push(s);
    else missing.push(id);
  }
  if (missing.length === 0 || inkSource === null) return out;
  return [...out, ...(await inkSource.sectionInk(r.id, missing).catch(() => []))];
}

/** Ids of strokes whose region shows its result in their place. */
function hiddenInk(): Set<string> {
  const out = new Set<string>();
  for (const r of regions.values()) if (inkHidden(r, showOf(r))) for (const id of r.strokeIds) out.add(id);
  for (const id of agentUi?.covered() ?? []) out.add(id);
  return out;
}

// ---- painting: three layers --------------------------------------------------------------------
//
// The paper holds the committed ink as one bitmap, drawn at one view, never redrawn while the pen
// writes: a finished stroke is stamped on it once. The live layer above it takes only the new
// piece of each stroke in progress; the marks layer, cleared each frame, holds the predicted tail,
// the hold ring and the marks of the tools. Pan and zoom move the paper by a CSS transform at once,
// and it is drawn sharp again from the tile index when the hand rests.

const paper = must<HTMLCanvasElement>("#ink-paper");
const liveEl = must<HTMLCanvasElement>("#ink-live");
const marksEl = must<HTMLCanvasElement>("#ink-marks");
const paperCtx = paper.getContext("2d")!;
// The live layer may be drawn out of step with the page's other paint (desynchronized), where the browser can: less wait from pen to ink.
const liveCtx = (liveEl.getContext("2d", { desynchronized: true }) as CanvasRenderingContext2D | null) ?? liveEl.getContext("2d")!;
const marksCtx = marksEl.getContext("2d")!;

// The page can be turned to suit the hand (notebook-sheet.ts): the canvases and the overlay ride on one sheet.
const sheet = mountSheet({ main: must<HTMLElement>("#main"), page, get: localGet, set: localSet, changed: (before, after, at) => sheetChanged(before, after, at), say: announce }, [paper, liveEl, marksEl, canvasEl, overlay]);
/** The canvas's backing store: the screen's pixel ratio, at most 3 (a larger one costs memory and time for nothing seen). */
const pixelRatio = (): number => Math.min(3, devicePixelRatio || 1);

/** Each stroke's outline, made once: from the live outline at the lift, or from strokePath when first painted. */
const paths = new WeakMap<Stroke, { d: string; opacity: number; path?: Path2D }>();

function pathOf(s: Stroke): { path: Path2D; opacity: number } {
  let p = paths.get(s);
  if (!p) {
    const sp = strokePath(s);
    p = { d: sp.d, opacity: sp.opacity };
    paths.set(s, p);
  }
  p.path ??= new Path2D(p.d);
  return { path: p.path, opacity: p.opacity };
}

type LiveKind = "ink" | "erase" | "lasso" | "move" | "section" | "portal" | "text";
interface Live {
  readonly kind: LiveKind;
  readonly stroke: Stroke;
  predicted: readonly Sample[];
  clean: Stroke | null;
  /** For a move of the selection: where it began. */
  readonly from?: { x: number; y: number };
  /**
   * Ink only: the live outline, the pen's readings as kept (pressure curve, steadied; pen-feel.ts),
   * how many of the kept readings the outline has taken, and where its last frame was drawn.
   */
  readonly outline: ReturnType<typeof createLiveOutline> | null;
  readonly feel: PenFeel | null;
  fed: number;
  /** Something new to draw since the last frame. */
  moved: boolean;
  /** The box the last frame filled, in page units, to clear before the next. */
  box: { minX: number; minY: number; maxX: number; maxY: number } | null;
  /** The last frame's outline polygon: what changed since is what a frame draws again (linje's polygonChange). */
  poly: readonly { x: number; y: number }[] | null;
  opacity: number;
}
const live = new Map<number, Live>();
let dragOffset: { dx: number; dy: number } | null = null;
let hoverAt: { x: number; y: number } | null = null;
/** The ring of a hold about to clean a stroke up; lifting or moving the pen takes it away. */
let hold: { pointerId: number; fraction: number } | null = null;

let frameId = 0;
let sizeDirty = true;
/** The paper is drawn again whole at the next frame. */
let paperDirty = true;
/** The view the paper was drawn at; while the view moves, a transform makes up the difference. */
let paperView: View = HOME;
/** Finished strokes to stamp onto the paper at the next frame. */
const stamps: Stroke[] = [];
/** Tiles of the paper to draw again at the next frame: only where strokes were rubbed out, put back or moved. */
const dirtyTiles = new DirtyTiles();
/** The ink hidden by sections, read once when an eraser drag starts and used for all of it. */
let eraseHidden: Set<string> | null = null;
let liveDirty = false;
let marksDirty = true;
let overlayDirty = false;
let labelDirty = true;
let restTimer: ReturnType<typeof setTimeout> | null = null;
/** After the view stops moving this long, the paper is drawn sharp again. */
const REST_MS = 140;
/** Times of pointer events waiting for the frame that shows them, for the measures. */
const paintStamps: number[] = [];
const measures = new Measures(500);

function requestFrame(): void {
  if (!frameId) frameId = requestAnimationFrame(frame);
}

/** Everything drawn again: for a change of colours, sections or selection, never while writing. */
function redraw(): void {
  paperDirty = true;
  marksDirty = true;
  liveDirty = true;
  requestFrame();
}

function redrawMarks(): void {
  marksDirty = true;
  requestFrame();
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

/** Sets a context to draw canvas units at a view. */
function toView(c: CanvasRenderingContext2D, v: View): void {
  const k = pixelRatio() * v.scale;
  c.setTransform(k, 0, 0, k, -v.x * k, -v.y * k);
}

function clear(c: CanvasRenderingContext2D, el2: HTMLCanvasElement): void {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, el2.width, el2.height);
}

function resizeLayers(): void {
  const dpr = pixelRatio();
  const { width, height } = size();
  for (const c of [paper, liveEl, marksEl]) {
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
  }
}

/** The whole paper, from the strokes the tile index finds in view. */
function drawPaper(): void {
  paperDirty = false;
  stamps.length = 0;
  dirtyTiles.take();
  paperView = view;
  paper.style.transform = "";
  clear(paperCtx, paper);
  toView(paperCtx, view);
  const px = 1 / view.scale;
  paintRuling(paperCtx, px);
  outlineSections(regions.values(), px);
  const hidden = hiddenInk();
  paintInk(visibleRect(view, size()), hidden);
}

/**
 * Sections: a dashed outline, very faint at rest like a pencil line on paper, plain while its dot
 * is hovered or focused or its card or sheet is open (outlineLook).
 */
function outlineSections(list: Iterable<Region>, px: number): void {
  paperCtx.lineWidth = 1.25 * px;
  paperCtx.setLineDash([5 * px, 5 * px]);
  for (const r of list) {
    // At rest a converted section is only its content; a picked one has the pick frame instead (agent-page.ts).
    if (r.id === chosenSection) continue;
    const look = outlineStyle(chromeOf(r).outline);
    if (look === null) continue;
    paperCtx.globalAlpha = look.alpha;
    paperCtx.strokeStyle = look.accent ? colours.accent : colours.muted;
    paperCtx.stroke(regionPath(r));
  }
  paperCtx.setLineDash([]);
  paperCtx.globalAlpha = 1;
}

let firstInkMarked = false;
/** The ink in a rect onto the paper; a selection being dragged is on the marks layer instead. */
function paintInk(r: Rect, hidden: ReadonlySet<string>): void {
  for (const s of board.strokes.inRect(r)) {
    if (hidden.has(s.meta.id)) continue;
    if (dragOffset !== null && selected.has(s.meta.id)) continue;
    if (settling?.ids.has(s.meta.id)) continue;
    // The first ink on the paper, as a performance mark: how long a page takes to show its writing (measured in the browser steps).
    if (!firstInkMarked) {
      firstInkMarked = true;
      performance.mark("lara-first-ink");
    }
    const p = pathOf(s);
    paperCtx.globalAlpha = p.opacity;
    paperCtx.fillStyle = shown(s.meta.color);
    paperCtx.fill(p.path);
  }
  paperCtx.globalAlpha = 1;
}

/**
 * Only the dirty tiles of the paper, at the view it was drawn at: an eraser or a dragged selection
 * costs the ink near it, not all the ink on screen.
 */
function drawTiles(): void {
  const tiles = dirtyTiles.take();
  if (tiles === "all") return drawPaper();
  const seen = visibleRect(paperView, size());
  const px = 1 / paperView.scale;
  const step = paperKind === "plain" ? undefined : paperStep(paperKind, seen, paperView.scale);
  const hidden = eraseHidden ?? hiddenInk();
  for (const t of tiles) {
    const r: Rect = { minX: Math.max(t.minX, seen.minX), minY: Math.max(t.minY, seen.minY), maxX: Math.min(t.maxX, seen.maxX), maxY: Math.min(t.maxY, seen.maxY) };
    if (r.minX >= r.maxX || r.minY >= r.maxY) continue;
    paperCtx.save();
    toView(paperCtx, paperView);
    paperCtx.beginPath();
    paperCtx.rect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
    paperCtx.clip();
    paperCtx.clearRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
    paintRuling(paperCtx, px, r, step);
    outlineSections(
      [...regions.values()].filter((g) => {
        const b = rectOfRegion(g);
        return !(b.maxX < r.minX || b.minX > r.maxX || b.maxY < r.minY || b.minY > r.maxY);
      }),
      px,
    );
    paintInk(r, hidden);
    paperCtx.restore();
  }
}

/** Marks the tiles a stroke covers, its width and some room for the outline's swell included. */
function markStroke(s: Stroke): void {
  const b = strokesBox([s], s.meta.baseWidth + 2);
  if (b) dirtyTiles.add({ minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h });
}

/** The tiles a Board operation changed; one the tiles cannot say (a section, a portal) draws all. */
function markChanged(op: Op): void {
  switch (op.kind) {
    case "add":
    case "remove":
      for (const p of op.strokes) markStroke(p.stroke);
      return;
    case "batch":
      for (const o of op.ops) markChanged(o);
      return;
    default:
      dirtyTiles.all();
  }
}

/** The tiles under the selection, so the paper is drawn again without it, or with it, as a drag starts or ends. */
function markSelection(): void {
  for (const id of selected) {
    const s = board.strokes.get(id);
    if (s) markStroke(s);
  }
  requestFrame();
}

/** The paper's ruling under everything, in canvas units, so it moves and scales with the ink. */
function paintRuling(c: CanvasRenderingContext2D, px: number, r: Rect = visibleRect(view, size()), step?: number): void {
  if (paperKind === "plain") return;
  const marks = paperMarks(paperKind, r, view.scale, step);
  c.save();
  // Solid, in the colour measured for this paper: no transparency on top of it to wash it out.
  c.globalAlpha = 1;
  c.strokeStyle = c.fillStyle = ruling;
  // A line one screen pixel wide, its edges on the device's pixels, so it is crisp, not a blur of half its colour.
  const t = c.getTransform();
  const device = Math.max(1, Math.round(t.a * px));
  c.lineWidth = device / t.a;
  const half = device / 2;
  const snapX = (x: number): number => (Math.round(x * t.a + t.e - half) + half - t.e) / t.a;
  const snapY = (y: number): number => (Math.round(y * t.d + t.f - half) + half - t.f) / t.d;
  c.beginPath();
  for (const [x1, y1, x2, y2] of marks.lines) {
    if (x1 === x2) {
      c.moveTo(snapX(x1), y1);
      c.lineTo(snapX(x2), y2);
    } else if (y1 === y2) {
      c.moveTo(x1, snapY(y1));
      c.lineTo(x2, snapY(y2));
    } else {
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
    }
  }
  c.stroke();
  c.beginPath();
  for (const [x, y] of marks.dots) {
    c.moveTo(x + 1.4 * px, y);
    c.arc(x, y, 1.4 * px, 0, 2 * Math.PI);
  }
  c.fill();
  c.restore();
}

/**
 * The stroke just lifted, when the live layer holds its last frame and nothing else: the stamp
 * copies those pixels onto the paper (the screen showed the live layer over the paper, so the copy
 * over the paper is the screen as it was), and the lift changes no pixel at all.
 */
let liftCopy: { stroke: Stroke; box: { minX: number; minY: number; maxX: number; maxY: number } } | null = null;
/** The view the live layer last drew its ink at. */
let liveDrawnAt: View | null = null;

/** One finished stroke onto the paper, at the view the paper was drawn at: the same outline the live layer showed. */
function stamp(s: Stroke): void {
  if (!board.strokes.has(s.meta.id)) return;
  const copy = liftCopy !== null && liftCopy.stroke === s ? liftCopy : null;
  if (copy !== null) liftCopy = null;
  if (copy !== null && liveDrawnAt === view && paperView.x === view.x && paperView.y === view.y && paperView.scale === view.scale && paper.width === liveEl.width && paper.height === liveEl.height) {
    const k = pixelRatio() * view.scale;
    const x0 = Math.max(0, Math.floor((copy.box.minX - view.x) * k) - 2);
    const y0 = Math.max(0, Math.floor((copy.box.minY - view.y) * k) - 2);
    const x1 = Math.min(liveEl.width, Math.ceil((copy.box.maxX - view.x) * k) + 2);
    const y1 = Math.min(liveEl.height, Math.ceil((copy.box.maxY - view.y) * k) + 2);
    if (x1 > x0 && y1 > y0) {
      paperCtx.setTransform(1, 0, 0, 1, 0, 0);
      paperCtx.globalAlpha = 1;
      paperCtx.drawImage(liveEl, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
    }
    return;
  }
  toView(paperCtx, paperView);
  const p = pathOf(s);
  paperCtx.globalAlpha = p.opacity;
  paperCtx.fillStyle = shown(s.meta.color);
  paperCtx.fill(p.path);
  paperCtx.globalAlpha = 1;
}

const liveColour = (l: Live): string => shown(l.stroke.meta.color);

/** What the live outline has not taken as final: the newest reading, and the browser's guess ahead of it when the pen profile asks for one. */
function pendingOf(l: Live): Sample[] {
  const out: Sample[] = [];
  if (l.feel?.pending) out.push(l.feel.pending);
  if (penNow.predict && l.predicted.length > 0 && l.feel) for (const s of l.predicted) out.push(keptSample(s, penNow, l.stroke.meta.device));
  return out;
}

/**
 * The live layer, as training draws it: each frame, each stroke being written is one outline, the
 * whole stroke so far (linje's currentShape(): the outline finish() would give if the pen lifted
 * now), filled once at the ink's opacity. Only the box where the outline changed since the last
 * frame (linje's polygonChange) is drawn again: cleared and clipped to whole device pixels, the
 * whole outline filled inside it. Outside, the outline is what it was, so no pixel differs from
 * drawing it all; and the lift changes no pixel, as the stamp is that very outline. A stroke
 * cleaned into a shape is drawn whole from its clean stroke.
 */
function drawLive(): void {
  const writing = [...live.values()].filter((l) => l.kind === "ink");
  // Two strokes at once (fingers on a device with no pen) share the layer: it is drawn again whole.
  const all = liveDirty || (writing.length > 1 && writing.some((l) => l.moved));
  if (all) {
    liveDirty = false;
    clear(liveCtx, liveEl);
  }
  const inks = writing.filter((l) => all || l.moved);
  if (inks.length === 0) return;
  const k = pixelRatio() * view.scale;
  // A box in page units, as whole device pixels (a clip on a pixel's edge blends nothing).
  const device = (b: { minX: number; minY: number; maxX: number; maxY: number }) => {
    const x0 = Math.max(0, Math.floor((b.minX - view.x) * k) - 1);
    const y0 = Math.max(0, Math.floor((b.minY - view.y) * k) - 1);
    const x1 = Math.min(liveEl.width, Math.ceil((b.maxX - view.x) * k) + 1);
    const y1 = Math.min(liveEl.height, Math.ceil((b.maxY - view.y) * k) + 1);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  for (const l of inks) {
    l.moved = false;
    let path: Path2D | null = null;
    let opacity = 1;
    let bounds: Live["box"] = null;
    let poly: Live["poly"] = null;
    if (l.clean) {
      const sp = strokePath(l.clean);
      path = new Path2D(sp.d);
      opacity = sp.opacity;
      bounds = sp.bounds ?? null;
    } else if (l.outline && l.feel) {
      const shape = l.outline.currentShape(pendingOf(l));
      path = polygonPath(shape.polygon);
      opacity = shape.opacity;
      bounds = shape.bounds ?? null;
      poly = shape.polygon;
    }
    // Where to draw: everything (the old box and the new) when the layer was cleared, the stroke was
    // cleaned, its opacity moved, or the change reaches the outline's start; else where it changed.
    const change = !all && poly !== null && l.poly !== null && opacity === l.opacity ? polygonChange(l.poly, poly) : undefined;
    if (change === null) {
      l.poly = poly;
      continue;
    }
    const boxes = (change === undefined ? [l.box, bounds] : [change]).filter((b): b is NonNullable<typeof b> => b !== null);
    const rects = boxes.map(device).filter((r): r is NonNullable<typeof r> => r !== null);
    liveCtx.save();
    liveCtx.setTransform(1, 0, 0, 1, 0, 0);
    if (!all) {
      liveCtx.beginPath();
      for (const r of rects) {
        liveCtx.clearRect(r.x, r.y, r.w, r.h);
        liveCtx.rect(r.x, r.y, r.w, r.h);
      }
      liveCtx.clip();
    }
    if (path) {
      toView(liveCtx, view);
      liveCtx.globalAlpha = opacity;
      liveCtx.fillStyle = liveColour(l);
      liveCtx.fill(path);
    }
    liveCtx.restore();
    l.box = bounds;
    l.poly = poly;
    l.opacity = opacity;
  }
  liveDrawnAt = view;
  liveCtx.globalAlpha = 1;
  if (liveEl.style.opacity !== "") liveEl.style.opacity = "";
}

/** linje's outline polygon as a Path2D, the same numbers polygonToPath writes, with no text between. */
function polygonPath(polygon: readonly { x: number; y: number }[]): Path2D {
  const c = outlineCommands(polygon);
  const p = new Path2D();
  const xy = c.xy;
  if (xy.length < 2) return p;
  p.moveTo(xy[0]!, xy[1]!);
  if (c.kind === "line") {
    for (let i = 2; i < xy.length; i += 2) p.lineTo(xy[i]!, xy[i + 1]!);
  } else {
    for (let i = 2; i < xy.length; i += 4) p.quadraticCurveTo(xy[i]!, xy[i + 1]!, xy[i + 2]!, xy[i + 3]!);
  }
  p.closePath();
  return p;
}

/** The marks layer, cleared and drawn each frame it is asked for. */
function drawMarks(): void {
  marksDirty = false;
  clear(marksCtx, marksEl);
  toView(marksCtx, view);
  const px = 1 / view.scale;
  const c = marksCtx;
  // The guide boxes (guides-view.ts): this device's overlay, never in the ink and never in a picture.
  guides.draw(c, px, colours);
  drawSettle(c);
  for (const l of live.values()) {
    if (l.kind === "lasso" || l.kind === "section") {
      c.strokeStyle = colours.accent;
      c.lineWidth = 1.5 * px;
      c.setLineDash([6 * px, 5 * px]);
      c.beginPath();
      l.stroke.samples.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      c.stroke();
      c.setLineDash([]);
    }
  }
  if (dragOffset) {
    // The selection being dragged rides on this layer, so the paper under it is drawn once, not every move.
    c.save();
    c.translate(dragOffset.dx, dragOffset.dy);
    for (const id of selected) {
      const s = board.strokes.get(id);
      if (!s) continue;
      const p = pathOf(s);
      c.globalAlpha = p.opacity;
      c.fillStyle = shown(s.meta.color);
      c.fill(p.path);
    }
    c.restore();
    c.globalAlpha = 1;
  }
  const box = selectionBox();
  if (box) {
    c.strokeStyle = colours.accent;
    c.lineWidth = 1.5 * px;
    c.setLineDash([5 * px, 4 * px]);
    c.strokeRect(box.x + (dragOffset?.dx ?? 0), box.y + (dragOffset?.dy ?? 0), box.w, box.h);
    c.setLineDash([]);
  }
  drawEraserRing(c, px);
  if (hoverAt && tool !== "eraser") {
    c.fillStyle = colours.muted;
    c.globalAlpha = 0.5;
    c.beginPath();
    c.arc(hoverAt.x, hoverAt.y, 2.5 * px, 0, 2 * Math.PI);
    c.fill();
    c.globalAlpha = 1;
  }
  if (hold) {
    const l = live.get(hold.pointerId);
    const at = l?.stroke.samples[l.stroke.samples.length - 1];
    if (at) {
      // A small ring that fills while the pen rests; it is the person's warning that a clean-up comes.
      const r = 16 * px;
      c.lineWidth = 3 * px;
      c.strokeStyle = colours.muted;
      c.globalAlpha = 0.35;
      c.beginPath();
      c.arc(at.x, at.y, r, 0, 2 * Math.PI);
      c.stroke();
      c.globalAlpha = 1;
      c.strokeStyle = colours.accent;
      c.beginPath();
      c.arc(at.x, at.y, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * hold.fraction);
      c.stroke();
    }
  }
  if (keyRect) {
    const s = keyRectShape(keyRect).rect;
    c.strokeStyle = colours.accent;
    c.lineWidth = 2 * px;
    c.setLineDash([6 * px, 5 * px]);
    c.strokeRect(s.x, s.y, s.w, s.h);
    c.setLineDash([]);
  }
  if (pending && pending.page === page) {
    c.strokeStyle = colours.accent;
    c.lineWidth = 2 * px;
    c.beginPath();
    c.arc(pending.from.x, pending.from.y, 10 * px, 0, 2 * Math.PI);
    c.stroke();
  }
}

function frame(now: number): void {
  frameId = 0;
  for (const t of paintStamps) measures.painted(t, now);
  paintStamps.length = 0;
  if (sizeDirty) {
    sizeDirty = false;
    resizeLayers();
    paperDirty = liveDirty = marksDirty = true;
  }
  if (paperDirty) drawPaper();
  else {
    if (!dirtyTiles.empty) drawTiles();
    for (const s of stamps.splice(0)) stamp(s);
    const t = layerTransform(paperView, view);
    // A glide far from where the paper was drawn would show too much blank: draw it now instead.
    if (transformFarOff(t, size())) drawPaper();
    else {
      const css = transformCss(t);
      if (paper.style.transform !== css) paper.style.transform = css;
    }
  }
  drawLive();
  // While ink is written the marks layer is left alone: the stroke is all on the live layer.
  if (marksDirty) drawMarks();
  if (overlayDirty) {
    overlayDirty = false;
    placeOverlay();
    agentUi?.place();
    placeSelectBar();
  }
  if (labelDirty) {
    labelDirty = false;
    updateLabel();
  }
}

function updateLabel(): void {
  const n = board.strokes.size;
  const m = regions.size;
  canvasEl.setAttribute("aria-label", "Canvas, " + n + (n === 1 ? " stroke" : " strokes") + (m > 0 ? ", " + m + (m === 1 ? " section" : " sections") : ""));
  for (const b of undoButtons) b.disabled = !board.history.canUndo;
  for (const b of redoButtons) b.disabled = !board.history.canRedo;
  // A page with no ink has nothing to clear: no button that only says so.
  const clear = document.getElementById("clear-page");
  if (clear) clear.hidden = n === 0;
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
  // The paper follows by a transform at the next frame, and is drawn sharp once the view rests.
  overlayDirty = true;
  marksDirty = true;
  if (live.size > 0) liveDirty = true;
  if (restTimer !== null) clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    restTimer = null;
    paperDirty = true;
    requestFrame();
  }, REST_MS);
  requestFrame();
  // The view is remembered per page on this device, once the hand has stopped; the server hears it
  // only with the next real change, or as the page goes away: a pan is not a change to send.
  if (viewTimer !== null) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = null;
    keepView();
  }, 1200);
}

function keepView(): void {
  if (pageGoneNow()) return;
  void device?.keepView({ x: view.x, y: view.y, zoom: view.scale }, support !== "strokes-only");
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
  // The chip says only "Back"; its name says where it goes.
  backChip.setAttribute("aria-label", trail.back.length > 0 ? "Back to where you were on this page" : "Back to the page you came from");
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
/** The quiet line under a section that is not settled (busy, failed), with "Try again"; and the shimmer on a converting section's edge. */
const statuses = new Map<string, HTMLElement>();
const shimmers = new Map<string, HTMLElement>();
/** The kind each section was last asked to become, so "Try again" asks for the same. */
const lastWants = new Map<string, Want>();
const cards = new Map<string, { el: HTMLElement; sig: string }>();
const chips = new Map<string, HTMLButtonElement>();
/** Results shown in place of their ink, by section. */
const plates = new Map<string, Plate>();
/** A card that grows or shrinks (More opened, the editor, a check's lines) is placed again, so it never comes to cover another. */
const cardSizes = new ResizeObserver(() => {
  overlayDirty = true;
  requestFrame();
});
/** Each stroke's box, made once, for keeping cards off the ink. */
const boxes = new WeakMap<Stroke, Rect>();
let menuFor: string | null = null;
let menuEl: HTMLElement | null = null;
/** The one converted section whose card is open, by its dot; every other card is closed. */
let cardFor: string | null = null;
/** The section whose dot the pointer is over or the focus is on: its outline shows plainly. */
let dotHot: string | null = null;
/** A result being corrected: it is not drawn again under the person's hands. */
let editing: string | null = null;

function renderOverlay(): void {
  sectionsSeen++;
  settleHeld();
  for (const [id, h] of handles) if (!regions.has(id)) (h.remove(), handles.delete(id));
  for (const [id, c] of cards) if (!regions.has(id)) (cardSizes.unobserve(c.el), c.el.remove(), cards.delete(id));
  for (const [id, p] of plates) if (!regions.has(id) || !cards.has(id)) dropPlate(id, p);
  for (const [id, s] of statuses) if (!regions.has(id)) (s.remove(), statuses.delete(id));
  for (const id of [...deferred]) if (!regions.has(id)) deferred.delete(id);
  for (const [id, s] of shimmers) if (regions.get(id)?.state !== "converting") (s.remove(), shimmers.delete(id));
  for (const r of regionOrder()) {
    let h = handles.get(r.id);
    if (!h) {
      const hb = el("button", { class: "handle", attrs: { type: "button", "aria-expanded": "false" } });
      hb.addEventListener("click", () => pressDot(r.id));
      // Its outline shows plainly while the dot is pointed at or focused; never redrawn under a writing pen.
      const warm = (on: boolean) => (): void => {
        const next = on ? r.id : dotHot === r.id ? null : dotHot;
        if (next === dotHot) return;
        dotHot = next;
        paintHandles();
        if (live.size === 0) redraw();
      };
      hb.addEventListener("pointerenter", warm(true));
      hb.addEventListener("pointerleave", warm(false));
      // A press on the dot itself: the browser may move the focus off it before the click, which must not hide it.
      let pressing = false;
      hb.addEventListener("pointerdown", () => void (pressing = true));
      for (const k of ["pointerup", "pointercancel"]) hb.addEventListener(k, () => void (pressing = false));
      // Only the keyboard's focus shows a dot at rest (a focus given by a script after a press does not): its section is
      // picked, its light frame shows, and Tab reaches the frame next, whose arrow keys move it.
      let byKeys = false;
      hb.addEventListener("focus", () => {
        byKeys = hb.matches(":focus-visible");
        if (!byKeys) return;
        warm(true)();
        agentUi?.pickSection(r.id, hb);
      });
      // The keyboard's focus going elsewhere (not to its frame, its corner or its card) lets the section go.
      hb.addEventListener("blur", (e) => {
        if (!byKeys) return;
        byKeys = false;
        warm(false)();
        const to = e.relatedTarget;
        if (pressing || agentUi?.pickedSection() !== r.id) return;
        if (to instanceof HTMLElement && (to.id === "agent-pick" || to.classList.contains("agent-corner") || to.closest(".canvas-card, .region-sheet") !== null)) return;
        agentUi.unpick();
      });
      overlay.append(hb);
      handles.set(r.id, hb);
      h = hb;
    }
    h.dataset.state = r.state;
    paintStatus(r);
    if (r.state === "converting" && !shimmers.has(r.id)) {
      const sh = el("div", { class: "region-shimmer", attrs: { "aria-hidden": "true" } });
      overlay.prepend(sh);
      shimmers.set(r.id, sh);
    }
    // Changed on two devices apart, the dot is drawn as a double ring and named so; opening it shows both.
    h.toggleAttribute("data-conflict", r.conflict !== undefined);
    h.setAttribute("aria-label", nameOf(r) + ", " + (r.conflict !== undefined ? CONFLICT_DOT_WORDS : stateWords(r)) + ": options");
    const opens = dotOpens(r);
    h.setAttribute("aria-controls", opens === "card" ? "card-" + r.id : "region-menu");
    h.setAttribute("aria-expanded", String(opens === "card" ? cardFor === r.id : menuFor === r.id));
    syncCard(r);
  }
  paintHandles();
  // Closed by default: only the card its dot opened shows.
  if (cardFor !== null && !cards.has(cardFor)) {
    const was = cardFor;
    cardFor = null;
    handles.get(was)?.setAttribute("aria-expanded", "false");
  }
  for (const [id, c] of cards) c.el.hidden = id !== cardFor;
  const here = [...portals.values()].filter((p) => p.page === page);
  for (const [id, c] of chips) if (!here.some((p) => p.id === id)) (c.remove(), chips.delete(id));
  for (const p of here) {
    if (chips.has(p.id)) continue;
    // The arrow alone does not say what it does: its name says where it goes, and the tooltip says pressing it goes there.
    const c = el("button", { class: "chip portal", text: "→", attrs: { type: "button", "aria-label": portalWords(p), title: portalTip(p, portalNames) } });
    c.addEventListener("click", () => follow(p));
    overlay.append(c);
    chips.set(p.id, c);
  }
  if (menuFor !== null && !regions.has(menuFor)) closeRegionMenu(false);
  else if (menuFor !== null) fillRegionMenu(menuFor);
  renderPortalList();
  updateLabel();
  paintFrameSwitch();
  placeOverlay();
  redraw();
  if (hintReady) fingerHint.refresh();
}

/**
 * A converted section's card and the result on the paper, made or made again when what it shows changed. A section
 * far from the view gets none until it comes near (placeOverlay): a page of hundreds keeps only what is near in it.
 */
function syncCard(r: Region): void {
  const mode = showOf(r);
  const place = cardPlace(r, mode);
  const had = cards.get(r.id);
  if (editing === r.id) return;
  if (place === null) {
    deferred.delete(r.id);
    if (had) (cardSizes.unobserve(had.el), had.el.remove(), cards.delete(r.id));
    const p = plates.get(r.id);
    if (p) dropPlate(r.id, p);
    return;
  }
  if (!had && r.id !== cardFor && !nearView(screenBox(r), size(), farMargin())) {
    deferred.add(r.id);
    return;
  }
  deferred.delete(r.id);
  const sig = JSON.stringify([r.changed, r.result, r.image, mode, checkedSteps.get(r.id)?.latex ?? null, checking.has(r.id), support, reader?.ready ?? null, nameOf(r), noteExplainers(explainerGraph, page, r.id).length, r.conflict?.versions.map((v) => v.id) ?? null, r.keepInk ?? false, r.inkRemoved?.days ?? null, settings.ink.original ?? null, res(r) ? paperShown : null, handStored]);
  if (had && had.sig === sig) return;
  const { card, plate } = resultCard(r);
  // Closed by default: only the card its dot opened shows.
  card.hidden = r.id !== cardFor;
  // A control pressed in the card keeps the focus when the card is drawn again.
  const act = had && had.el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.act : undefined;
  if (had) (cardSizes.unobserve(had.el), had.el.replaceWith(card));
  else overlay.prepend(card);
  cards.set(r.id, { el: card, sig });
  cardSizes.observe(card);
  const old = plates.get(r.id);
  if (old) dropPlate(r.id, old);
  if (plate) addPlate(r.id, plate, plateKind(r, mode));
  // Not scrolled to: the card is placed after this, and a scroll of the overlay pans the page (the overlay's scroll handler).
  if (act) card.querySelector<HTMLElement>('[data-act="' + act + '"]')?.focus({ preventScroll: true });
}

/** A picture's look follows the paper: its card is made again when the paper changes. */
const res = (r: Region): boolean => r.result?.kind === "image";

/** Sections whose card waits until the view comes near them. */
const deferred = new Set<string>();
let cardsTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Makes the waiting results near the view, nearest first, in slices of a few milliseconds between frames, so a pan
 * that brings many into view never stops for them; each is fitted to its section as it is made.
 */
function scheduleCards(): void {
  if (cardsTimer !== null) return;
  cardsTimer = setTimeout(() => {
    cardsTimer = null;
    const screen = size();
    const margin = farMargin();
    const mid = { x: screen.width / 2, y: screen.height / 2 };
    const near = [...deferred]
      .map((id) => regions.get(id))
      .filter((r): r is Region => r !== undefined && nearView(screenBox(r), screen, margin))
      .map((r) => ({ r, d: Math.hypot(screenBox(r).x - mid.x, screenBox(r).y - mid.y) }))
      .sort((a, b) => a.d - b.d);
    const until = performance.now() + 3;
    let made = 0;
    for (const { r } of near) {
      if (made > 0 && performance.now() > until) break;
      syncCard(r);
      const p = plates.get(r.id);
      if (p) placePlate(r, p, screenBox(r), view.scale);
      made++;
    }
    if (made > 0) {
      overlayDirty = true;
      requestFrame();
    }
    if (made < near.length) scheduleCards();
  }, 16);
}
/** How far outside the screen a result is still kept in the page: half a screen, in screen pixels. */
const farMargin = (): number => Math.max(size().width, size().height) / 2;

/** Each section's handle: shown when its chrome says so; at rest it is reached only by the keyboard, and shows when focused. */
function paintHandles(): void {
  for (const [id, h] of handles) {
    const r = regions.get(id);
    if (r) h.classList.toggle("rest", !chromeOf(r).handle);
  }
}

/** The line under an unsettled section: the busy words while it is tried again; the failure with "Try again" as its one action. */
function paintStatus(r: Region): void {
  const st = regionStatus(r);
  let s = statuses.get(r.id);
  if (st === null) {
    if (s) (s.remove(), statuses.delete(r.id));
    return;
  }
  if (!s) {
    s = el("div", { class: "region-status", attrs: { role: "status", "data-region": r.id } });
    overlay.append(s);
    statuses.set(r.id, s);
  }
  const sig = st.text + "|" + String(st.retry) + "|" + (st.route ?? "");
  if (s.dataset.sig === sig) return;
  s.dataset.sig = sig;
  const parts: HTMLElement[] = [el("span", { class: "small", text: st.text })];
  if (st.route !== undefined) parts.push(routeDetails(st.route));
  if (st.retry) {
    const again = el("button", { class: "btn primary", text: "Try again", attrs: { type: "button", "data-act": "try-again", "aria-label": "Try again: convert " + nameOf(r) } });
    again.addEventListener("click", () => void convert(r.id, lastWants.get(r.id) ?? sheetWant.get(r.id) ?? r.result?.kind ?? "latex"));
    parts.push(again);
  }
  s.replaceChildren(...parts);
}

/** The names of this notebook's pages, as the pages row last read them, so a portal names the page it goes to. */
const pageTitles = new Map<string, string>();

const portalNames = {
  get here(): string {
    return page;
  },
  regionName: (id: string): string | undefined => {
    const r = regions.get(id);
    return r ? nameOf(r) : undefined;
  },
  pageName: (id: string): string | undefined => pageTitles.get(id),
};
function portalWords(p: Portal): string {
  return portalWordsFor(p, portalNames);
}

const clampN = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function placeOverlay(): void {
  const { width, height } = size();
  guides.place();
  const s = view.scale;
  const margin = farMargin();
  // Results that waited far from the view are made as it comes near them, a few at a time between frames.
  if (deferred.size > 0) scheduleCards();
  for (const r of regions.values()) {
    const h = handles.get(r.id);
    if (!h) continue;
    const sec = screenBox(r);
    // A handle far from the view is not placed while the view moves; the keyboard still reaches it.
    const far = !nearView(sec, { width, height }, margin) && document.activeElement !== h;
    h.classList.toggle("far", far);
    if (far) continue;
    const lift = dragging(r.id);
    // Just outside the top-right corner (card-layout.ts dotBox): the frame's edges stop short of it, never run through it.
    h.style.transform = "translate(" + (sec.x + sec.w + lift.x - DOT_IN).toFixed(1) + "px," + (sec.y + lift.y - 44 + DOT_IN).toFixed(1) + "px)";
  }
  // The frame's switch first: the open card keeps clear of it (placeCardsOnScreen).
  placeFrameSwitch();
  placeCardsOnScreen(width, height, s);
  for (const r of regions.values()) {
    const sec = screenBox(r);
    const sh = shimmers.get(r.id);
    if (sh) {
      sh.style.width = sec.w.toFixed(1) + "px";
      sh.style.height = sec.h.toFixed(1) + "px";
      sh.style.transform = "translate(" + sec.x.toFixed(1) + "px," + sec.y.toFixed(1) + "px)";
    }
    const st = statuses.get(r.id);
    if (st) {
      const w = st.offsetWidth || 280;
      st.style.transform = "translate(" + clampN(sec.x, 8, Math.max(8, width - w - 8)).toFixed(1) + "px," + clampN(sec.y + sec.h + 8, 8, Math.max(8, height - (st.offsetHeight || 56) - 8)).toFixed(1) + "px)";
    }
  }
  for (const p of portals.values()) {
    const c = chips.get(p.id);
    if (!c) continue;
    const at = toScreen(view, p.from);
    c.style.transform = "translate(" + (at.x - 22).toFixed(1) + "px," + (at.y - 22).toFixed(1) + "px)";
  }
  if (newText) {
    const at = toScreen(view, newText.at);
    const w = newText.el.offsetWidth || 320;
    newText.el.style.transform = "translate(" + clampN(at.x, 8, Math.max(8, width - w - 8)).toFixed(1) + "px," + clampN(at.y, 8, Math.max(8, height - 200)).toFixed(1) + "px)";
  }
  if (pillReady) pillAtRest();
  if (menuEl && menuFor && menuEl.parentElement === sheet.top) placeTopMenu(menuEl, menuFor);
  else if (menuEl && menuFor) {
    const h = handles.get(menuFor);
    const r = regions.get(menuFor);
    // On a phone the sheet is a bottom sheet (canvas.css); it is placed by the handle only on wider screens.
    if (width < 600) menuEl.style.transform = "";
    else if (h && r) {
      const at = toScreen(view, { x: r.rect.x + r.rect.w, y: r.rect.y });
      const left = toScreen(view, { x: r.rect.x, y: r.rect.y }).x;
      const w = menuEl.offsetWidth || 380;
      const mh = menuEl.offsetHeight || 480;
      // Beside the section, so its ink stays in sight: to the right where there is room, else to the left, else under the handle.
      const x = at.x + 30 + w <= width - 8 ? at.x + 30 : left - 30 - w >= 8 ? left - 30 - w : clampN(at.x - w + 22, 8, Math.max(8, width - w - 8));
      const y = clampN(at.y - 8, 8, Math.max(8, height - mh - 8));
      menuEl.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
    }
  }
}

/** How far a section rides with the selection being dragged, in screen pixels. */
function dragging(id: string): { x: number; y: number } {
  return dragOffset !== null && selSections.has(id) ? { x: dragOffset.dx * view.scale, y: dragOffset.dy * view.scale } : { x: 0, y: 0 };
}

/** A section's box on the screen. */
function screenBox(r: { readonly rect: Region["rect"] }): Box {
  const a = toScreen(view, { x: r.rect.x, y: r.rect.y });
  return { x: a.x, y: a.y, w: r.rect.w * view.scale, h: r.rect.h * view.scale };
}

const boxOf = (s: Stroke): Rect => {
  let b = boxes.get(s);
  if (!b) boxes.set(s, (b = strokeBox(s)));
  return b;
};

/**
 * The results and the one open card. A result shown in place of the ink fills its section's box
 * and no more (a typed block grows down to hold its text); a result shown with its ink sits just
 * under its section, moved down past any ink or section it would cover; the open card sits beside
 * its section (under it on a phone) and moves down past any ink, section or result (card-layout.ts).
 */
function placeCardsOnScreen(width: number, height: number, s: number): void {
  // Read only when a result beside its ink or the open card needs them: a pan over hundreds of results costs nothing more.
  let parts: { hidden: Set<string>; sections: Box[]; dots: Box[] } | null = null;
  const need = (): { hidden: Set<string>; sections: Box[]; dots: Box[] } => {
    if (parts !== null) return parts;
    const sections = [...regions.values()].map(screenBox);
    // Every section's dot stays clear of the open card, so it can always be pressed.
    parts = { hidden: hiddenInk(), sections, dots: sections.map(dotBox) };
    return parts;
  };
  const blocked = (b: Box): Box[] => {
    const { hidden, sections } = need();
    const a = toCanvas(view, { x: b.x, y: b.y });
    const z = toCanvas(view, { x: b.x + b.w, y: b.y + b.h });
    const out: Box[] = sections.filter((x) => overlaps(b, x));
    for (const st of board.strokes.inRect({ minX: a.x, minY: a.y, maxX: z.x, maxY: z.y })) {
      if (hidden.has(st.meta.id)) continue;
      const r = boxOf(st);
      const p = toScreen(view, { x: r.minX, y: r.minY });
      const ink = { x: p.x, y: p.y, w: (r.maxX - r.minX) * s, h: (r.maxY - r.minY) * s };
      if (overlaps(b, ink)) out.push(ink);
    }
    return out;
  };
  const near: CardAsk[] = [];
  const screen = { width, height };
  const margin = farMargin();
  for (const r of regions.values()) {
    const plate = plates.get(r.id);
    if (!plate) continue;
    const lift = dragging(r.id);
    const at = screenBox(r);
    const sec = { ...at, x: at.x + lift.x, y: at.y + lift.y };
    // Far from the view, a result leaves the page until the view comes near again: only what is in sight costs.
    if (!nearView(sec, screen, margin)) {
      if (plate.el.isConnected) plate.el.remove();
      continue;
    }
    if (!plate.el.isConnected) overlay.prepend(plate.el);
    const h = placePlate(r, plate, sec, s);
    if (plate.kind === "near") near.push({ id: r.id, want: nearBox(sec, h) });
  }
  const results: Box[] = [];
  if (near.length > 0) {
    for (const [id, b] of placeCards({ cards: near, blocked, gap: NEAR_GAP })) {
      const p = plates.get(id);
      if (p) p.el.style.transform = "translate(" + b.x.toFixed(1) + "px," + b.y.toFixed(1) + "px)";
      results.push(b);
    }
  }
  const r = cardFor === null ? undefined : regions.get(cardFor);
  const card = r ? cards.get(r.id)?.el : undefined;
  if (!r || !card || card.hidden) return;
  const sec = screenBox(r);
  card.style.width = cardWidth(sec, width) + "px";
  card.style.fontSize = clampN(16 * s, 12, 22).toFixed(1) + "px";
  // Portal chips too, where there is room; a card docked over one is drawn above it (canvas.css).
  const chipBoxes = [...portals.values()].filter((p) => p.page === page).map((p): Box => {
    const at = toScreen(view, p.from);
    return { x: at.x - 22, y: at.y - 22, w: 44, h: 44 };
  });
  // The frame's switch too, while it shows: both can be pressed.
  const sw = frameSwitch.hidden ? null : frameSwitchBox();
  const cardBlocked = (b: Box): Box[] => [...blocked(b), ...results.filter((x) => overlaps(b, x)), ...need().dots.filter((x) => overlaps(b, x)), ...chipBoxes.filter((x) => overlaps(b, x)), ...(sw !== null && overlaps(b, sw) ? [sw] : [])];
  card.style.maxHeight = "";
  let at: Box | undefined;
  if (width < NARROW) {
    // On a phone: under its section, else above it, else docked at the foot; never beside another section.
    const spot = phoneCardSpot({ section: sec, size: { w: card.offsetWidth, h: card.offsetHeight }, screen: { w: width, h: height }, blocked: cardBlocked, dots: need().dots });
    card.classList.toggle("docked", spot.docked);
    if (spot.docked) card.style.maxHeight = spot.box.h.toFixed(0) + "px";
    at = spot.box;
  } else {
    // Beside its section, pushed down past what it would cover, but never off the screen (card-layout.ts wideCardSpot).
    const spot = wideCardSpot({ section: sec, size: { w: card.offsetWidth, h: card.offsetHeight }, screen: { w: width, h: height }, blocked: cardBlocked, dots: need().dots });
    card.classList.toggle("docked", spot.docked);
    if (spot.docked) card.style.maxHeight = spot.box.h.toFixed(0) + "px";
    at = spot.box;
  }
  if (at) card.style.transform = "translate(" + at.x.toFixed(1) + "px," + at.y.toFixed(1) + "px)";
}

// ---- results in place of the ink, or with it -----------------------------------------------------

/**
 * How a converted section's result is shown on the paper, with no card round it: "fill" in place
 * of its ink, fitted to its box; "block", a typed block's text at its own size, growing down from
 * its top; "near", just under its ink at its own size, when the person shows both.
 */
type PlateKind = "fill" | "block" | "near";

function plateKind(r: Region, mode: ShowMode): PlateKind {
  if (resultPlace(r, mode) === "beside") return "near";
  return r.strokeIds.length === 0 ? "block" : "fill";
}

interface Plate {
  readonly el: HTMLElement;
  readonly inner: HTMLElement;
  readonly kind: PlateKind;
  /** The scale in canvas units, and the box and content it was found for. */
  fit: { key: string; scale: number; h: number } | null;
  readonly watch: MutationObserver;
}
/** The most a result is scaled up to fill its section: about the size of handwriting, never a poster. */
const PLATE_MOST = 3;

function addPlate(id: string, el: HTMLElement, kind: PlateKind): void {
  const inner = el.firstElementChild as HTMLElement;
  // A picture drawn later (a stored hand) changes the size: the fit is found again.
  const plate: Plate = { el, inner, kind, fit: null, watch: new MutationObserver(() => {
    plate.fit = null;
    overlayDirty = true;
    requestFrame();
  }) };
  plate.watch.observe(inner, { childList: true, subtree: true });
  overlay.prepend(el);
  plates.set(id, plate);
}

function dropPlate(id: string, p: Plate): void {
  p.watch.disconnect();
  p.el.remove();
  plates.delete(id);
}

/** The free paper under each section, found again only when the sections change (renderOverlay). */
let sectionsSeen = 0;
const rooms = new Map<string, { seen: number; room: number }>();
function roomOf(r: Region): number {
  const had = rooms.get(r.id);
  if (had && had.seen === sectionsSeen) return had.room;
  const room = roomBelow(r.rect, [...regions.values()].filter((o) => o.id !== r.id).map((o) => o.rect));
  rooms.set(r.id, { seen: sectionsSeen, room });
  return room;
}

/** Sizes a result to its section and gives its height on the screen; a "near" one is moved into place by the caller. */
function placePlate(r: Region, p: Plate, sec: Box, s: number): number {
  // Found in canvas units, so a zoom only scales it; found again when the section or its content changes.
  // It grows down only into the free paper under it: never into the section below.
  const room = p.kind === "fill" ? roomOf(r) : Infinity;
  const key = r.rect.w + "x" + r.rect.h + ":" + room + ":" + (cards.get(r.id)?.sig ?? "");
  if (!p.fit || p.fit.key !== key) {
    const measure = (w: number): { w: number; h: number } => {
      p.inner.style.width = w + "px";
      return { w: p.inner.scrollWidth, h: p.inner.scrollHeight };
    };
    // In place of ink it fills the box; at its own size it is only kept as narrow as the section.
    // In place of ink it fills the box, or keeps the box's width and grows down when it is long (inPlaceScale).
    const scale = p.kind === "fill" ? inPlaceScale({ w: r.rect.w, h: r.rect.h }, measure, PLATE_MOST, room) : fitScale({ w: r.rect.w, h: 1e9 }, measure, 1);
    const h = measure(r.rect.w / Math.max(scale, 1e-3)).h;
    p.fit = { key, scale, h };
  }
  const k = p.fit.scale * s;
  const shown = p.fit.h * k;
  const h = p.kind === "near" ? shown : Math.max(sec.h, shown);
  p.el.style.width = sec.w.toFixed(1) + "px";
  p.el.style.height = h.toFixed(1) + "px";
  if (p.kind !== "near") p.el.style.transform = "translate(" + sec.x.toFixed(1) + "px," + sec.y.toFixed(1) + "px)";
  // From the ink's top-left, as the hand wrote it.
  p.inner.style.transform = "scale(" + k.toFixed(4) + ")";
  return h;
}

/** A section's dot: a converted section's card opens or closes, else its convert sheet. One is open at a time. */
function pressDot(id: string): void {
  const r = regions.get(id);
  if (!r) return;
  if (dotOpens(r) === "card") {
    if (afterDot(cardFor, id) === null) return closeCard(true);
    return openCard(id);
  }
  if (menuFor === id) return closeRegionMenu(true);
  openRegionMenu(id);
}

/** Opens a converted section's card beside it, closing any other card or sheet; the focus goes into it. */
function openCard(id: string): void {
  closeRegionMenu(false);
  closeCard(false);
  // The card takes the frame's place: no frame or corner over it, and nothing picked for the tutor to read instead.
  if (agentUi?.pickedSection() != null) agentUi.unpick();
  cardFor = id;
  renderOverlay();
  const card = cards.get(id)?.el;
  // The card is placed on the screen already; focusing it must not scroll the paper away from the dots.
  (card?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? card?.querySelector<HTMLElement>("button, summary"))?.focus({ preventScroll: true });
}

/** Closes the open card: by Escape or its dot again (the focus goes back to the dot), a tap on the paper, or the pen. */
function closeCard(focusDot: boolean): void {
  const id = cardFor;
  if (id === null) return;
  cardFor = null;
  if (editing === id) {
    // A correction not saved is dropped with its card, as Cancel would.
    editing = null;
    const c = cards.get(id);
    if (c) (cardSizes.unobserve(c.el), c.el.remove(), cards.delete(id));
  }
  renderOverlay();
  if (focusDot) handles.get(id)?.focus();
}

function openRegionMenu(id: string): void {
  closeRegionMenu(false);
  closeCard(false);
  if (agentUi?.pickedSection() != null) agentUi.unpick();
  menuFor = id;
  redraw();
  menuEl = el("div", { class: "pop region-sheet", attrs: { id: "region-menu", role: "dialog" } });
  menuEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeRegionMenu(true);
    }
  });
  // On a turned page the convert sheet stays upright on the screen (notebook-sheet.ts).
  (sheet.angle() === 0 ? overlay : sheet.top).append(menuEl);
  handles.get(id)?.setAttribute("aria-expanded", "true");
  fillRegionMenu(id);
  placeOverlay();
  (menuEl.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]') ?? menuEl.querySelector<HTMLButtonElement>("button:not([disabled])"))?.focus();
}

function closeRegionMenu(focusHandle: boolean): void {
  if (menuFor === null) return;
  const h = handles.get(menuFor);
  h?.setAttribute("aria-expanded", "false");
  menuEl?.remove();
  menuEl = null;
  menuFor = null;
  redraw();
  if (focusHandle) h?.focus();
}


/** A picture kept of a section: 2 pixels per canvas unit (a Retina screen at 100%), up to this side. */
const PICTURE_SCALE = 2;
const PICTURE_MAX_SIDE = 4096;

/**
 * The kind picked in each section's convert sheet, until it is converted. A sheet starts on the section's own kind when
 * it has one, else the kind last chosen (kept for every device, convert-direct.ts), else LaTeX.
 */
const sheetWant = new Map<string, Want>();

/**
 * Fills the open convert sheet; called again when its region changes, keeping the focus on the
 * same choice. One primary button converts to the picked kind; under it, what leaves the device.
 */
function fillRegionMenu(id: string): void {
  const r = regions.get(id);
  if (!r || !menuEl) return;
  const focusedAct = (document.activeElement as HTMLElement | null)?.closest(".region-sheet") ? (document.activeElement as HTMLElement).dataset.act : undefined;
  const name = nameOf(r);
  const headId = "region-menu-h";
  menuEl.setAttribute("aria-labelledby", headId);
  const close = el("button", { class: "btn icon quiet", attrs: { type: "button", "data-act": "close", "aria-label": "Close" } }, [canvasIcon("close", true)]);
  close.addEventListener("click", () => closeRegionMenu(true));
  const n = r.strokeIds.length;
  const canConvert = support === "canvas" && n > 0;
  const title = canConvert ? "Turn this into" : name;
  const head = el("div", { class: "sheet-head" }, [el("h2", { text: title, attrs: { id: headId } }), close]);
  const parts: HTMLElement[] = [head];
  const said = r.state === "ink" ? (canConvert ? "" : n === 0 ? "No ink in it yet." : "Converting waits until Lära on your Mac answers.") : stateWords(r) + ".";
  if (said) parts.push(el("p", { class: "small muted sheet-state", text: said }));
  if (canConvert) {
    const want = sheetWant.get(r.id) ?? r.result?.kind ?? writingNow.convertKind ?? "latex";
    const pick = CONVERT_CHOICES.find((c) => c.want === want) ?? CONVERT_CHOICES[1]!;
    const list = el("ul", { class: "choice", attrs: { role: "radiogroup", "aria-label": "Kind" } });
    const radios: HTMLButtonElement[] = [];
    for (const c of CONVERT_CHOICES) {
      const on = c.want === pick.want;
      const b = el("button", { attrs: { type: "button", role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1", "data-want": c.want, "data-act": "want-" + c.want } }, [
        el("span", { class: "radio" }),
        el("span", { class: "t" }, [el("b", { text: c.label }), el("span", { text: c.note })]),
      ]);
      b.addEventListener("click", () => {
        sheetWant.set(r.id, c.want);
        fillRegionMenu(r.id);
        menuEl?.querySelector<HTMLButtonElement>('[data-want="' + c.want + '"]')?.focus();
      });
      // A radio group is one Tab stop; the arrow keys move the choice.
      b.addEventListener("keydown", (e) => {
        const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;
        e.preventDefault();
        const at = radios.indexOf(b);
        radios[(at + step + radios.length) % radios.length]?.click();
      });
      radios.push(b);
      list.append(el("li", {}, [b]));
    }
    const busy = r.state === "converting";
    const noReader = pick.want !== "image" && reader !== null && !reader.ready;
    const go = el("button", { class: "btn primary lg wide", text: busy ? "Converting…" : pick.action, attrs: { type: "button", "data-act": "convert", "aria-describedby": "region-menu-goes" } });
    if (busy || noReader) go.setAttribute("aria-disabled", "true");
    go.addEventListener("click", () => {
      if (busy) return;
      // The reason is already written under the button; a screen reader hears it again.
      if (noReader) return announce(goesLine(pick.want, reader));
      // The focus waits on the dot, which opens the result's card once it is converted.
      closeRegionMenu(true);
      // The kind chosen is the Select bar's next one-tap convert, on every device.
      rememberKind(pick.want);
      void convert(r.id, pick.want);
      afterSelectAction();
    });
    // Where the picture goes, high: the model and what one read costs, before converting; OpenRouter and the companies
    // behind a closed "Where it goes".
    const goes = routeApart(goesLine(pick.want, reader));
    const lines = reader?.ready && readerPrice !== null ? sheetLines(pick.want, readerPrice) : null;
    const said = lines === null ? [el("p", { class: "goes", text: goes.head, attrs: { id: "region-menu-goes" } })] : [el("p", { class: "goes price", text: lines.price, attrs: { id: "region-menu-price" } }), el("p", { class: "goes", text: lines.goes, attrs: { id: "region-menu-goes" } })];
    if (lines !== null) go.setAttribute("aria-describedby", "region-menu-price region-menu-goes");
    parts.push(list, go, ...said, ...(goes.route !== null ? [routeDetails(goes.route)] : []));
  }
  // The tutor is reached from here too, so a section not converted yet still says calmly what to do first; then
  // Remove, in red, as on the card. Rows with an icon each, as the card's list.
  const ask = cardRow("ask", "Ask about this", "ask", { "aria-label": "Ask the tutor about " + name });
  ask.firstElementChild!.addEventListener("click", () => {
    closeRegionMenu(false);
    openNoteTutor(r.id);
  });
  const remove = cardRow("trash", n === 0 ? "Remove" : "Remove the section", "remove", { "aria-label": "Remove " + name + (n === 0 ? "" : ", keeping its ink") });
  remove.firstElementChild!.classList.add("danger");
  remove.firstElementChild!.addEventListener("click", () => void removeWithUndo(r.id));
  parts.push(el("ul", { class: "card-acts sheet-foot" }, [ask, remove]));
  menuEl.replaceChildren(...parts);
  if (focusedAct) menuEl.querySelector<HTMLButtonElement>('[data-act="' + focusedAct + '"]')?.focus();
}

// ---- result cards ------------------------------------------------------------------------------

/** Where a converted section's card goes: over or beside the ink as its show choice says; only its head, beside, while the ink shows alone. */
function cardPlace(r: Region, mode: ShowMode): "over" | "beside" | null {
  return resultPlace(r, mode) ?? (r.state === "converted" && r.result ? "beside" : null);
}

/** Which of what this device keeps by section id is this page's, so it can go with the page (purged-notes.ts). */
function noteSections(): void {
  if (purgedForGood) return;
  const mine = notedSections(localGet(sectionsKey(page)), regions.keys(), [showModes, handChoices, asRead]);
  localSet(sectionsKey(page), mine.length > 0 ? JSON.stringify(mine) : null);
}

/**
 * How a converted section is shown, kept on the region for every device (canvas.region.set with
 * show): through the outbox like any change to it, and on this device at once.
 */
function setShow(id: string, m: ShowMode, focusAct: string): void {
  const r = regions.get(id);
  if (!r) return;
  const name = nameOf(r);
  showModes = { ...showModes, [id]: m };
  localSet(SHOW_KEY, JSON.stringify(showModes));
  noteSections();
  const next = { ...r, show: m };
  regions.set(id, next);
  void putRegion(next);
  renderOverlay();
  // The pressed control keeps the focus; the view stays where it is (the card is on the screen, card-layout.ts wideCardSpot).
  paintFrameSwitch();
  if (!frameSwitch.hidden) frameSwitch.querySelector<HTMLButtonElement>('[data-act="' + focusAct + '"]')?.focus({ preventScroll: true });
  else cards.get(id)?.el.querySelector<HTMLButtonElement>('[data-act="' + focusAct + '"]')?.focus({ preventScroll: true });
  announce(name + ": " + (m === "ink" ? "your ink." : m === "result" ? "the result in place of your ink." : m === "hand" ? "written in your hand." : "your ink and the result side by side."));
}

function knowHand(): void {
  if (handStored !== null) return;
  handStored = false;
  void myHand()
    .catch(() => null)
    .then((h) => {
      if (h === null) return;
      handStored = true;
      renderOverlay();
    });
}

/** The frame's one view switch, in the order the person meets them: Typed · My ink · Both · In my hand. */
const VIEW_ORDER: readonly ShowMode[] = ["result", "ink", "both", "hand"];

/** The views a converted section offers, in that order: ink only while it is kept, "In my hand" once a hand is stored. */
function viewsOf(r: Region): ShowMode[] {
  const mode = showOf(r);
  const offered = showChoices(r).filter((m) => (m === "ink" || m === "both" ? r.inkRemoved === undefined : m === "hand" ? handStored === true || mode === "hand" : true));
  return VIEW_ORDER.filter((m) => offered.includes(m));
}

/**
 * The compact switch on a converted section's frame (Typed · My ink · Both · In my hand): it shows with the frame, when
 * the section is picked by a tap (a finger's, or the Pencil's in Select), selected alone, or its card is open. One
 * more tap shows it another way. Just above the frame's top left, or under the frame when there is no room above.
 */
const frameSwitch = el("div", { class: "seg view-seg frame-switch", attrs: { role: "group", id: "frame-switch" } });
frameSwitch.hidden = true;
/** The section whose frame shows the switch, or null. */
function switchFor(): Region | null {
  const one = selSections.size === 1 && selected.size === 0 ? [...selSections][0]! : null;
  const id = chosenSection ?? one ?? cardFor;
  const r = id === null ? undefined : regions.get(id);
  return r !== undefined && r.state === "converted" && r.result !== undefined && r.conflict === undefined && viewsOf(r).length > 1 ? r : null;
}
function paintFrameSwitch(): void {
  const r = switchFor();
  if (r === null) {
    if (!frameSwitch.hidden && frameSwitch.contains(document.activeElement)) canvasEl.focus();
    frameSwitch.hidden = true;
    delete frameSwitch.dataset.region;
    return;
  }
  const mode = showOf(r);
  const kind = r.result!.kind;
  const sig = r.id + "|" + mode + "|" + viewsOf(r).join(",") + "|" + kind;
  frameSwitch.dataset.region = r.id;
  if (frameSwitch.dataset.sig !== sig) {
    frameSwitch.dataset.sig = sig;
    frameSwitch.setAttribute("aria-label", "Show " + nameOf(r) + " as");
    frameSwitch.replaceChildren(
      ...viewsOf(r).map((m) => {
        const on = mode === m;
        const b = el("button", { text: viewWord(m, kind), attrs: { type: "button", "aria-pressed": String(on), "data-act": "show-" + m } });
        // Each is a toggle (aria-pressed): pressed again, the view goes back to the typed result.
        b.addEventListener("click", () => {
          if (!on) setShow(r.id, m, "show-" + m);
          else if (m !== "result") setShow(r.id, "result", "show-result");
        });
        return b;
      }),
    );
  }
  if (!frameSwitch.isConnected) overlay.append(frameSwitch);
  frameSwitch.hidden = false;
  placeFrameSwitch();
}
/** Where the frame's switch is, in the overlay's pixels (from its placed transform). */
function frameSwitchBox(): Box | null {
  const m = /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(frameSwitch.style.transform);
  if (m === null) return null;
  return { x: Number(m[1]), y: Number(m[2]), w: frameSwitch.offsetWidth, h: frameSwitch.offsetHeight };
}
function placeFrameSwitch(): void {
  const id = frameSwitch.dataset.region;
  const r = id === undefined ? undefined : regions.get(id);
  if (frameSwitch.hidden || r === undefined) return;
  const { width, height } = size();
  const sec = screenBox(r);
  const w = frameSwitch.offsetWidth || 240;
  const h = frameSwitch.offsetHeight || 44;
  // Above the frame, clear of its dot at the top right; under it when the top of the screen is too near.
  // Above, its right edge stops short of the dot (just outside the frame's top right), so both can be pressed; where
  // that leaves no room (a narrow section, the top of the screen), it goes under the frame.
  const above = sec.y - h - 10;
  const dotLeft = sec.x + sec.w - DOT_IN;
  const xAbove = Math.min(sec.x, dotLeft - 8 - w);
  // Above only while it stays over its own section (a little overhang at most): hung far to the left it reads as
  // belonging to nothing.
  const fitsAbove = above >= 8 && xAbove >= 8 && xAbove >= sec.x - 24;
  const y = fitsAbove ? above : Math.min(height - h - 8, sec.y + sec.h + 18);
  const x = clampN(fitsAbove ? xAbove : sec.x, 8, Math.max(8, width - w - 8));
  frameSwitch.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
}
function viewWord(m: ShowMode, kind: RegionResult["kind"]): string {
  if (m === "result") return kind === "image" ? "Picture" : kind === "graph" ? "Diagram" : "Typed";
  return m === "ink" ? "My ink" : m === "both" ? "Both" : "In my hand";
}

/** The card's actions whose one-line hint has been used up (pressed once): kept on this device. */
const CARD_HINTS_KEY = "lara-card-hints-used";
const hintsUsed = (): string[] => {
  const v = safeJson(localGet(CARD_HINTS_KEY));
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
};
/** The one-line hint under "Ask about this" or "Explain this to me", until that action is first used; null after. */
function cardHint(act: "ask" | "explain", region: string, words: string): HTMLElement | null {
  if (hintsUsed().includes(act)) return null;
  return el("span", { class: "small muted card-hint", text: words, attrs: { id: "hint-" + act + "-" + region } });
}
function hintUsed(act: "ask" | "explain"): void {
  const now = hintsUsed();
  if (!now.includes(act)) localSet(CARD_HINTS_KEY, JSON.stringify([...now, act]));
}

/** One row of the card's plain list: an icon and a word, 44 points high; a link when it leads to another page. */
function cardRow(icon: IconName, words: string, act: string, attrs: Record<string, string> = {}, href?: string, note?: HTMLElement): HTMLElement {
  const body = [canvasIcon(icon, true), el("span", { class: "t" }, [el("span", { text: words }), ...(note ? [note] : [])])];
  const b = href === undefined ? el("button", { class: "card-act", attrs: { type: "button", "data-act": act, ...attrs } }, body) : el("a", { class: "card-act", attrs: { href, "data-act": act, ...attrs } }, body);
  return el("li", {}, [b]);
}

/**
 * A converted section as one card, high first: one switch for how it shows (Typed · My ink · Both · In my hand), the
 * one line that sums it up with the one primary action (Check my steps for lines, Check again for Lean, else Edit),
 * the one line of who read it and what it cost (the route behind a closed "Where it goes"), then a plain list: Edit
 * (when it is not the primary), Ask about this, Explain this to me, Convert again, Keep this ink, and Remove in red.
 */
function resultCard(r: Region): { card: HTMLElement; plate: HTMLElement | null } {
  const name = nameOf(r);
  const mode = showOf(r);
  const card = el("section", { class: "result canvas-card", attrs: { id: "card-" + r.id, "aria-label": name, "data-region": r.id, "data-show": mode } });
  const res = r.result;
  if (!res) return { card, plate: null };
  knowHand();
  // Changed on two devices apart: both versions side by side, one choice; nothing else until it is made.
  if (r.conflict !== undefined) {
    card.append(conflictBox(r, r.conflict.versions));
    return { card, plate: null };
  }
  // How it shows (Typed · My ink · Both · In my hand) is the switch on its frame (frameSwitch), one tap from a tap on
  // the section: the card does not say it again.

  // The result is on the paper, in place of the ink or just under it, with no card round it; the card keeps only the controls, so nothing shows twice.
  let plate: HTMLElement | null = null;
  const steps = res.kind === "latex" ? stepsOf(r) : null;
  const body = el("div", { class: "result-body" });
  if (mode !== "ink") {
    const shown = plateKind(r, mode);
    plate = el("div", { class: "canvas-card result-plate" + (shown === "near" ? " near" : "") + (res.kind === "image" ? " picture" : ""), attrs: { role: "group", "aria-label": name + ", " + (mode === "hand" ? "in your hand" : "result"), "data-plate": r.id } }, [el("div", { class: "result-body plate-inner" })]);
    // Until the hand is found, and when none is stored, the typed text stands in place of the ink: never a blank.
    if (res.kind === "text" && mode === "hand") plate.firstElementChild!.append(el("p", { class: "text" }, inlineMathNodes(res.text ?? "", 16)));
    if (res.kind === "text" && mode === "hand") {
      card.classList.add("in-hand");
      body.append(
        handBox({
          id: r.id,
          name,
          text: res.text ?? "",
          asRead: r.strokeIds.length > 0 ? asRead[r.id] : undefined,
          choice: handChoices[r.id] ?? DEFAULT_HAND_CHOICE,
          hand: myHand(),
          pictureHost: plate.firstElementChild as HTMLElement,
          onChange: (choice) => {
            handChoices = { ...handChoices, [r.id]: choice };
            localSet(HAND_CHOICE_KEY, JSON.stringify(handChoices));
            noteSections();
          },
        }),
      );
    } else {
      switch (res.kind) {
        case "text":
          body.append(isTextBlock(r) ? textBlockContent(res.text ?? "", 16) : textWithDoubts(r, res.text ?? ""));
          break;
        case "latex": {
          const svg = steps ? null : res.latex !== undefined ? mathSvg({ latex: res.latex, em: 18 }) : null;
          body.append(steps ? stepsList(steps, 18) : (svg ?? el("pre", { text: res.latex ?? "" })));
          break;
        }
        case "lean":
          body.append(res.lean ? leanStatement(res.lean.statement) : el("pre", { text: res.latex ?? "" }));
          break;
        case "graph":
          body.append(res.graph ? graphSvg(res.graph) : el("p", { class: "meta", text: "The graph came back empty." }));
          break;
        case "image":
          body.append(pictureResult(r, name + ", your writing kept as a picture"));
          break;
      }
      const field = editableText(res);
      const doubts = res.doubts ?? [];
      const listed = res.kind === "text" ? doubtSegments(field ?? "", doubts).unplaced : doubts.map((_, i) => i);
      if (listed.length > 0) {
        const row = el("div", { class: "btns doubts", attrs: { role: "group", "aria-label": "Unsure parts" } });
        for (const i of listed) row.append(doubtButton(r, i, "Unsure: " + doubts[i]!.text));
        body.append(row);
      }
    }
    // The result goes on the paper; its unsure parts and the hand's sliders, being controls, stay in the card.
    const inner = plate.firstElementChild as HTMLElement;
    for (const child of [...body.children]) if (!(child.classList.contains("doubts") || child.classList.contains("hand-box"))) inner.append(child);
    if (body.children.length > 0) card.append(body);
  }

  // The one line that sums it up, and the one primary action.
  const field = editableText(res);
  const canEdit = field !== undefined && support === "canvas";
  let primary: HTMLButtonElement | null = null;
  // Showing only the ink, the result's actions wait: the card is its switch and its list.
  const checks = mode !== "ink" && support === "canvas" && canCheckSteps(r);
  if (checks) {
    const busy = checking.has(r.id);
    primary = el("button", { class: "btn primary", text: busy ? "Checking…" : steps ? "Check again" : "Check my steps", attrs: { type: "button", "data-act": "check-steps", "aria-disabled": String(busy), "aria-describedby": "steps-hint" } });
    primary.addEventListener("click", () => void checkSteps(r.id));
  } else if (mode !== "ink" && support === "canvas" && canCheckLean(r)) {
    // Lean did not check the statement (it was warming up, say): the one action is to ask it again.
    const busy = checking.has(r.id);
    primary = el("button", { class: "btn primary", text: busy ? "Checking…" : "Check again", attrs: { type: "button", "data-act": "check-lean", "aria-disabled": String(busy), "aria-label": busy ? "Checking " + name + " with Lean" : "Check " + name + " with Lean again" } });
    primary.addEventListener("click", () => void checkLean(r.id));
  } else if (canEdit && mode !== "ink") {
    primary = el("button", { class: "btn primary", text: "Edit", attrs: { type: "button", "data-act": "edit", "aria-label": "Edit " + name + "'s result" } });
    primary.addEventListener("click", () => openEditor(r, card, field ?? "", null));
  }
  const sum = mode === "ink" ? "" : steps ? stepsSummary(steps.check) : res.kind === "lean" && res.lean ? leanWords(res.lean, res.note) : "";
  // No summary, no empty line beside the action.
  if (primary || sum) card.append(el("div", { class: "result-foot" }, [...(sum ? [el("p", { class: "k", text: sum })] : []), ...(primary ? [primary] : [])]));

  // What Lean found, said once under the summary; a note the summary already says is not said again.
  const facts: HTMLElement[] = [];
  if (res.kind === "lean" && res.lean?.errors && res.lean.errors.length > 0) facts.push(el("ul", { class: "small errors" }, res.lean.errors.slice(0, 20).map((e) => el("li", { text: e }))));
  const settled = res.kind === "lean" && res.lean ? leanTruthBy(res.lean) : null;
  if (settled !== null) facts.push(el("p", { class: "small muted", text: settled }));
  if (res.note && !(res.kind === "lean" && res.lean && leanReason(res.note) !== null)) facts.push(el("p", { class: "small muted", text: res.note }));
  const why = shownWhy(mode, res.kind);
  if (why !== null) {
    // Said only once the person's hand is found: with none stored, the box above says so and the typed text shows.
    const line = el("p", { class: "small muted shown-why", text: why.line, attrs: { hidden: "" } });
    void myHand().then((h) => line.toggleAttribute("hidden", h === null));
    facts.push(line);
  }
  // Who read it and what it cost, once, in plain words; who served it and where the steps were checked behind "Where it goes".
  const routes: string[] = [];
  let readLine: string | null = null;
  if (r.strokeIds.length > 0 && res.kind !== "image" && (r.model !== undefined || reader?.ready)) {
    const now = routeApart("Read by " + (reader?.ready ? reader.name : "") + ".");
    const read = r.model !== undefined ? readByWords(r.model, r.via, r.cost) : { line: now.head, route: now.route };
    readLine = read.line;
    if (read.route !== null) routes.push(read.route);
  }
  if (res.kind === "image" && r.strokeIds.length > 0) readLine = "Kept as a picture. No model read it.";
  // The steps are checked on the Mac itself: said in the one line when no model is named, else with the route.
  if (steps && readLine === null) readLine = "Steps checked by the math service on your Mac.";
  else if (steps) routes.push("Steps are checked by the math service on your Mac. It says only whether each line follows.");
  if (readLine !== null) facts.push(el("p", { class: "small muted read-by", text: readLine }));
  if (routes.length > 0) facts.push(routeDetails(routes.join(" ")));
  if (facts.length > 0) card.append(el("div", { class: "card-facts" }, facts));

  // The rest, in one plain list.
  const rows: HTMLElement[] = [];
  if (canEdit && primary?.dataset.act !== "edit") {
    const e = cardRow("edit", "Edit", "edit", { "aria-label": "Edit " + name + "'s result" });
    e.firstElementChild!.addEventListener("click", () => openEditor(r, card, field ?? "", null));
    rows.push(e);
  }
  // Each says in one line what it does until it is first used (cardHint), then only its words.
  const askHint = cardHint("ask", r.id, "The tutor answers beside the page, from this section's text.");
  const ask = cardRow("ask", "Ask about this", "ask", { "aria-label": "Ask the tutor about " + name, ...(askHint ? { "aria-describedby": askHint.id } : {}) }, undefined, askHint ?? undefined);
  ask.firstElementChild!.addEventListener("click", () => {
    hintUsed("ask");
    openNoteTutor(r.id);
  });
  rows.push(ask);
  const note = sectionNote(r);
  if (note.kind === "text") {
    const explainHint = cardHint("explain", r.id, "Makes a short explainer of it, in Explainers.");
    const explain = cardRow("explain", "Explain this to me", "explain", { "aria-label": "Explain " + name + " to me", ...(explainHint ? { "aria-describedby": explainHint.id } : {}) }, makeHref({ note: { page, section: r.id, text: note.text } }), explainHint ?? undefined);
    explain.firstElementChild!.addEventListener("click", () => hintUsed("explain"));
    rows.push(explain);
  }
  const made = noteExplainers(explainerGraph, page, r.id);
  const count = explainersCount(made.length);
  // One opens at once; several are listed by title. A title's formulas are said in words in a name, never raw LaTeX.
  if (count !== null && made.length === 1) rows.push(cardRow("explain", count, "explainers", { "aria-label": count + ": " + spokenTitle(made[0]!.title) }, EXPLAINERS_PAGE + keptHash(made[0]!.id)));
  if (r.inkRemoved === undefined && r.strokeIds.length > 0) {
    const again = cardRow("again", "Convert again", "convert-again", { "aria-label": "Convert " + name + " again" });
    again.firstElementChild!.addEventListener("click", () => openRegionMenu(r.id));
    rows.push(again);
    // The original ink is kept for a time (Settings), then removed for good; "Keep this ink" keeps it.
    if (r.state === "converted") {
      const kept = r.keepInk === true;
      const keepNote = el("span", { class: "small muted", text: inkKeptLine(settings.ink.original ?? "30d", kept), attrs: { id: "ink-kept-" + r.id } });
      const keep = cardRow("keep", "Keep this ink", "keep-ink", { "aria-pressed": String(kept), "aria-describedby": "ink-kept-" + r.id }, undefined, keepNote);
      keep.firstElementChild!.addEventListener("click", () => {
        const next = { ...r, keepInk: !kept };
        regions.set(r.id, next);
        void putRegion(next);
        renderOverlay();
        cards.get(r.id)?.el.querySelector<HTMLButtonElement>('[data-act="keep-ink"]')?.focus({ preventScroll: true });
        announce(name + ": " + inkKeptLine(settings.ink.original ?? "30d", !kept));
      });
      rows.push(keep);
    }
  }
  const remove = cardRow("trash", r.strokeIds.length > 0 ? "Remove the section" : "Remove", "remove", { "aria-label": "Remove " + name + (r.strokeIds.length > 0 ? ", keeping its ink" : "") });
  remove.firstElementChild!.classList.add("danger");
  remove.firstElementChild!.addEventListener("click", () => void removeWithUndo(r.id));
  rows.push(remove);
  const list = el("ul", { class: "card-acts", attrs: { "aria-label": "More for " + name } }, rows);
  if (r.inkRemoved !== undefined) card.append(el("p", { class: "small muted ink-gone", text: inkRemovedLine(r.inkRemoved.days, r.inkRemoved.why) }));
  if (count !== null && made.length > 1) card.append(el("div", { class: "card-explainers" }, [el("p", { class: "small", text: count, attrs: { id: "explainers-of-" + r.id } }), el("ul", { class: "small", attrs: { "aria-labelledby": "explainers-of-" + r.id } }, made.slice(0, 8).map((x) => el("li", {}, [setInlineText(el("a", { attrs: { href: EXPLAINERS_PAGE + keptHash(x.id) } }), x.title, 15)])))]));
  card.append(list);
  return { card, plate };
}

/**
 * Removes a section, keeping its ink, with Undo for a while: Undo makes the section again over the same ink, with the
 * same result, as it was shown.
 */
async function removeWithUndo(id: string): Promise<void> {
  const r = regions.get(id);
  if (!r) return;
  const name = nameOf(r);
  closeCard(false);
  await removeRegion(id, false);
  if (regions.has(id)) return;
  const undo = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-remove" } });
  const timer = setTimeout(() => {
    if (undo.isConnected) hideAppletNote();
  }, DELETE_UNDO_MS);
  undo.addEventListener("click", async () => {
    clearTimeout(timer);
    undo.disabled = true;
    hideAppletNote();
    const made = await makeRegion({ rect: r.rect, ...(r.lasso ? { lasso: r.lasso } : {}) }, r.strokeIds, false);
    if (made === null) return say("The section was not brought back. Your ink is still on the page.");
    if (r.result) await saveResult(made.id, r.result);
    const mode = showModes[r.id];
    if (mode !== undefined) setShow(made.id, mode, "show-" + mode);
    announce(name + " is back.");
    handles.get(made.id)?.focus();
  });
  showAppletNote(name + " removed. Your ink stays.", [undo]);
  undo.focus();
}

/**
 * Two versions of one result, side by side, each with "Keep this one". Choosing writes one change: that version, as the
 * person's own (the writer names every version it saw as replaced, so the conflict ends everywhere).
 */
function conflictBox(r: Region, versions: readonly ResultVersion[]): HTMLElement {
  const name = nameOf(r);
  const lineId = "conflict-" + r.id;
  const list = el("ul", { class: "versions", attrs: { "aria-labelledby": lineId } });
  versions.forEach((v, i) => {
    const title = versionName(i, versions.length);
    const keep = el("button", { class: "btn", text: KEEP_THIS, attrs: { type: "button", "data-act": "keep-" + i, "aria-label": KEEP_THIS + ": " + title.toLowerCase() + " version of " + name } });
    keep.addEventListener("click", () => {
      const { conflict: _gone, ...rest } = r;
      regions.set(r.id, rest);
      void saveResult(r.id, v.result).then(() => {
        announce(name + ": kept the " + title.toLowerCase() + " version.");
        handles.get(r.id)?.focus();
      });
    });
    const shown = v.result.kind === "latex" && v.result.latex !== undefined ? (mathSvg({ latex: v.result.latex, em: 16 }) ?? el("pre", { text: v.result.latex })) : el("p", { class: "text", text: versionText(v.result) });
    list.append(el("li", { class: "version" }, [el("h3", { class: "k", text: title }), el("div", { class: "version-body" }, [shown]), keep]));
  });
  return el("div", { class: "conflict result-body" }, [el("p", { class: "small", text: CONFLICT_LINE, attrs: { id: lineId } }), list]);
}

function textWithDoubts(r: Region, text: string): HTMLElement {
  const p = el("p", { class: "text" });
  const { segments } = doubtSegments(text, r.result?.doubts ?? []);
  // Words as text and each formula drawn (a doubt never cuts one in two); the model's text is never set as HTML.
  for (const s of segments) p.append(...(s.doubt === undefined ? inlineMathNodes(s.text, 16) : [doubtButton(r, s.doubt, s.text)]));
  return p;
}

function doubtButton(r: Region, index: number, text: string): HTMLButtonElement {
  const b = el("button", { class: "doubt", attrs: { type: "button", "aria-label": "Unsure: " + (r.result?.doubts?.[index]?.text ?? text) + ". Fix it" } }, inlineMathNodes(text, 16));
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
  const typed = isTextBlock(r);
  if (typed && input instanceof HTMLTextAreaElement) form.append(el("div", { class: "row" }, [highlightButton(input)]), el("p", { class: "note", text: TYPED_MATH_NOTE }));
  // Any text section being edited takes speech too (Lära's listening, as Settings › Speech says): the words land at the caret.
  const spoken = typed || (r.result?.kind === "text" && doubt === null);
  let mic: SpeechButton | null = null;
  // Asked once, beside the editor: it never stops the save, and no answer sends no reason.
  const why = typed || r.strokeIds.length === 0 || !(r.result?.kind === "text" || r.result?.kind === "latex") ? null : reasonAsk(id);
  if (why) {
    form.append(why.element);
    input.addEventListener("input", () => why.show(input.value !== value));
  }
  const save = el("button", { text: "Save", attrs: { type: "submit" } });
  const cancel = el("button", { text: "Cancel", attrs: { type: "button" } });
  const saveRow = el("div", { class: "row" }, [save, cancel]);
  form.append(saveRow);
  if (spoken && input instanceof HTMLTextAreaElement) mic = mountSpeechButton(input, { before: save, after: saveRow, context: pageText });
  const done = (): void => {
    editing = null;
    mic?.dispose();
    form.remove();
    cards.delete(r.id);
    card.remove();
    renderOverlay();
    // Back to Edit in the card, still open; the dot when the card has gone.
    const again = cards.get(r.id)?.el;
    const back = again && !again.hidden ? again.querySelector<HTMLElement>('[data-act="edit"]') : null;
    (back ?? handles.get(r.id))?.focus();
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
    if (typed && input.value.trim() === "") return void removeRegion(r.id).then(done);
    void saveResult(r.id, next, why && asksWhy(now, now.result, next) ? why.reason() : null).then(done);
  });
  card.append(form);
  input.focus();
}

/** "Check my steps": the server splits the LaTeX into lines and asks the math service; the marks come back on the region. */
async function checkSteps(id: string): Promise<void> {
  const r = regions.get(id);
  if (!r || checking.has(id)) return;
  checking.add(id);
  renderOverlay();
  announce("Checking the steps of " + nameOf(r) + ".");
  const answer = await askingAbout(id, () => postJson(checkStepsPath(id), checkStepsBody(page)));
  checking.delete(id);
  const got = ok(answer) ? readCheckReply(answer.body) : null;
  if (!got) {
    renderOverlay();
    rereadCanvas(answer.status !== null);
    return say(ok(answer) ? "The check's answer could not be read." : canvasStepsFailure(answer.status, errorCode(answer.body)));
  }
  // Removed here while it was checked: no answer brings it back.
  if (!regions.has(id)) return renderOverlay();
  const region = parseRegionReply(answer.body) ?? regions.get(id);
  if (region) {
    regions.set(id, region);
    if (region.result?.latex !== undefined) checkedSteps.set(id, { latex: region.result.latex, steps: got.steps });
  }
  // The result shows the marks; a section showing only ink is turned to its result to show them.
  if (region && showOf(region) === "ink") showModes = { ...showModes, [id]: "both" };
  renderOverlay();
  announce(stepsAnnouncement(got.steps.check));
}

/** "Check again": Lean checks the region's statement again on the Mac; the region comes back with its new verdict. */
async function checkLean(id: string): Promise<void> {
  const r = regions.get(id);
  if (!r || checking.has(id)) return;
  checking.add(id);
  renderOverlay();
  announce("Asking Lean to check " + nameOf(r) + " again.");
  const answer = await askingAbout(id, () => postJson(checkLeanPath(id), checkStepsBody(page)));
  checking.delete(id);
  const region = ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (!region) {
    renderOverlay();
    rereadCanvas(answer.status !== null);
    if (ok(answer)) return say("Lean's answer could not be read.");
    return say(answer.status === null && inApplet() ? NEEDS_MAC : checkLeanFailure(answer.status, errorCode(answer.body)));
  }
  if (!regions.has(id)) return renderOverlay();
  regions.set(id, region);
  renderOverlay();
  const res = region.result;
  announce(res?.kind === "lean" && res.lean ? leanWords(res.lean, res.note) : "Checked.");
}

/** The marks to show on a LaTeX result: kept on the region, or from this session's check of the same LaTeX. */
function stepsOf(r: Region): CanvasSteps | null {
  const kept = keptSteps(r.result);
  if (kept) return kept;
  const mine = checkedSteps.get(r.id);
  return mine && mine.latex === r.result?.latex ? mine.steps : null;
}

async function saveResult(id: string, result: RegionResult, reason: CorrectionReason | null = null): Promise<void> {
  const before = regions.get(id);
  const d = device;
  if (d && before) {
    // Kept here at once and sent through the outbox, in order behind the section it belongs to.
    if (before.strokeIds.length > 0 && before.result?.kind === "text" && before.result.text !== undefined && before.result.text !== result.text) {
      asRead = rememberAsRead(asRead, id, before.result.text);
      localSet(AS_READ_KEY, JSON.stringify(asRead));
      noteSections();
    }
    regions.set(id, { ...before, result });
    renderOverlay();
    await d.queueCanvas({ method: "POST", path: resultPath(id), body: correctionBody(page, result, reason), key: "result:" + id + ":" + randomId() });
    const away = d.sender.failure !== null ? " It goes to your Mac when it answers again." : "";
    announce((reason === null ? "Saved." : "Saved, with your reason.") + away);
    return;
  }
  const answer = await postJson(resultPath(id), correctionBody(page, result, reason));
  const got = ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (got) {
    // The reader's first text stays on this device, so the hand can write it as it was written.
    if (before && before.strokeIds.length > 0 && before.result?.kind === "text" && before.result.text !== undefined && before.result.text !== result.text) {
      asRead = rememberAsRead(asRead, id, before.result.text);
      localSet(AS_READ_KEY, JSON.stringify(asRead));
      noteSections();
    }
    regions.set(id, got);
    renderOverlay();
    announce(reason === null ? "Saved." : "Saved, with your reason.");
  } else say("The correction was not saved. Try again.");
}

/** "Highlight": the words selected in the editor are marked, or unmarked when they already are. */
function highlightButton(input: HTMLTextAreaElement): HTMLButtonElement {
  const b = el("button", { text: "Highlight", attrs: { type: "button", "aria-describedby": "highlight-hint" } });
  // The press must not take the selection away from the text.
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    const { selectionStart: s, selectionEnd: e } = input;
    if (s === e) {
      input.focus();
      return announce("Select some words first, then press Highlight.");
    }
    const before = input.value;
    const next = toggleHighlight(before, s, e);
    input.value = next.text;
    input.focus();
    input.setSelectionRange(next.start, next.end);
    input.dispatchEvent(new Event("input"));
    announce(next.text.length > before.length ? "Highlighted." : "Highlight taken off.");
  });
  return b;
}

/** The editor of a new text block, where the text tool tapped; nothing is made until it is saved with words in it. */
let newText: { readonly at: { x: number; y: number }; readonly el: HTMLElement; readonly mic: SpeechButton } | null = null;

/** The converted text of this page, for spelling what is said (never a picture of the ink). */
function pageText(): string {
  const n = pageNote([...regions.values()]);
  return n.kind === "text" ? n.text : "";
}

function closeNewText(focusCanvas: boolean): void {
  newText?.mic.dispose();
  newText?.el.remove();
  newText = null;
  if (focusCanvas) canvasEl.focus();
}

/** Under a text box: how typed math is written, with what it becomes. */
const TYPED_MATH_NOTE = "To type math, put it between dollar signs: $x^2$ becomes x².";

function openTextAt(at: { x: number; y: number }): SpeechButton | undefined {
  if (!canKeepSections()) return void say("Text blocks need a newer Lära on your Mac.");
  closeNewText(false);
  closeRegionMenu(false);
  const input = el("textarea", { attrs: { id: "new-text", rows: "3", maxlength: "20000", autocomplete: "off" } });
  const save = el("button", { text: "Save", attrs: { type: "submit" } });
  const cancel = el("button", { text: "Cancel", attrs: { type: "button" } });
  const highlight = highlightButton(input);
  const row = el("div", { class: "row" }, [highlight, save, cancel]);
  const form = el("form", { class: "fix new-text", attrs: { "aria-label": "New text" } }, [
    el("label", { text: "Text", attrs: { for: "new-text" } }),
    input,
    row,
    el("p", { class: "note", text: TYPED_MATH_NOTE }),
  ]);
  const mic = mountSpeechButton(input, { before: highlight, after: row, context: pageText });
  cancel.addEventListener("click", () => closeNewText(true));
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeNewText(true);
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value;
    closeNewText(false);
    if (text.trim() === "") return canvasEl.focus();
    void (async () => {
      const r = await makeRegion({ rect: textBlockRect(at, view.scale) }, [], false);
      if (!r) return;
      await saveResult(r.id, textBlockResult(text));
      handles.get(r.id)?.focus();
      announce("Text added as " + nameOf(regions.get(r.id) ?? r) + ".");
    })();
  });
  overlay.append(form);
  newText = { at, el: form, mic };
  placeOverlay();
  input.focus();
  return mic;
}

/** A Lean statement that breaks only between its pieces (name, binders, claim), never inside one. */
function leanStatement(statement: string): HTMLElement {
  const p = el("p", { class: "lean-statement" });
  leanPieces(statement).forEach((piece, i) => {
    if (i > 0) p.append(" ");
    p.append(el("span", { text: piece }));
  });
  return p;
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
    // The arrowhead shows which way the edge goes.
    const head = document.createElementNS(NS, "path");
    head.setAttribute("d", e.head);
    head.setAttribute("class", "head");
    svg.append(path, head);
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

/** Sections and text blocks can be made: the server has the canvas, or is out of reach and the outbox holds them. */
function canKeepSections(): boolean {
  return support === "canvas" || (support === "unreachable" && device !== null);
}

/** The server's copy of a region, but the person's newest stroke list stays if more ink joined meanwhile. */
/** PUTs of each region still on their way, so only the newest answer is taken. */
const inFlight = new Map<string, number>();

function takeRegionReply(got: Region): void {
  // Removed here meanwhile; one this page never held (made on an earlier visit, sent only now) is shown.
  if (!regions.has(got.id) && canvasReads.touched(got.id)) return;
  const now = regions.get(got.id);
  regions.set(got.id, now && now.strokeIds.length > got.strokeIds.length ? { ...got, strokeIds: now.strokeIds } : got);
  renderOverlay();
}

/**
 * A region's shape and strokes to the server, through the outbox: it waits there while the server
 * is out of reach, behind the ink before it, and only the newest of one region goes.
 */
async function putRegion(r: Region): Promise<boolean> {
  const body = regionBody(page, { id: r.id, rect: r.rect, ...(r.lasso ? { lasso: r.lasso } : {}), ...(r.title !== undefined ? { title: r.title } : {}), strokeIds: r.strokeIds, ...(r.show !== undefined ? { show: r.show } : {}), ...(r.keepInk !== undefined ? { keepInk: r.keepInk } : {}) });
  const d = device;
  if (d) {
    unsaved.add(r.id);
    await d.queueCanvas({ method: "PUT", path: API_CANVAS_REGION, body, key: "region:" + r.id });
    return true;
  }
  unsaved.add(r.id);
  inFlight.set(r.id, (inFlight.get(r.id) ?? 0) + 1);
  const answer = await sendJson("PUT", API_CANVAS_REGION, body);
  const left = (inFlight.get(r.id) ?? 1) - 1;
  if (left > 0) inFlight.set(r.id, left);
  else inFlight.delete(r.id);
  // A newer PUT of this region is still on its way: this older answer must not undo it (a quick Show my ink, twice).
  if (left > 0) return ok(answer);
  unsaved.delete(r.id);
  const got = ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (got) {
    takeRegionReply(got);
    return true;
  }
  return false;
}

async function makeRegion(shape: { rect: Region["rect"]; lasso?: Region["lasso"] }, strokeIds: readonly string[], words: boolean): Promise<Region | null> {
  // Out of reach is not "strokes only": the section is kept here and waits in the outbox.
  if (!canKeepSections()) {
    say("Sections need a newer Lära on your Mac.");
    return null;
  }
  const now = Date.now();
  const r: Region = { id: randomId(), page, rect: shape.rect, ...(shape.lasso ? { lasso: shape.lasso } : {}), state: "ink", strokeIds, created: now, changed: now };
  regions.set(r.id, r);
  renderOverlay();
  if (!(await putRegion(r))) {
    regions.delete(r.id);
    renderOverlay();
    say("The section was not kept. Try again.");
    return null;
  }
  if (words) {
    // Marking a section opens its convert sheet at once.
    announce(nameOf(r) + " made around " + strokeIds.length + (strokeIds.length === 1 ? " stroke" : " strokes") + ". Its handle is at its top right.");
    if (regions.has(r.id)) openRegionMenu(r.id);
  }
  return regions.get(r.id) ?? r;
}

/**
 * New ink written inside a section that is still ink joins it, so a section can be marked first and
 * written in after. The strokes kept since the last idle time are joined together: each section
 * they joined is sent once, through the outbox, not once for every stroke.
 */
function joinRegions(strokes: readonly Stroke[]): void {
  for (const r of regions.values()) {
    if (r.state !== "ink") continue;
    const box = rectOfRegion(r);
    const have = new Set(r.strokeIds);
    const near = strokes.filter((s) => {
      if (have.has(s.meta.id)) return false;
      const b = strokesBox([s]);
      return b !== undefined && b.x <= box.maxX && b.x + b.w >= box.minX && b.y <= box.maxY && b.y + b.h >= box.minY;
    });
    if (near.length === 0) continue;
    const joined = strokesInShape(r, near);
    if (joined.length === 0) continue;
    const next = { ...r, strokeIds: [...r.strokeIds, ...joined] };
    regions.set(r.id, next);
    void putRegion(next);
  }
}

async function removeRegion(id: string, quiet = false): Promise<void> {
  const r = regions.get(id);
  if (!r) return;
  const name = nameOf(r);
  // A section removed on its own (an empty one when marking ends) leaves another's open sheet open.
  if (!quiet || menuFor === id) closeRegionMenu(false);
  const d = device;
  if (d) {
    // Through the outbox, so it is removed offline too; it takes the place of a change to it not sent yet.
    await d.queueCanvas({ method: "DELETE", path: regionDeletePath(id, page), key: "region:" + id });
  } else {
    const answer = await sendJson("DELETE", regionDeletePath(id, page));
    if (!ok(answer) && !(quiet && answer.status === 404)) return quiet ? undefined : say("The section was not removed. Try again.");
  }
  unsaved.delete(id);
  regions.delete(id);
  renderOverlay();
  if (quiet) return;
  canvasEl.focus();
  announce(name + " removed; its ink stays.");
}

// ---- empty sections go; Undo makes them again -------------------------------------------------------

/** A section made again by Undo has a new id (a removed id is not used again): the first id names the one there now. */
const sectionAlias = new Map<string, string>();

/**
 * Marked sections with nothing in them (section-objects.ts isEmptySection) are removed, as one step in the history:
 * when marking ends (has: the page's ink, known now), and when a page opens (only sections whose own list is empty).
 */
function dropEmptySections(has?: (id: string) => boolean): void {
  if (!canKeepSections()) return;
  const empty = [...regions.values()].filter((r) => !unsaved.has(r.id) && r.id !== menuFor && isEmptySection(r, has));
  if (empty.length === 0) return;
  board.do({ kind: "batch", ops: empty.map((r) => ({ kind: "section", before: sectionOf(r), after: null })) });
  for (const r of empty) void removeRegion(r.id, true);
}

/** Undo or redo of a section's removal (only of removals this page made: a section op never comes from elsewhere). */
function replaySections(op: Op): void {
  if (op.kind === "batch") return op.ops.forEach(replaySections);
  if (op.kind !== "section") return;
  if (op.after !== null && op.before === null) void remakeSection(op.after);
  else if (op.before !== null && op.after === null) {
    const id = sectionAlias.get(op.before.id) ?? op.before.id;
    if (regions.has(id)) void removeRegion(id, true);
  }
}

async function remakeSection(s: NonNullable<Extract<Op, { kind: "section" }>["after"]>): Promise<void> {
  const g = s.region;
  if (g.kind === "open") return;
  const pts = g.kind === "lasso" ? g.points : [{ x: g.rect.minX, y: g.rect.minY }, { x: g.rect.maxX, y: g.rect.maxY }];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const rect = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const made = await makeRegion({ rect, ...(g.kind === "lasso" ? { lasso: g.points.map((p) => [p.x, p.y] as const) } : {}) }, s.strokeIds, false);
  if (made) sectionAlias.set(s.id, made.id);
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

/**
 * The section drawn as a picture, small enough to send; null when it cannot be. For a reader: its
 * own strokes, dark ink on white, whatever the scheme, so the reader always gets the same picture.
 * Kept as a picture: everything inside the marked box, ink crossing its edge cut there, at twice
 * the screen's scale or more, on the page's paper in the colours shown (pictureOptions).
 */
async function rasterOf(r: Region, strokes: readonly Stroke[], want: Want): Promise<Awaited<ReturnType<typeof rasterise>> | null> {
  const get = (sid: string): Stroke | undefined => board.strokes.get(sid);
  try {
    for (const maxPixels of RASTER_TRIES) {
      const tried =
        want === "image"
          ? await rasterise({ ...sectionOf(r), strokeIds: pictureStrokes(r) }, get, { ...pictureOptions(strokes, rectOfRegion(r)), maxPixels }, makeSurface)
          : await rasterise(sectionOf(r), get, { scale: rasterScale(strokes), background: "#ffffff", ink: () => "#000000", maxPixels }, makeSurface);
      if (pngFits(tried.png.length)) return tried;
    }
  } catch {
    return null;
  }
  return null;
}

/** Every stroke with any part inside the marked box, in drawing order: a picture shows all of the box, not only the strokes that joined the section. */
function pictureStrokes(r: Region): string[] {
  const box = rectOfRegion(r);
  const ids = new Set<string>();
  // Another section's hidden ink is not in this one's picture: only what shows, and this section's own.
  const hidden = hiddenInk();
  for (const s of board.strokes.inRect(box)) if (!hidden.has(s.meta.id)) ids.add(s.meta.id);
  for (const id of r.strokeIds) if (board.strokes.has(id)) ids.add(id);
  return [...ids];
}

/**
 * A picture's look: no ground and the ink in its own colours, the whole box, at 2 pixels a unit or the strokes' own
 * finer scale. Nothing of this paper is baked in: it is shown on whatever paper the page has then (pictureResult).
 */
function pictureOptions(strokes: readonly Stroke[], box: Rect): Omit<Parameters<typeof rasterise>[2], "maxPixels"> {
  return { scale: Math.max(PICTURE_SCALE, rasterScale(strokes)), background: null, area: box, padding: 0, maxSide: PICTURE_MAX_SIDE };
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * A kept picture as the page shows it, following the paper now: while the section's own ink is kept, that ink drawn
 * again as clean vectors with no ground, each stroke in the colour the paper's rule gives it (paper.ts); once the ink
 * is gone, the stored picture with any ground of an older paper taken away and its colours shown the same way.
 */
function pictureResult(r: Region, alt: string): HTMLElement | SVGSVGElement {
  // Only the ink the paper no longer draws: a stroke still shown there (one crossing the box's edge) is not drawn twice.
  const hidden = hiddenInk();
  const own = r.strokeIds.filter((id) => board.strokes.get(id) !== undefined);
  const strokes = own.filter((id) => hidden.has(id)).map((id) => board.strokes.get(id)!);
  if (own.length > 0) {
    const { x, y, w, h } = r.rect;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "picture-ink");
    svg.setAttribute("viewBox", [x, y, Math.max(1, w), Math.max(1, h)].map((n) => n.toFixed(2)).join(" "));
    svg.setAttribute("width", Math.max(1, w).toFixed(1));
    svg.setAttribute("height", Math.max(1, h).toFixed(1));
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", alt);
    for (const s of strokes) {
      const p = document.createElementNS(SVG_NS, "path");
      const sp = pathOf(s);
      p.setAttribute("d", paths.get(s)?.d ?? "");
      p.setAttribute("fill", shown(s.meta.color));
      if (sp.opacity < 1) p.setAttribute("fill-opacity", String(sp.opacity));
      svg.append(p);
    }
    return svg;
  }
  if (!r.image) return el("p", { class: "meta", text: "Kept as a picture." });
  const img = pictureOf(r.image, alt);
  img.addEventListener("load", () => void freePicture(img), { once: true });
  return img;
}

/** A stored picture on today's paper: its ground (an older paper's colour) taken away, its ink shown by the paper's rule. */
async function freePicture(img: HTMLImageElement): Promise<void> {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w === 0 || h === 0 || w * h > 16_777_216) return;
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(img, 0, 0);
  let data: ImageData;
  try {
    data = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const hex = (q: Rgb): string => "#" + q.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  freeFromGround(data.data, groundOf(data.data, w, h), (q) => parseRgb(shown(hex(q))) ?? q);
  ctx.putImageData(data, 0, 0);
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", img.alt);
  c.style.width = img.getAttribute("width") + "px";
  c.style.height = img.getAttribute("height") + "px";
  c.setAttribute("width", String(w));
  c.setAttribute("height", String(h));
  if (img.isConnected) img.replaceWith(c);
}

async function convert(id: string, want: Want): Promise<void> {
  const r = regions.get(id);
  if (!r || r.state === "converting") return;
  lastWants.set(id, want);
  // Ink kept out of sight (converting again) is fetched for the picture, not loaded into the page.
  const strokes = await inkOfSection(r);
  // Inside Zephium with the Mac known to be away: read on this device when a connection is chosen, else one calm line and the ask is kept.
  if (inApplet() && macReachable() === false) return convertAway(id, want, r, strokes);
  if (strokes.length === 0) return say("This section holds no ink to convert.");
  const raster = await rasterOf(r, strokes, want);
  if (!raster) return say("This section could not be drawn as a picture small enough to send. Make it smaller.");
  const name = nameOf(r);
  regions.set(id, { ...r, state: "converting" });
  renderOverlay();
  announce("Converting " + name + ".");
  // The Mac converts only a section it holds, and a section just made goes through the outbox, behind the ink before it:
  // its write is answered first (inside ro the request itself syncs first, applet-api.ts).
  // Neither that write's answer nor a canvas read, which both say "ink" still, is taken for the section meanwhile (askingAbout).
  const answer = await askingAbout(id, async () => {
    if (device !== null && !(await device.canvasSent("region:" + id))) return null;
    // Removed meanwhile: nothing to convert.
    if (!regions.has(id)) return null;
    // A person who writes in all caps gets ordinary case back (handstil foldCapsFromInk, on the Mac).
    return postJson(convertPath(id), convertBody({ page, want, png: bytesToBase64(raster.png), width: raster.width, height: raster.height, allCaps: writingNow.allCaps }));
  });
  // Removed here while it was asked for: no answer brings it back.
  if (!regions.has(id)) return;
  if (answer === null) {
    regions.set(id, r);
    renderOverlay();
    rereadCanvas(false);
    return say(convertFailure(device?.sender.failure === "full" ? 507 : null, undefined));
  }
  const got = answer.status === 202 || ok(answer) ? parseRegionReply(answer.body) : undefined;
  if (!got) {
    regions.set(id, r);
    renderOverlay();
    if (answer.status === null && inApplet()) return convertAway(id, want, r, strokes);
    rereadCanvas(answer.status !== null);
    return say(convertFailure(answer.status, errorCode(answer.body)));
  }
  forgetWaiting(id);
  regions.set(id, got);
  renderOverlay();
  if (got.state === "converting") startPolling();
  else announce(name + ": " + stateWords(got) + ".");
}

/**
 * The Mac is away. With a chosen connection, the section is read on this device (device-convert.ts)
 * and its outcome is written into the host's log as the Mac would write it; a Lean reading waits for
 * the Mac's check. With none, the ask is kept for when the Mac is back and one calm line says how to
 * read with the Mac off.
 */
async function convertAway(id: string, want: Want, r: Region, strokes: readonly Stroke[]): Promise<void> {
  const applet = appletParts();
  const state = applet === null ? null : await deviceState(applet.host as unknown as DeviceHost);
  if (applet === null || state === null || state.kind !== "ready") {
    convertLater(id, want);
    if (state?.kind === "no-connections") say(NO_CONNECTION_LINE);
    else if (state?.kind === "not-chosen") say(CHOOSE_CONNECTION_LINE);
    return;
  }
  if (strokes.length === 0 && want !== "image") return say("This section holds no ink to convert.");
  const raster = await rasterOf(r, strokes, want);
  if (!raster) return say("This section could not be drawn as a picture small enough to send. Make it smaller.");
  const name = nameOf(r);
  regions.set(id, { ...r, state: "converting" });
  renderOverlay();
  announce("Converting " + name + " on this device.");
  const host = applet.host as unknown as DeviceHost;
  const model = deviceModel("read", { host, events: globalThis, connection: state.connection, settings: state.settings });
  // All caps: the reading in ordinary case, by the sizes of the ink's letters (handstil), here on the device.
  const capsHand = writingNow.allCaps ? await myHand().catch(() => null) : null;
  const foldText = writingNow.allCaps ? (text: string): string => foldCapsFromInk(text, strokes, capsHand ? { hand: capsHand } : {}) : undefined;
  let outcome: Awaited<ReturnType<typeof convertOnDevice>>;
  try {
    outcome = await askingAbout(id, () => convertOnDevice(
      { model, append: (kind, payload) => applet.board.append(kind, payload), putBlob: (bytes) => applet.host.blobs.put(bytes) },
      { page, region: id, want, png: raster.png, width: raster.width, height: raster.height, ...(foldText ? { foldText } : {}) },
    ));
  } catch {
    regions.set(id, r);
    renderOverlay();
    rereadCanvas(true);
    return say("The section could not be kept on this device. Try again.");
  }
  forgetWaiting(id);
  if (outcome.ok && outcome.result.kind === "lean") localSet(LEAN_WAITING_KEY, JSON.stringify(addLeanWaiting(readLeanWaiting(localGet(LEAN_WAITING_KEY)), { page, region: id })));
  await refreshCanvas();
}

/** The Mac is back: the Lean readings made on this device are checked by Lean there, once each. */
async function checkLeanWaiting(): Promise<void> {
  const waiting = readLeanWaiting(localGet(LEAN_WAITING_KEY));
  const here = waiting.filter((w) => w.page === page);
  if (here.length === 0) return;
  const applet = appletParts();
  // The Mac must hold the readings first.
  if (applet !== null && !(await syncRound(applet.host, SYNC_FIRST_MS))) return;
  let left = waiting.filter((w) => w.page !== page);
  for (const w of here) {
    const answer = await postJson(checkLeanPath(w.region), checkStepsBody(page));
    // Not reached: kept for the next time. Checked, gone or not a Lean region: done with it.
    if (answer.status === null || answer.status === 503) left = addLeanWaiting(left, w);
  }
  localSet(LEAN_WAITING_KEY, left.length > 0 ? JSON.stringify(left) : null);
  await refreshCanvas();
}

/** A picture of the board: its path in a browser; inside Zephium the host's blob, so it shows with the Mac off. */
function pictureOf(image: { blob: string; width: number; height: number }, alt: string): HTMLImageElement {
  const img = el("img", { attrs: { alt, width: String(image.width), height: String(image.height) } });
  if (!inApplet()) img.src = blobPath(image.blob);
  else
    void mediaSrc(blobPath(image.blob)).then((src) => {
      if (src === null) return;
      img.addEventListener("load", () => URL.revokeObjectURL(src), { once: true });
      img.src = src;
    });
  return img;
}

// ---- inside Zephium: conversions asked for while the Mac was away --------------------------------

interface Waiting {
  readonly page: string;
  readonly region: string;
  readonly want: Want;
}

function readWaiting(): Waiting[] {
  try {
    const v = JSON.parse(localGet(WAITING_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((w): w is Waiting => typeof w === "object" && w !== null && typeof w.page === "string" && typeof w.region === "string" && typeof w.want === "string") : [];
  } catch {
    return [];
  }
}

function writeWaiting(list: readonly Waiting[]): void {
  localSet(WAITING_KEY, list.length > 0 ? JSON.stringify(list) : null);
}

function forgetWaiting(id: string): void {
  const list = readWaiting();
  if (list.some((w) => w.page === page && w.region === id)) writeWaiting(list.filter((w) => !(w.page === page && w.region === id)));
  if (offered === id) hideAppletNote();
}

/**
 * The Mac is away: the section stays as it is, the line says so once, and the ask is remembered.
 * When the Mac is back the page offers it again; it is never sent without the person asking.
 */
function convertLater(id: string, want: Want): void {
  const list = readWaiting().filter((w) => !(w.page === page && w.region === id));
  writeWaiting([...list, { page, region: id, want }]);
  say(NEEDS_MAC);
}

const appletNote = el("p", { class: "float-bar toast", attrs: { id: "applet-note", role: "status" } });
appletNote.hidden = true;
message.after(appletNote);
/** The region the note now offers to convert, or null. */
let offered: string | null = null;

function showAppletNote(text: string, actions: readonly HTMLButtonElement[] = []): void {
  appletNote.replaceChildren(el("span", { text }), ...actions);
  appletNote.hidden = false;
}

function hideAppletNote(): void {
  appletNote.hidden = true;
  appletNote.replaceChildren();
  offered = null;
}

/** The Mac answers again: the first section asked for on this page is offered, with a button. */
function offerWaiting(): void {
  if (macReachable() !== true || offered !== null) return;
  const mine = readWaiting().filter((w) => w.page === page);
  const live = mine.filter((w) => {
    const r = regions.get(w.region);
    return r !== undefined && (r.state === "ink" || r.state === "failed");
  });
  // Sections gone or converted meanwhile are not asked about again.
  if (live.length !== mine.length) writeWaiting(readWaiting().filter((w) => w.page !== page || live.includes(w)));
  const next = live[0];
  if (!next) return;
  const r = regions.get(next.region)!;
  offered = next.region;
  const go = el("button", { class: "btn", text: "Convert now", attrs: { type: "button" } });
  const later = el("button", { class: "btn quiet", text: "Not now", attrs: { type: "button" } });
  go.addEventListener("click", () => {
    hideAppletNote();
    void convert(next.region, next.want);
  });
  later.addEventListener("click", () => {
    forgetWaiting(next.region);
    hideAppletNote();
    canvasEl.focus();
  });
  showAppletNote("Your Mac is back. You asked to convert " + nameOf(r) + ".", [go, later]);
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
    // Inside Zephium the result comes by the log: a round pulls it, then the board is read again.
    const applet = appletParts();
    if (applet !== null && (await syncRound(applet.host, SYNC_FIRST_MS))) await applet.board.refresh().catch(() => 0);
    await refreshCanvas();
    if (stillConverting(regions.values())) {
      pollAttempt += 1;
      schedulePoll();
    }
  }, pollDelay(pollAttempt));
}

/**
 * Reads the canvas again: new results, an agent's portals. Each finished conversion is said once, together. An answer
 * can come late: out of order with another read's, or after a section made, changed or removed here since it was asked
 * for was already acknowledged. Then the page's own word stands for that section, and the canvas is read once more:
 * at once, or while the person writes on, when they rest (rereads.ts).
 */
const canvasRereads = new Rereads({ read: readCanvas, wait: () => pageRest.wait() });
const refreshCanvas = (): Promise<void> => canvasRereads.read();

/**
 * A change of a section the Mac did not take, or a convert or a check that failed: a canvas read meanwhile left the
 * section as the page showed it, and another device may have changed or deleted it. With the Mac away it is read once
 * it is back.
 */
function rereadCanvas(reached: boolean): void {
  if (reached) void canvasRereads.again();
  else canvasRereads.owe();
}

async function readCanvas(): Promise<ReadCame> {
  const asked = canvasReads.ask();
  const answer = await getJson(canvasPath(page));
  const c = ok(answer) ? parseCanvas(answer.body, page) : undefined;
  if (purgedForGood) return "taken";
  if (!c) return "unanswered";
  const before = new Map(regions);
  const took = takeCanvas(asked, c);
  if (took === null) return "taken";
  const changed = stateChanges(before, [...regions.values()]);
  // A new reading by the reader is the new "as written".
  for (const r of changed) if (r.state === "converted" && r.id in asRead) asRead = forgetAsRead(asRead, r.id);
  if (changed.length > 0) {
    localSet(AS_READ_KEY, Object.keys(asRead).length > 0 ? JSON.stringify(asRead) : null);
    noteSections();
  }
  // A selected section that is gone (deleted, or a copy undone) leaves the selection too.
  if ([...selSections].some((id) => !regions.has(id))) setSelection([...selected], [...selSections]);
  renderOverlay();
  if (changed.length > 0) announce(changed.map((r) => nameOf(r) + ": " + stateWords(r) + ".").join(" "));
  return took.again ? "overtaken" : "taken";
}

/** One canvas answer into what the page holds; null: a newer one was taken already. */
const takeCanvas = (asked: Asked, c: CanvasState): { readonly again: boolean } | null =>
  canvasReads.take(asked, [{ held: regions, answer: c.regions }, { held: portals, answer: c.portals }]);

/** "Convert everything in view": one section round the ink on screen, converted as the reader sees fit. */
async function convertView(): Promise<void> {
  const hidden = hiddenInk();
  const strokes = board.strokes.inRect(visibleRect(view, size())).filter((s) => !hidden.has(s.meta.id));
  const box = strokesBox(strokes, 8);
  if (!box || strokes.length === 0) return say("There is no ink on screen to convert.");
  if (reader !== null && !reader.ready) return say(goesLine("auto", reader));
  shell.close();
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
  if (support !== "canvas") return say("Portals need a newer Lära on your Mac.");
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
  if (!got) return say("The portal was not kept. Try again.");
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
        shell.close();
        follow(p);
      });
      const remove = el("button", { text: "Remove", attrs: { type: "button", "aria-label": "Remove " + portalWords(p) } });
      remove.addEventListener("click", async () => {
        const answer = await sendJson("DELETE", portalDeletePath(p.id, page));
        if (!ok(answer)) return say("The portal was not removed. Try again.");
        portals.delete(p.id);
        renderOverlay();
        must<HTMLElement>("#page-more > summary").focus();
        announce("Portal removed.");
      });
      go.className = "btn";
      remove.className = "btn quiet";
      return el("li", { class: "portal-row" }, [el("span", { class: "t", text: portalWords(p) }), go, remove]);
    }),
  );
  // No portals, no list: nothing is shown that leads nowhere.
  list.closest("section")?.toggleAttribute("hidden", here.length === 0);
}

// ---- selection -------------------------------------------------------------------------------------

const selectBar = must<HTMLElement>("#select-bar");
const selectCount = must<HTMLElement>("#select-count");
const selectSmooth = must<HTMLButtonElement>("#select-smooth");
const selectBack = must<HTMLButtonElement>("#select-back");
/** The bar's More, for one stroke: Smooth and Back to my ink; and whether it is open. */
const selectMore = must<HTMLButtonElement>("#select-more");
let selectMoreOpen = false;
const selectConvert = must<HTMLButtonElement>("#select-section");
/** Beside the primary, its chevron: "Other kinds" opens the sheet (Text, LaTeX, Lean, Graph, Picture, Let Lära choose). */
const selectKinds = must<HTMLButtonElement>("#select-kinds");

/**
 * An action taken in Select is done: the tool goes back to the one in hand before Select (the pen), unless Select was
 * picked twice to stay (convert-direct.ts toolAfterAction).
 */
function afterSelectAction(): void {
  const next = toolAfterAction({ tool, stay: selectStay, before: beforeSelect });
  if (next !== tool) setTool(next);
}

/** The kind the person chose in the sheet, kept with the writing settings for every device and section. */
function rememberKind(want: Want): void {
  if (writingNow.convertKind === want) return;
  keepWriting({ ...writingStore.now(), convertKind: want }, { said: () => undefined });
}

/** A box dragged with Select over nothing: it offers Type here and Guides (selectArea, below). */
let selectArea: { x: number; y: number; w: number; h: number } | null = null;

function selectionBox(): { x: number; y: number; w: number; h: number } | undefined {
  if (selected.size === 0 && selSections.size === 0) return selectArea ?? undefined;
  const ink = strokesBox([...selected].map((id) => board.strokes.get(id)).filter((s): s is Stroke => s !== undefined), 6);
  const boxes = [...selSections].map((id) => regions.get(id)?.rect).filter((r): r is Region["rect"] => r !== undefined);
  if (ink) boxes.push(ink);
  if (boxes.length === 0) return undefined;
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  return { x: minX, y: minY, w: Math.max(...boxes.map((b) => b.x + b.w)) - minX, h: Math.max(...boxes.map((b) => b.y + b.h)) - minY };
}

/**
 * The selection: loose strokes the lasso took, and sections it took whole (a converted section is one object: its
 * result, its frame and its hidden ink). Hidden ink is never in it on its own.
 */
function setSelection(ids: readonly string[], sections: readonly string[] = []): void {
  const had = selected.size + selSections.size;
  const hidden = hiddenInk();
  selected = new Set(ids.filter((id) => board.strokes.has(id) && !hidden.has(id)));
  selSections = new Set(sections.filter((id) => regions.has(id)));
  const n = selected.size;
  const m = selSections.size;
  selectArea = null;
  // More closes with the selection (a smoothed stroke, selected anew, keeps it open for Back to my ink).
  if (n + m === 0) selectMoreOpen = false;
  paintSelectBar();
  if (n + m !== had) announce(n + m === 0 ? "Selection cleared." : selectCount.textContent + ". Drag inside the box, or use the arrow keys, to move.");
  // The selection is drawn on the marks layer only; the paper does not change, but the outlines of its sections do.
  if (m > 0 || had > 0) {
    paintHandles();
    redraw();
  } else redrawMarks();
}

/** Ids of strokes that some section holds: moving one of them is a move of the page's agent engine, so the section follows its ink. */
function heldInk(): Set<string> {
  const out = new Set<string>();
  for (const r of regions.values()) for (const id of r.strokeIds) out.add(id);
  return out;
}

/** A move of the selection still on its way to the Mac (or this device's engine): another waits for it. */
let movingTurn = false;

function moveSelection(dx: number, dy: number): void {
  if ((selected.size === 0 && selSections.size === 0) || (dx === 0 && dy === 0) || movingTurn) return;
  const plan = movePlan({ sections: [...selSections], strokes: [...selected] }, heldInk());
  if (plan.via === "page") {
    const { op, ids } = moveOp(placedStrokes(board, selected), dx, dy, randomId);
    board.do(op);
    setSelection(ids);
    return;
  }
  // Sections with their hidden ink, and loose strokes, by the same delta: one turn, one undo (ordna's move).
  const keep = [...selSections];
  const words = "Moved " + selectionWords(selSections.size, selected.size).replace(/ selected$/u, "") + ".";
  movingTurn = true;
  // Until the turn is written, what moves rides on the marks layer at its new place.
  dragOffset = { dx, dy };
  markSelection();
  overlayDirty = true;
  void (agentUi?.move(plan.refs, dx, dy, words) ?? Promise.resolve(false)).finally(() => {
    movingTurn = false;
    dragOffset = null;
    overlayDirty = true;
    // The moved ink has new ids: the sections stay selected, the loose strokes are let go.
    setSelection([], keep);
    redraw();
  });
}

/** The selection's references for a turn: its sections and its loose strokes. */
const selectionRefs = (): string[] => [...[...selSections].map((id) => "section:" + id), ...[...selected].map((id) => "stroke:" + id)];

must<HTMLButtonElement>("#select-duplicate").addEventListener("click", () => {
  if (selSections.size === 0 || movingTurn || agentUi === null) return;
  const words = "Duplicated " + selectionWords(selSections.size, selected.size).replace(/ selected$/u, "") + ". Undo takes the copy away.";
  const before = new Set(regions.keys());
  // The copy clear of the original: below it by its own height and a gap of a few points on the screen at any zoom,
  // else to its right, and in view (duplicate-place.ts).
  const what = boxAround([...selSections].flatMap((id) => (regions.has(id) ? [regions.get(id)!.rect] : [])));
  if (what === null) return;
  const seen = visibleRect(view, size());
  // The select bar along the bottom covers the paper under it: the copy stays above it.
  const bar = must<HTMLElement>("#select-bar").getBoundingClientRect().height;
  const under = bar > 0 ? (bar + 16) / view.scale : 0;
  const { dx, dy } = duplicateMove(what, { x: seen.minX, y: seen.minY, w: seen.maxX - seen.minX, h: Math.max(0, seen.maxY - seen.minY - under) }, 24 / view.scale);
  movingTurn = true;
  void agentUi.pageTurn({ do: "duplicate", items: selectionRefs(), dx, dy }, words).then((kept) => {
    movingTurn = false;
    // The copies are the selection now: a drag moves them off the originals. Unless Select stays, the pen comes back.
    if (kept) setSelection([], [...regions.keys()].filter((id) => !before.has(id)));
    afterSelectAction();
    redraw();
  });
});

must<HTMLButtonElement>("#select-delete").addEventListener("click", () => {
  const n = selected.size;
  const secs = [...selSections];
  // Sections go where their ink is, as one turn: the section, its result and its ink, one undo, nothing loaded.
  if (secs.length > 0 && agentUi !== null && !movingTurn) {
    const words = selectionWords(secs.length, n).replace(/ selected$/u, "") + " deleted. Undo brings it back.";
    const refs = selectionRefs();
    movingTurn = true;
    setSelection([]);
    canvasEl.focus();
    afterSelectAction();
    void agentUi.pageTurn({ do: "remove", items: refs }, words).then(() => {
      movingTurn = false;
      redraw();
    });
    return;
  }
  // A section goes whole: its frame and result, and its ink (Undo brings the ink back).
  const ink = new Set(selected);
  for (const id of secs) for (const s of regions.get(id)?.strokeIds ?? []) if (board.strokes.has(s)) ink.add(s);
  if (ink.size > 0) board.do(board.removal(ink));
  setSelection([]);
  for (const id of secs) void removeRegion(id, true);
  canvasEl.focus();
  afterSelectAction();
  announce(secs.length > 0 ? selectionWords(secs.length, n).replace(/ selected$/u, "") + " deleted. Undo brings back the ink." : n + (n === 1 ? " stroke deleted." : " strokes deleted.") + " Undo brings it back.");
});
/** One selected stroke for another, in one undoable step, the new one left selected. */
function swapSelected(make: (s: Stroke) => Stroke | null, done: string, cannot: string): void {
  const id = [...selected][0];
  const one = selected.size === 1 && id !== undefined ? board.strokes.get(id) : undefined;
  const next = one ? make(one) : null;
  if (!one || !next) return announce(cannot);
  board.do(replaceOp(placedStrokes(board, [id!]), next));
  setSelection([next.meta.id]);
  announce(done);
}
selectSmooth.addEventListener("click", () => {
  swapSelected((s) => smoothed(s, randomId()), "Smoothed. Undo, or Back to my ink, brings back the stroke as written.", "This stroke cannot be smoothed: it is too short or too long.");
  if (!selectBack.hidden) selectBack.focus();
});
selectBack.addEventListener("click", () => {
  swapSelected(backToInk, "Back to your ink as written.", "This stroke is already as you wrote it.");
  selectSmooth.focus();
});
must<HTMLButtonElement>("#select-done").addEventListener("click", () => {
  setSelection([]);
  canvasEl.focus();
});
selectConvert.addEventListener("click", () => {
  if (selSections.size === 1 && selected.size === 0) {
    const id = [...selSections][0]!;
    setSelection([]);
    return openRegionMenu(id);
  }
  const box = selectionBox();
  const ids = [...selected];
  if (!box) return;
  // Straight to the kind last chosen; the first time ever (none chosen yet) the sheet opens to choose one.
  const direct = convertPrimary(writingNow.convertKind ?? null).direct;
  setSelection([]);
  if (direct === null) return void makeRegion({ rect: box }, ids, true);
  void makeRegion({ rect: box }, ids, false).then((r) => {
    if (r === null) return;
    void convert(r.id, direct);
    afterSelectAction();
  });
});
selectKinds.addEventListener("click", () => {
  const box = selectionBox();
  const ids = [...selected];
  if (!box || ids.length === 0) return;
  setSelection([]);
  void makeRegion({ rect: box }, ids, true);
});

// ---- ink: capture through linje, every change through the Board ---------------------------------

let eraseOps: Op[] = [];
let loading = false;
let inkMemoryOnly = false;
/** Set while a finished stroke goes on the Board: it is stamped, so the paper is not drawn again. */
let stamping = false;
/** New strokes waiting to join the sections they were written in; done in idle time, it may call the server. */
const joinQueue: Stroke[] = [];

/** The stroke as written goes on the Board whole: what is on screen this session is never thinned. */
function commitInk(stroke: Stroke, original: Stroke | undefined): void {
  stamping = true;
  try {
    if (original) {
      // Two steps, so Undo first gives back the ink as written, then takes it away.
      board.do({ kind: "add", strokes: [{ stroke: original }] });
      board.do({ kind: "batch", ops: [{ kind: "remove", strokes: placedStrokes(board, [original.meta.id]) }, { kind: "add", strokes: [{ stroke }] }] });
    } else board.do({ kind: "add", strokes: [{ stroke }] });
  } finally {
    stamping = false;
  }
  stamps.push(stroke);
  joinQueue.push(stroke);
  scheduleIdle();
}

function eraseAt(points: readonly { x: number; y: number }[]): void {
  // The eraser's own size, dragged in its panel (tool-sizes.ts), on the glass at this zoom.
  // The eraser's own size, in points on the glass (tool-sizes.ts), as a radius on the page at this zoom.
  const radius = eraserRadius(writingNow.toolSizes.eraser, view.scale);
  const mode = writingNow.eraserMode;
  // Read once per drag: walking every section's strokes on every move grew with the page.
  const hidden = (eraseHidden ??= hiddenInk());
  for (const p of eraseTrail(points, radius)) {
    const hits = board.strokes.hit(p, radius).filter((id) => !hidden.has(id));
    if (hits.length === 0) continue;
    const op = eraseOp(hits, p, radius, mode);
    if (op === null) continue;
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
      return "ink";
    case "eraser":
      return "erase";
    case "select":
      return insideSelection(first) ? "move" : "lasso";
    case "section":
      return "section";
    case "portal":
      return "portal";
    case "text":
      return "text";
  }
}

/** Takes the stroke's new readings as the pen profile keeps them; the outline gets those that are final, and the next frame draws the stroke. */
function feed(l: Live, samples: readonly Sample[]): void {
  if (!l.outline || !l.feel || l.clean) return;
  l.feel.take(samples);
  const fixed = l.feel.fixed;
  if (fixed.length > l.fed) {
    l.outline.push(fixed.slice(l.fed));
    l.fed = fixed.length;
  }
  l.moved = true;
}

function onPen(events: readonly PenEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case "start": {
        pageRest.edited();
        hoverAt = null;
        const first = ev.stroke.samples[0] ?? { x: 0, y: 0 };
        const kind = kindFor(tool, first);
        const m = ev.stroke.meta;
        const outline = kind === "ink" ? createLiveOutline(m.tool, { baseWidth: m.baseWidth, seed: m.seed, device: m.device }) : null;
        const feel = kind === "ink" ? createPenFeel(penNow, m.device) : null;
        const l: Live = { kind, stroke: ev.stroke, predicted: [], clean: null, outline, feel, fed: 0, moved: true, box: null, poly: null, opacity: 1, ...(kind === "move" ? { from: { x: first.x, y: first.y } } : {}) };
        live.set(ev.pointerId, l);
        feed(l, ev.stroke.samples);
        if (kind === "erase") {
          eraseOps = [];
          eraseHidden = null;
          eraseLast = null;
          eraseAt(ev.stroke.samples);
        }
        break;
      }
      case "point": {
        const l = live.get(ev.pointerId);
        if (!l) break;
        l.predicted = ev.predicted;
        if (l.kind === "ink") {
          feed(l, ev.stroke.samples);
          // A reading of the pen writing touches the live layer only: the marks stay as they are.
          continue;
        }
        else if (l.kind === "erase") eraseAt(ev.added);
        else if (l.kind === "move" && l.from) {
          const last = ev.added[ev.added.length - 1];
          if (last) {
            // The first move takes the selection off the paper, once; after that only the marks layer moves.
            if (dragOffset === null) markSelection();
            dragOffset = { dx: last.x - l.from.x, dy: last.y - l.from.y };
            // The selected sections' results ride with it.
            if (selSections.size > 0) overlayDirty = true;
          }
          marksDirty = true;
        }
        break;
      }
      case "snap":
      case "adjust": {
        const l = live.get(ev.pointerId);
        if (l) {
          l.clean = ev.stroke;
          liveDirty = true;
        }
        if (ev.type === "snap") announce(snapWords(ev.shape.kind));
        break;
      }
      case "end": {
        // A lift, or a cancel that keeps its ink as written: either way the ink stays.
        const l = live.get(ev.pointerId);
        live.delete(ev.pointerId);
        pageRest.edited();
        pageRest.look();
        if (hold?.pointerId === ev.pointerId) hold = null;
        liveDirty = true;
        // A stroke just written is the writing run's: the next one near it, soon, is writing too, and a hold on it waits longer before it cleans up.
        if (l?.kind === "ink") recentInk.note(ev.stroke, performance.now());
        if (l) finish(l, ev.stroke, ev.original);
        if (ev.reason === "orphaned" || ev.reason === "stale") releasePointer(ev.pointerId);
        break;
      }
      case "cancel": {
        const l = live.get(ev.pointerId);
        live.delete(ev.pointerId);
        pageRest.look();
        if (hold?.pointerId === ev.pointerId) hold = null;
        liveDirty = true;
        if (l?.kind === "erase" && eraseOps.length > 0) {
          // A cancelled eraser drag gives back what it took (a precise one, the strokes it cut too).
          board.apply(invert({ kind: "batch", ops: eraseOps }));
          eraseOps = [];
        }
        if (l?.kind === "erase") eraseHidden = null;
        if (l?.kind === "move" && dragOffset !== null) {
          dragOffset = null;
          markSelection();
        }
        if (ev.reason === "orphaned" || ev.reason === "stale") releasePointer(ev.pointerId);
        break;
      }
      case "hold-progress":
        hold = ev.fraction > 0 ? { pointerId: ev.pointerId, fraction: ev.fraction } : null;
        break;
      case "hover":
        hoverAt = { x: ev.hover.x, y: ev.hover.y };
        break;
      case "hover-end":
        hoverAt = null;
        break;
      case "snap-end":
        break;
    }
    marksDirty = true;
  }
  schedule();
  requestFrame();
}

function finish(l: Live, stroke: Stroke, original: Stroke | undefined): void {
  const pts = stroke.samples;
  switch (l.kind) {
    case "ink": {
      if (pts.length === 0) return;
      let kept = stroke;
      if (l.outline && l.feel && !l.clean && !original) {
        // The readings as kept (pen-feel.ts): the outline takes the last one, and finishes. It is the
        // outline the last frame drew, equal to strokePath of the kept stroke, so the stamp is the
        // very ink that was on screen and the lift changes no pixel.
        feed(l, pts);
        const last = l.feel.pending;
        if (last) l.outline.push([last]);
        // The stamp's path is built the way the live layer built its frames (from numbers, not text),
        // so no engine's reading of the text can move a pixel at the lift.
        const shape = l.outline.currentShape();
        const sp: StrokePath = l.outline.finish();
        kept = { ...stroke, samples: l.feel.all() };
        paths.set(kept, { d: sp.d, opacity: sp.opacity, path: polygonPath(shape.polygon) });
        // The live layer shows this very outline, alone: the stamp is a copy of its pixels.
        const alone = [...live.values()].every((o) => o === l || o.kind !== "ink");
        liftCopy = alone && l.poly !== null && l.box !== null && polygonChange(l.poly, shape.polygon) === null ? { stroke: kept, box: l.box } : null;
      }
      commitInk(kept, original);
      guides.inkWritten(kept);
      lastInk = strokesBox([kept]) ?? lastInk;
      return;
    }
    case "erase":
      if (eraseOps.length > 0) {
        board.record({ kind: "batch", ops: eraseOps });
        announce("Erased. Undo brings it back.");
      }
      eraseOps = [];
      eraseHidden = null;
      return;
    case "lasso": {
      // Only what shows is taken: a converted section's hidden ink never on its own; the lasso takes the section whole.
      const hidden = hiddenInk();
      const tap = { area: 64 / (view.scale * view.scale), radius: 12 / view.scale };
      const whole = [...regions.values()].filter((r) => r.state === "converted" && r.result !== undefined && !unsaved.has(r.id));
      const sections = sectionsInLasso(pts, whole, tap);
      const taken = new Set(sections.flatMap((id) => regions.get(id)?.strokeIds ?? []));
      const box = strokesBox([stroke]);
      const near = box ? board.strokes.inRect({ minX: box.x - 20, minY: box.y - 20, maxX: box.x + box.w + 20, maxY: box.y + box.h + 20 }).filter((s) => !hidden.has(s.meta.id) && !taken.has(s.meta.id)) : [];
      // A tap on a section takes the section, not a stroke beside it.
      const strokes = sections.length > 0 && (pts.length < 3 || (box !== undefined && box.w * box.h < tap.area)) ? [] : lassoSelect({ strokes: near, path: pts, tapArea: tap.area, tapRadius: tap.radius });
      setSelection(strokes, sections);
      // Over nothing, a box large enough is kept: it offers Type here and Guides.
      if (selected.size === 0 && selSections.size === 0 && box && Math.min(box.w, box.h) * view.scale >= 24) setSelectArea(box);
      return;
    }
    case "move": {
      const off = dragOffset;
      if (off) markSelection();
      dragOffset = null;
      // The move's own operation marks the tiles of the strokes it took away and put down.
      if (off) moveSelection(off.dx, off.dy);
      else overlayDirty = true;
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
      // A converted section's hidden ink stays its own: a new section around it takes only what shows.
      const hidden = hiddenInk();
      const near = board.strokes.inRect({ minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h }).filter((s) => !hidden.has(s.meta.id));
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
    case "text": {
      // A tap places a text block; a drag does nothing, so a slip does not open an editor.
      const first = pts[0];
      const box = strokesBox([stroke]);
      if (first && box && Math.max(box.w, box.h) * view.scale < 16) openTextAt({ x: first.x, y: first.y });
      return;
    }
  }
}

/** The stroke starting now is a finger's: cancelled, it is dropped (touch-rules.ts). */
let fingerStroke = false;
/** The strokes just written, for the writing run: a hold on a stroke written among them cleans it up only after a long hold (linje's run rule). */
const recentInk = createRecentStrokes();
const core = createCaptureCore({
  style: () => {
    const base = canvasStyle(tool, view.scale, snapOn, { color: inkPick.stroke, widthFactor: 1 });
    // The Pen writes as the pen profile says (tip, width), the same one training uses: nothing multiplies its width.
    const own = tool === "pen" ? { ...base, ...penStyle(penNow, 1, view.scale) } : base;
    return fingerStyle(own, fingerStroke);
  },
  context: recentInk,
  seed: Math.floor(performance.timeOrigin + performance.now()) >>> 0,
  // Fingers reach the core only when this page routes them there: to draw on a device with no
  // pen, or to shape a snapped line while the Pencil holds it.
  palm: CANVAS_PALM,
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
    onPen(core.tickAll(performance.now()));
  }, Math.max(0, at - performance.now()));
}

type SensorEvent = PointerEvent & { readonly altitudeAngle?: number; readonly azimuthAngle?: number; readonly getPredictedEvents?: () => PointerEvent[] };

/** One reading, in the surface's pixels by the cached origin, with its place on the glass for the hold check. */
function pointOf(e: SensorEvent): PointerPoint {
  const pen = e.pointerType === "pen";
  // On a turned page the reading is turned back with it: its place, and the way the pen leans.
  const at = sheet.onSheet(e.clientX, e.clientY);
  const a = sheet.angle();
  const tilt = pen ? tiltOnSheet(e.tiltX, e.tiltY, a) : null;
  return {
    x: at.x,
    y: at.y,
    screenX: e.clientX,
    screenY: e.clientY,
    timeStamp: e.timeStamp,
    pressure: e.pressure,
    ...(pen && tilt ? { tiltX: tilt.tiltX, tiltY: tilt.tiltY, twist: e.twist } : {}),
    ...(pen && typeof e.altitudeAngle === "number" ? { altitudeAngle: e.altitudeAngle } : {}),
    ...(pen && typeof e.azimuthAngle === "number" ? { azimuthAngle: azimuthOnSheet(e.azimuthAngle, a) } : {}),
  };
}

/** The event as linje's record, in canvas units. getCoalescedEvents is missing over plain http; then the move's own reading serves. */
function recordOf(e: SensorEvent, kind: PointerRecord["kind"]): PointerRecord {
  const coalesced = kind === "move" && typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
  const predicted = kind === "move" && typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : [];
  return canvasRecord(view, {
    ...pointOf(e),
    kind,
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    button: e.button,
    buttons: e.buttons,
    ...(coalesced.length > 0 ? { coalesced: coalesced.map(pointOf) } : {}),
    ...(predicted.length > 0 ? { predicted: predicted.map(pointOf) } : {}),
  });
}

// ---- pointers: route each one, then follow it --------------------------------------------------
//
// A pointer handler does arithmetic and hands the work on: no layout read, no JSON, no storage and
// no fetch here. Drawing waits for the next frame; keeping waits for idle time.

let routes = new Map<number, PointerRoute>();
const fingers = new Map<number, Finger>();
let gesture = NO_GESTURE;
let panTrail: PanSample[] = [];
let mousePan: { x: number; y: number } | null = null;
let spaceHeld = false;
const palm = new PalmGuard();
const taps = createTapRecogniser();
/** The touches on the glass, and where each was last, so a finger stroke can turn into a pinch without a jump. */
const touchIds = new Set<number>();
const lastTouch = new Map<number, { x: number; y: number }>();

function local(e: MouseEvent): { x: number; y: number } {
  return sheet.onSheet(e.clientX, e.clientY);
}

function markPen(time: number): void {
  palm.penSeen(time);
  if (penSeen) return;
  penSeen = true;
  void deviceKeep.set(PEN_SEEN_KEY, "1");
}

function startFinger(id: number, at: { x: number; y: number }, time: number): void {
  routes.set(id, "finger");
  fingers.set(id, { id, ...at });
  gesture = fingerDown(gesture, view, { id, ...at });
  panTrail = [{ t: time, ...at }];
}

/** Where the view was when the first finger of a possible tap landed: a tap puts it back, so it never pans or zooms. */
let tapView: View | null = null;
/** And the page's turn then: a tap never turns it either. */
let tapTurn = 0;
/** Two fingers moving the page (notebook-turn.ts): pan, zoom and turn in one gesture. */
let pinch: Pinch | null = null;
/** Each touch's place on the screen, for the pinch (on the stage, upright, whatever the page's turn). */
const touchClient = new Map<number, { x: number; y: number }>();

/** The sheet turned or changed size: the page keeps its place under the given stage point (the centre by default). */
function sheetChanged(before: Sheet, after: Sheet, at: { x: number; y: number } | undefined): void {
  canvasSize = { width: after.width, height: after.height };
  sizeDirty = true;
  // Upright to upright (a resized window) the view keeps its top left, as it always has.
  if (before.angle !== 0 || after.angle !== 0) setView(viewKeeping(view, before, after, sheet.stage(), at) as View);
  overlayDirty = true;
  if (menuEl !== null && menuFor !== null) {
    // The convert sheet stays upright on the screen while the page turns.
    const host = after.angle === 0 ? overlay : sheet.top;
    if (menuEl.parentElement !== host) host.append(menuEl);
  }
  requestFrame();
}

/** The two fingers on the glass, on the stage, or null. */
function pinchPoints(): { a: { x: number; y: number }; b: { x: number; y: number } } | null {
  if (fingers.size !== 2) return null;
  const [ia, ib] = [...fingers.keys()];
  const ca = touchClient.get(ia!);
  const cb = touchClient.get(ib!);
  if (!ca || !cb) return null;
  return { a: sheet.onStage(ca.x, ca.y), b: sheet.onStage(cb.x, cb.y) };
}

/**
 * Starts the two fingers' gesture from where both are before a move is taken in: started after one
 * finger's move, a plain drag would zoom and twist by that first step.
 */
function pinchFromHere(): void {
  if (pinch !== null) return;
  const p = pinchPoints();
  if (p) pinch = startPinch(p.a, p.b, view, sheet.sheet(), sheet.stage());
}

/** A two-finger move: the pinch's view and turn. True when it took the move. */
function pinchMove(): boolean {
  const p = pinchPoints();
  if (p === null) return false;
  const { a, b } = p;
  pinch ??= startPinch(a, b, view, sheet.sheet(), sheet.stage());
  const step = pinchStep(pinch, a, b, sheet.stage(), (s) => clampView({ ...view, scale: s }).scale);
  pinch = step.pinch;
  if (step.angle !== sheet.angle()) sheet.turn(step.angle);
  setView(step.view as View);
  return true;
}

/** The pinch ended: near upright the page stands upright, the turn is kept, and one finger left on the glass pans from here. */
function pinchEnd(): void {
  if (pinch === null) return;
  pinch = null;
  panTrail = [];
  const ids = [...fingers.keys()];
  const at = ids.length > 0 ? touchClient.get(ids[0]!) : undefined;
  const settled = settleAngle(sheet.angle());
  if (settled !== sheet.angle()) sheet.turn(settled, at ? sheet.onStage(at.x, at.y) : undefined);
  sheet.keep();
  gesture = NO_GESTURE;
  for (const id of ids) {
    const c = touchClient.get(id);
    if (c) gesture = fingerDown(gesture, view, { id, ...sheet.onSheet(c.x, c.y) });
  }
}
/** A tap just undid or redid: the lift that ended it starts no glide. */
let tapFired = false;

/**
 * Two-finger tap undoes, three-finger tap redoes, as in Procreate, with the Pencil in use too
 * (gestures.ts; a palm is never fed here). The Pencil's contacts are fed as well (penTap), so a
 * tap during or just after writing is void.
 */
function touchTap(e: PointerEvent, kind: "down" | "move" | "up" | "cancel"): void {
  if (kind === "down" && touchIds.size <= 1) {
    tapView = view;
    tapTurn = sheet.angle();
    tapFired = false;
  }
  const result = taps.handle({ kind, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, time: e.timeStamp });
  scheduleTapHold();
  if (kind !== "down" && kind !== "move") holdEnded();
  if (!result) return;
  tapDid(result);
}

/** Two or three fingers held still: undo or redo again and again until one lifts (gestures.ts). */
let tapHoldTimer: ReturnType<typeof setTimeout> | undefined;
/** Steps a hold has changed something, for its count and the one line a screen reader hears at its end. */
let holdSteps = 0;
let holdAction: "undo" | "redo" = "undo";
/** From a hold's first step until every finger has lifted, the fingers move nothing. */
let holdSpent = false;
function scheduleTapHold(): void {
  if (tapHoldTimer !== undefined) clearTimeout(tapHoldTimer);
  tapHoldTimer = undefined;
  const at = taps.nextDeadline();
  if (at === undefined) return;
  tapHoldTimer = setTimeout(() => {
    tapHoldTimer = undefined;
    const step = taps.tick(performance.now());
    // Nothing more to take back: the hold rests until a finger lifts.
    if (step === null || tapDid(step)) scheduleTapHold();
  }, Math.max(0, at - performance.now()));
}
function holdEnded(): void {
  if (taps.holding || holdSteps === 0) return;
  announce(holdWords(holdAction, holdSteps) + ".");
  holdSteps = 0;
}

/** What a hold took back or put again, counted: "Undid 8 steps". One step is the plain "Undone" or "Redone". */
function holdWords(action: "undo" | "redo", steps: number): string {
  if (steps <= 1) return action === "undo" ? "Undone" : "Redone";
  return (action === "undo" ? "Undid " : "Redid ") + steps + " steps";
}

/** A tap, or a hold's step: the view and turn go back to where the fingers found them, then undo or redo. Whether anything changed. */
function tapDid(result: TapResult): boolean {
  const hold = result.hold;
  if (hold !== undefined && hold > 1) {
    if (!holdSpent || !(result.action === "undo" ? undo(true) : redo(true))) return false;
    holdSteps++;
    tapToast(holdWords(result.action, holdSteps));
    return true;
  }
  // The two fingers may have nudged the view: it goes back to where it was, and no glide follows.
  stopMotion();
  pinch = null;
  if (sheet.angle() !== tapTurn) {
    sheet.turn(tapTurn);
    sheet.keep();
  }
  if (tapView !== null) setView(tapView);
  tapFired = true;
  if (hold !== undefined) {
    // The hold's first step: from now until the fingers lift they pan, zoom and turn nothing.
    holdSpent = true;
    holdAction = result.action;
    holdSteps = 0;
    if (!(result.action === "undo" ? undo : redo)(true)) return false;
    holdSteps = 1;
    tapToast(holdWords(result.action, holdSteps));
    return true;
  }
  // Silent when nothing changed; else a small status word, never a button.
  const did = (result.action === "undo" ? undo : redo)();
  if (did) tapToast(result.action === "undo" ? "Undone" : "Redone");
  return did;
}

/** The Pencil touching the glass, for the tap recogniser; its hover is not fed. */
function penTap(e: PointerEvent, kind: "down" | "move" | "up" | "cancel"): void {
  taps.handle({ kind, pointerId: e.pointerId, pointerType: "pen", x: e.clientX, y: e.clientY, time: e.timeStamp });
}

const tapNote = el("p", { class: "tap-toast", attrs: { id: "tap-toast", "aria-hidden": "true" } });
tapNote.hidden = true;
must<HTMLElement>("#app").append(tapNote);
const fingerHint = installFingerHint({
  canvas: canvasEl,
  host: must<HTMLElement>("#app"),
  fingerDraws: () => fingerDraws(fingerSetting),
  drawWithFinger: () => {
    fingerSetting = "on";
    void deviceKeep.set(FINGER_KEY, fingerSetting);
    paintMoreSettings();
    announce("One finger draws; two fingers move the page.");
  },
  // One thing claims the screen at a time: the hint waits while a sheet, a card, the menu or a toast is open.
  blocked: () => !hintMayShow({ sheet: menuFor !== null, card: cardFor !== null, menu: shell.isOpen, toast: !message.hidden || !appletNote.hidden }),
  phone: onPhone,
  keep: deviceKeep,
});
hintReady = true;
{
  const again = new MutationObserver(() => fingerHint.refresh());
  for (const id of ["message", "applet-note", "shell-menu"]) {
    const n = document.getElementById(id);
    if (n) again.observe(n, { attributes: true, attributeFilter: ["hidden"] });
  }
}
/** The host app's own controls over the page, when it says where they are (host-overlays.ts). */
const hostOverlays = watchHostOverlays(globalThis as unknown as Parameters<typeof watchHostOverlays>[0]);

/**
 * A press that begins on something that is not the paper never draws (touch-rules.ts, keep-out):
 * the host's controls; a status word or hint over the paper that takes no press, while it shows;
 * the frame of a guide box. Rects are read only for what shows, so a pen-down reads no layout at rest.
 */
function keptOut(e: PointerEvent): boolean {
  if (insideAny(e.clientX, e.clientY, hostOverlays.rects())) return true;
  const shown: KeepOutRect[] = [];
  const add = (el: HTMLElement): void => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) shown.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  };
  if (!tapNote.hidden) add(tapNote);
  if (fingerHint.showing()) add(fingerHint.el);
  if (insideAny(e.clientX, e.clientY, shown)) return true;
  const box = guides.box;
  return box !== null && nearOutline(toCanvas(view, local(e)), guideCorners(box), FRAME_BAND_PX / view.scale);
}
let tapNoteTimer: ReturnType<typeof setTimeout> | null = null;
/** How long the chip shows; canvas.css's fade is as long. */
const TAP_NOTE_MS = 1600;
/** "Undone" or "Redone" for a second and a half, long enough to read, a quiet chip at the top; a screen reader hears it from announce. */
function tapToast(words: string): void {
  tapNote.textContent = words;
  tapNote.hidden = false;
  tapNote.classList.remove("show");
  // Restart the fade (none with reduced motion: canvas.css).
  void tapNote.offsetWidth;
  tapNote.classList.add("show");
  if (tapNoteTimer !== null) clearTimeout(tapNoteTimer);
  tapNoteTimer = setTimeout(() => {
    tapNote.hidden = true;
    tapNote.classList.remove("show");
  }, TAP_NOTE_MS);
}

canvasEl.addEventListener("pointerdown", (e) => {
  // A press that puts away what was open does only that: no stroke, dot or pan, pen or finger.
  const closing = shell.isOpen || menuFor !== null || cardFor !== null;
  if (shell.isOpen) shell.close();
  // A tap on the paper, or the pen starting to write, puts away what a dot opened.
  closeRegionMenu(false);
  closeCard(false);
  stopMotion();
  if (closing) {
    if (e.pointerType === "pen") markPen(e.timeStamp);
    e.preventDefault();
    return;
  }
  const at = local(e);
  // A press on the paper takes the keyboard's focus off a section's handle, so its frame and handle go with the tap.
  if (document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("handle")) canvasEl.focus({ preventScroll: true });
  if (e.pointerType === "pen") {
    markPen(e.timeStamp);
    penTap(e, "down");
    // The hand resting to write: every finger on the glass is a palm from now until it lifts.
    for (const id of palm.penDown(e.pointerId)) if (routes.has(id) && routes.get(id) !== "core") routes.set(id, "palm");
    if ([...routes.values()].includes("finger")) routes = routesOnPenDown(routes);
    fingers.clear();
    gesture = NO_GESTURE;
    panTrail = [];
  }
  if (e.pointerType === "touch") {
    touchIds.add(e.pointerId);
    lastTouch.set(e.pointerId, at);
    touchClient.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (palm.touchDown(e.pointerId, e.timeStamp)) {
      // A finger shaping a snapped line is the one touch that may join the Pencil on the glass.
      const shaping = palm.penDownNow && [...live.values()].some((l) => l.clean !== null);
      if (!shaping) {
        routes.set(e.pointerId, "palm");
        return;
      }
    } else if (palmSized(e.width, e.height)) {
      // The side of a hand, by its size: a palm until it lifts, whatever the pen did.
      routes.set(e.pointerId, "palm");
      return;
    } else touchTap(e, "down");
  }
  // The agent takes a section, a text box or a neat drawing with the Select tool, and watches a finger for a long press.
  if (agentUi?.pointerDown(e, toCanvas(view, at))) return;
  const touches = [...routes.entries()].filter(([id, r]) => touchIds.has(id) && r !== "palm").length;
  const drawing = core.activeCount > 0;
  const seen = e.pointerType === "touch" ? touchPenSeen({ penSeen, fingerDraws: fingerDraws(fingerSetting), drawing, fingerDrawing: [...routes].some(([id, r]) => r === "core" && touchIds.has(id) && id !== e.pointerId) }) : penSeen;
  const route = routePointer({ pointerType: e.pointerType, penSeen: seen, panKey: spaceHeld || e.button === 1, drawing, fingers: touches });
  if (route === "ignore") return;
  try {
    canvasEl.setPointerCapture(e.pointerId);
  } catch {
    // The pointer may be gone already; up or cancel still ends it.
  }
  // Begun on something that is not the paper: never a mark, whatever the pointer or the setting.
  if ((route === "draw" || route === "constrain") && (keptOut(e) || pageGoneNow())) {
    e.preventDefault();
    return;
  }
  if (route === "draw" || route === "constrain") {
    routes.set(e.pointerId, "core");
    paintStamps.push(e.timeStamp);
    fingerStroke = e.pointerType === "touch";
    onPen(core.handleAll(recordOf(e, "down")));
    e.preventDefault();
    return;
  }
  if (e.pointerType === "mouse") {
    routes.set(e.pointerId, "mouse-pan");
    mousePan = at;
    return;
  }
  if (e.pointerType === "touch") {
    // While the pen is in use one finger alone waits: a hand resting long after a lift must not
    // throw the page. A second finger joins it, and the two pan and pinch.
    const others = [...routes.entries()].filter(([id, r]) => id !== e.pointerId && touchIds.has(id) && (r === "finger" || r === "held" || r === "core")).length;
    if (touchRole({ penInUse: palm.penInUse(e.timeStamp, penInUseS * 1000), oneFingerPans, palmSized: false, fingers: others }) === "held") {
      routes.set(e.pointerId, "held");
      return;
    }
    for (const [id, r] of [...routes]) {
      if (r !== "held") continue;
      const first = lastTouch.get(id);
      if (first) startFinger(id, first, e.timeStamp);
      else routes.delete(id);
    }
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
  const route = routes.get(e.pointerId);
  if (route === "palm") return;
  const at = local(e);
  if (e.pointerType === "touch") {
    if (route === "finger" && !holdSpent) pinchFromHere();
    lastTouch.set(e.pointerId, at);
    touchClient.set(e.pointerId, { x: e.clientX, y: e.clientY });
    touchTap(e, "move");
  }
  if (agentUi?.pointerMove(e, toCanvas(view, at))) return;
  if (route === "core" || (route === undefined && e.pointerType === "pen")) {
    if (e.pointerType === "pen") markPen(e.timeStamp);
    if (e.pointerType === "pen" && e.buttons !== 0) penTap(e, "move");
    if (route === "core" && paintStamps.length < 1000) paintStamps.push(e.timeStamp);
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
    // A hold to undo or redo: the fingers on the glass move nothing until all have lifted.
    if (holdSpent) return;
    if (pinchMove()) return;
    const step = fingerMove(gesture, { id: e.pointerId, ...at });
    gesture = step.gesture;
    setView(step.view);
    panTrail.push({ t: e.timeStamp, ...at });
    if (panTrail.length > 12) panTrail.shift();
  }
});

function endPointer(e: PointerEvent, cancelled: boolean): void {
  const route = routes.get(e.pointerId);
  routes.delete(e.pointerId);
  if (e.pointerType === "touch") {
    lastTouch.delete(e.pointerId);
    touchIds.delete(e.pointerId);
    if (route === "finger" && fingers.has(e.pointerId)) {
      fingers.delete(e.pointerId);
      pinchEnd();
      fingers.set(e.pointerId, { id: e.pointerId, ...local(e) });
    }
    touchClient.delete(e.pointerId);
    if (route !== "palm") touchTap(e, cancelled ? "cancel" : "up");
    palm.touchUp(e.pointerId);
    if (touchIds.size === 0) holdSpent = false;
  }
  if (e.pointerType === "pen") {
    palm.penUp(e.pointerId, e.timeStamp);
    penTap(e, cancelled ? "cancel" : "up");
  }
  if (agentUi?.pointerUp(e, cancelled)) return;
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
    if (fingers.size === 0 && tapFired) tapFired = false;
    else if (fingers.size === 0 && !cancelled) {
      inertia = startInertia(panTrail, reducedMotion());
      if (inertia) motion = requestAnimationFrame(animate);
    }
  }
}

/** A pointer whose stroke the core ended for it (a missed lift): it routes nothing more and holds no pen down. */
function releasePointer(id: number): void {
  if (routes.get(id) !== "core") return;
  routes.delete(id);
  palm.penUp(id, performance.now());
}

canvasEl.addEventListener("pointerup", (e) => endPointer(e, false));
// The capture lost with the stroke still open is a lift the page will never hear: the stroke ends
// there, its ink kept. After a normal lift the route is gone already and this does nothing.
canvasEl.addEventListener("lostpointercapture", (e) => {
  if (routes.get(e.pointerId) !== "core") return;
  onPen(core.orphan(e.pointerId));
  releasePointer(e.pointerId);
});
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
    const at = local(e);
    // A trackpad pinch arrives as a wheel with Control held.
    if (e.ctrlKey || e.metaKey) setView(zoomAbout(view, at, Math.exp(-e.deltaY * 0.01)));
    else setView(panBy(view, -e.deltaX, -e.deltaY));
  },
  { passive: false },
);

// ---- keys --------------------------------------------------------------------------------------------

/** Which way the history is being walked, while it is: an agent turn's mark takes its turn back or does it again. */
let replaying: "undo" | "redo" | null = null;
let markSeen: "none" | "live" | "dead" = "none";
function walk(dir: "undo" | "redo"): boolean {
  // A mark whose turn is already so (taken back in the agent's History) is passed over.
  for (;;) {
    replaying = dir;
    markSeen = "none";
    let did = false;
    try {
      did = dir === "undo" ? board.undo() : board.redo();
    } finally {
      replaying = null;
    }
    if (!did || (markSeen as string) !== "dead") return did;
  }
}
/** Whether anything changed. `quiet`: a hold's step, whose count is said once at its end. */
function undo(quiet = false): boolean {
  const did = walk("undo");
  if (did && !quiet) announce("Undone.");
  return did;
}
function redo(quiet = false): boolean {
  const did = walk("redo");
  if (did && !quiet) announce("Redone.");
  return did;
}

const inField = (t: EventTarget | null): boolean => t instanceof HTMLElement && t.closest("input, textarea, select, [contenteditable]") !== null;
const onCanvas = (t: EventTarget | null): boolean => t === canvasEl || t === document.body || t === null;

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    // The shell closes its panel on Escape first; that press is spent.
    if (e.defaultPrevented) return;
    const t = e.target instanceof Node ? e.target : null;
    const target = escapeTarget({
      chromeOpen: shell.isOpen,
      focusInChrome: t !== null && (menuButton.contains(t) || shell.panel.contains(t)),
      regionMenuOpen: menuFor !== null,
      cardOpen: cardFor !== null,
      keyRect: keyRect !== null,
      portalPending: pending !== null,
      selection: selected.size > 0 || selSections.size > 0,
    });
    if (target === "region-menu") return closeRegionMenu(true);
    if (target === "card") return closeCard(true);
    if (target === "chrome") return shell.close();
    if (target === "key-rect") {
      keyRect = null;
      redraw();
      announce("Section cancelled.");
      return;
    }
    if (target === "portal") return must<HTMLButtonElement>("#portal-cancel").click();
    if (target === "selection") return setSelection([]);
    if (guides.asking || guides.box) return guides.close(true);
    // A picked section is let go; the focus stays where it is.
    if (agentUi?.pickedSection() != null) return agentUi.unpick();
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
      const hidden = hiddenInk();
      const near = board.strokes.inRect({ minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h }).filter((s) => !hidden.has(s.meta.id));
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
  if (e.key === "Enter" && onCanvas(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey && tool === "select" && selected.size === 0 && selSections.size === 0) {
    // Select by keys: a box at the middle of the view, whose bar offers Type here and Guides (Tab reaches it).
    e.preventDefault();
    const c = viewCentre(view, size());
    const half = { w: 160 / view.scale, h: 90 / view.scale };
    setSelectArea({ x: c.x - half.w, y: c.y - half.h, w: 2 * half.w, h: 2 * half.h });
    return;
  }
  if (e.key === "Enter" && onCanvas(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey && (tool === "section" || tool === "portal" || tool === "text")) {
    e.preventDefault();
    if (tool === "portal") return void portalTap(viewCentre(view, size()));
    if (tool === "text") return openTextAt(viewCentre(view, size()));
    if (!canKeepSections()) return say("Sections need a newer Lära on your Mac.");
    keyRect = keyRectStart(view, size());
    redraw();
    announce("Marking a section at the centre of the view. Arrow keys change its size, Enter makes it, Escape cancels.");
    return;
  }
  if ((selected.size > 0 || selSections.size > 0) && onCanvas(e.target) && (e.key === "Delete" || e.key === "Backspace")) {
    e.preventDefault();
    return must<HTMLButtonElement>("#select-delete").click();
  }
  // Turning the page by keys: [ and ] (Shift: further), \ stands it upright.
  if (onCanvas(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const turned = turnKey(e.key, sheet.angle(), e.shiftKey);
    if (turned !== null) {
      e.preventDefault();
      sheet.turn(turned);
      sheet.keep();
      announce("The page is " + angleWords(turned) + ".");
      return;
    }
  }
  const action = keyAction(e);
  if (!action) return;
  if (action.kind === "undo" || action.kind === "redo") {
    e.preventDefault();
    return action.kind === "undo" ? undo() : redo();
  }
  if (!onCanvas(e.target)) return;
  e.preventDefault();
  if (action.kind === "pan" && (selected.size > 0 || selSections.size > 0)) {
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

const TOOL_NAMES: Readonly<Record<CanvasTool, string>> = { pen: "Pen", eraser: "Eraser", select: "Select", section: "Section", portal: "Portal", text: "Text" };
const TOOL_ICONS: Readonly<Record<CanvasTool, IconName>> = { pen: "pen", eraser: "eraser", select: "lasso", section: "section", portal: "portal", text: "text" };

function setTool(next: CanvasTool, words = true): void {
  const was = tool;
  if (next !== tool) previousTool = tool;
  if (next === "select" && was !== "select") beforeSelect = was;
  if (next !== "select") selectStay = false;
  tool = next;
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
  paintPillNames();
  if (tool !== "select") setSelection([]);
  if (tool !== "section" && keyRect) {
    keyRect = null;
    redraw();
  }
  if (words) announce(TOOL_NAMES[tool] + ".");
  // Marking on or off: the outlines and handles of sections not converted show only while marking.
  if ((was === "section") !== (tool === "section")) {
    paintHandles();
    redraw();
  }
  // Marking ends: a marked section with nothing in it goes (one step, undone by Undo).
  if (was === "section" && tool !== "section") dropEmptySections((id) => board.strokes.has(id));
}

globalThis.addEventListener(PENCIL_EVENT, (event) => {
  const detail = parsePencilDetail((event as CustomEvent<unknown>).detail);
  const action = detail === null ? null : pencilAction(detail);
  if (action === "eraser") setTool(tool === "eraser" ? previousTool : "eraser");
  else if (action === "previous") setTool(previousTool);
  else if (action === "palette") {
    if (shell.isOpen) shell.close();
    else shell.open();
  }
});
// ---- the menu: what the shell's panel holds for the notebook, and the tool pill -------------------------
//
// Zen is the default: the page is the paper and the ≡ button. The panel holds the tools ("Write
// with"), this notebook's pages and the "tools on the page" switch, and two closed rows: this page
// (convert all, portals, clear) and pen and paper (the rarer settings). The pill on the page,
// when switched on, holds the tools used while writing.

type SetPart = { readonly row: HTMLElement; readonly titleId: string; readonly noteId: string | null };

let setCount = 0;
/** A settings row: title (and a note) on the left, the control on the right; returns the ids the control is named by. */
function setRow(title: string, note: string | null, control: (titleId: string, noteId: string | null) => HTMLElement, labelFor = false): SetPart {
  const n = ++setCount;
  const titleId = "set-" + n;
  const noteId = note === null ? null : "set-" + n + "-note";
  const head = labelFor ? el("label", { attrs: { id: titleId } }, [el("b", { text: title })]) : el("b", { text: title, attrs: { id: titleId } });
  const t = el("span", { class: "t" }, [head, ...(note !== null && noteId !== null ? [el("span", { text: note, attrs: { id: noteId } })] : [])]);
  const c = control(titleId, noteId);
  const target = c.matches("select") ? c : c.querySelector("select");
  if (labelFor && head instanceof HTMLLabelElement && target?.id) head.htmlFor = target.id;
  return { row: el("div", { class: "set" }, [t, c]), titleId, noteId };
}

function switchButton(id: string, titleId: string, noteId: string | null): HTMLButtonElement {
  return el("button", { class: "switch", attrs: { type: "button", id, role: "switch", "aria-checked": "false", "aria-labelledby": titleId, ...(noteId ? { "aria-describedby": noteId } : {}) } });
}

function selectOf(id: string, options: readonly (readonly [string, string])[]): HTMLElement {
  const s = el("select", { class: "select", attrs: { id } });
  for (const [value, text] of options) s.append(el("option", { text, attrs: { value } }));
  return el("span", { class: "select-wrap" }, [s]);
}

function toolButton(t: CanvasTool, inPill: boolean): HTMLButtonElement {
  const b = inPill
    ? el("button", { class: "tool", attrs: { type: "button", "data-tool": t, "aria-pressed": String(tool === t), "aria-label": TOOL_NAMES[t] } }, [canvasIcon(TOOL_ICONS[t])])
    : t === "text" || t === "portal" || t === "section"
      ? el("button", { class: "btn", attrs: { type: "button", "data-tool": t, "aria-pressed": String(tool === t) } }, [canvasIcon(TOOL_ICONS[t], true), t === "section" ? "Mark to convert" : TOOL_NAMES[t]])
      : el("button", { class: "tool", attrs: { type: "button", "data-tool": t, "aria-pressed": String(tool === t) } }, [canvasIcon(TOOL_ICONS[t]), TOOL_NAMES[t]]);
  b.addEventListener("click", () => {
    if (b.getAttribute("aria-disabled") === "true") return say(t === "portal" && support === "unreachable" ? "Portals wait until Lära on your Mac answers." : "Sections, portals and text blocks need a newer Lära on your Mac.");
    // Select picked again while in hand stays in hand after each action, until another tool is picked.
    if (t === "select" && tool === "select") {
      selectStay = !selectStay;
      paintPillNames();
      announce(selectStay ? "Select stays on until you pick another tool." : "Select goes back to your pen after each action.");
    } else setTool(t);
    // A tool picked in the menu goes back to the page at once.
    if (!inPill) shell.close();
  });
  return b;
}

function undoRedo(kind: "undo" | "redo", inPill: boolean): HTMLButtonElement {
  const name = kind === "undo" ? "Undo" : "Redo";
  const keys = kind === "undo" ? "Meta+Z Control+Z" : "Meta+Shift+Z Control+Shift+Z";
  const b = inPill
    ? el("button", { class: "tool", attrs: { type: "button", "aria-label": name, "aria-keyshortcuts": keys } }, [canvasIcon(kind)])
    : el("button", { class: "btn", attrs: { type: "button", id: kind, "aria-keyshortcuts": keys } }, [canvasIcon(kind, true), name]);
  b.disabled = true;
  b.addEventListener("click", () => (kind === "undo" ? undo() : redo()));
  (kind === "undo" ? undoButtons : redoButtons).push(b);
  return b;
}

// Behind More, "Write with": the Pen, the Eraser, Select and Text only while the tools are not on the page (the pill
// holds them then: one control for one thing); then Portal, which the pill does not hold.
const toolGrid = el("div", { class: "tools", attrs: { role: "group", "aria-label": "Tool" } }, (["pen", "eraser", "select"] as const).map((t) => toolButton(t, false)));
/** Where a typed box opens from the pill's Text or Dictate: under the last ink written, when it is in view; else the middle of the view. */
const typeHere = (): { x: number; y: number } => typeSpot(lastInk, visibleRect(view, size()), viewCentre(view, size()), 16 / view.scale);
// "Dictate", on the menu's first level while the tools are off the page: a text box where the pen was, listening at once.
// With the tools on the page the pill's Text opens the same box, with its mic: two taps either way.
const dictateHere = el("button", { class: "btn", attrs: { type: "button", id: "dictate-here" } }, [micIcon(), "Dictate"]);
dictateHere.addEventListener("click", () => {
  shell.close();
  openTextAt(typeHere())?.start();
});
const menuText = toolButton("text", false);
const editRow = el("div", { class: "btns write-btns" }, [menuText, toolButton("portal", false)]);

function pickInk(id: string): void {
  inkPick = inkChoice(id);
  localSet(INK_KEY, inkPick.id === "ink" ? null : inkPick.id);
  // A colour is for writing: the eraser or a marking tool gives way to the pen.
  if (tool !== "pen") setTool("pen", false);
  paintPicks();
  announce(inkPick.label + " ink.");
}

// The ≡ menu's first level: "‹ Library" (the shell's), the page's name with its project's chip and the "All saved"
// line (the shell's top slot), the search (the shell's), then New page, Mark to convert, Undo and Redo, Paper, Agent
// and one closed More. Pages and projects are the Library's, not repeated here. Each row is an icon and a word, 44
// points high.
const newPage = el("button", { class: "btn", attrs: { type: "button", id: "page-new" } }, [canvasIcon("plus", true), "New page"]);
// The page's name heads the menu; pressing it renames the page.
const pageName = el("span", { class: "page-name-t" });
const renameButton = el("button", { class: "page-name", attrs: { type: "button", id: "page-rename", "aria-describedby": "page-name-hint" } }, [pageName, el("span", { class: "small muted", text: "Rename", attrs: { id: "page-name-hint" } })]);
const renameInput = el("input", { attrs: { id: "rename-input", type: "text", maxlength: "200", autocomplete: "off", "aria-label": "Page name" } });
const renameForm = el("form", { class: "field rename", attrs: { id: "rename-form" } }, [
  renameInput,
  el("button", { class: "btn primary", text: "Save", attrs: { type: "submit" } }),
  el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", id: "rename-cancel" } }),
]);
renameForm.hidden = true;
// Under the page's name, its project as a quiet chip that leads to that project in the Library (note-project.ts).
const noteProject = createNoteProject({ page, get: getJson, post: postJson });
const pageHead = el("div", { class: "page-head" }, [renameButton, renameForm, noteProject.chip]);

const toolsSwitch = setRow("Tools on the page", "Off: only the ≡ button shows", (t, n) => switchButton("tools-switch", t, n));

const canvasNote = el("p", { class: "small muted", attrs: { id: "canvas-note" } });
canvasNote.hidden = true;
const convertViewButton = el("button", { class: "btn", text: "Convert everything in view", attrs: { type: "button", id: "convert-view" } });
const clearButton = el("button", { class: "btn quiet danger", text: "Clear this page", attrs: { type: "button", id: "clear-page", "aria-expanded": "false", "aria-controls": "clear-ask" } });
// Deletes this page at once, with Undo (deletePage); it stays under Recently deleted until it is restored.
const deleteHereButton = el("button", { class: "btn quiet danger", text: "Delete this page", attrs: { type: "button", id: "page-delete-here" } });
const clearQuestionLine = el("p", { attrs: { id: "clear-question" } });
const clearAsk = el("div", { class: "note bad clear-ask", attrs: { id: "clear-ask", role: "group", "aria-labelledby": "clear-question" } }, [
  el("div", {}, [
    clearQuestionLine,
    el("div", { class: "btns" }, [
      el("button", { class: "btn danger", text: "Clear", attrs: { type: "button", id: "clear-yes" } }),
      el("button", { class: "btn", text: "Keep the ink", attrs: { type: "button", id: "clear-keep" } }),
    ]),
  ]),
]);
clearAsk.hidden = true;
const portalSection = el("section", { class: "portals", attrs: { "aria-labelledby": "portals-heading" } }, [
  el("h3", { class: "sect-h", text: "Portals from this page", attrs: { id: "portals-heading" } }),
  el("ul", { class: "rows", attrs: { id: "portal-list", "aria-labelledby": "portals-heading" } }),
]);
portalSection.hidden = true;
const pageMore = el("details", { class: "more", attrs: { id: "page-more" } }, [
  el("summary", {}, [el("span", { class: "t" }, [el("b", { text: "This page" })])]),
  el("div", { class: "body" }, [canvasNote, el("div", { class: "btns" }, [convertViewButton, clearButton, deleteHereButton]), clearAsk, portalSection]),
]);

// Paper, on the first level: this page's colour and ruling, and "Use for new pages".
const paperNote = el("span", { class: "muted small", attrs: { id: "paper-note" } });
const paperColours = el(
  "div",
  { class: "paper-colours", attrs: { role: "group", "aria-label": "Paper colour" } },
  PAPER_COLOURS.map((c) => {
    const swatch = el("i", { attrs: { "aria-hidden": "true" } });
    if (c.bg !== null) swatch.style.setProperty("--swatch", c.bg);
    const b = el("button", { class: "paper-colour", attrs: { type: "button", "data-paper-colour": c.id, "aria-pressed": "false" } }, [swatch, c.id === "auto" ? "Auto" : c.label.split(",")[0]!]);
    if (c.id === "auto") b.setAttribute("aria-label", "Auto: " + c.label.toLowerCase());
    else if (c.id === "black") b.setAttribute("aria-label", c.label);
    b.addEventListener("click", () => setPaper({ ...paperChoice, colour: c.id }, c.id === "auto" ? "Paper follows light and dark." : c.label.split(",")[0]! + " paper."));
    return b;
  }),
);
const paperStyles = el(
  "div",
  { class: "seg", attrs: { role: "group", "aria-label": "Ruling" } },
  (["plain", "lines", "grid", "dots"] as const).map((p) => {
    const b = el("button", { text: p.charAt(0).toUpperCase() + p.slice(1), attrs: { type: "button", "data-paper": p, "aria-pressed": "false" } });
    b.addEventListener("click", () => setPaper({ ...paperChoice, style: p }, p.charAt(0).toUpperCase() + p.slice(1) + "."));
    return b;
  }),
);
const paperForNewButton = el("button", { class: "btn quiet", text: "Use for new pages", attrs: { type: "button", id: "paper-for-new" } });
// What "Use for new pages" did, and the one quiet offer after it: "Only on this device", or "Use everywhere" for this device's own.
const paperSaid = el("p", { class: "small", attrs: { id: "paper-said", role: "status" } });
const paperOffer = el("button", { class: "btn quiet", attrs: { type: "button", id: "paper-offer" } });
paperOffer.hidden = true;
/** The synced paper before the last "Use for new pages", for "Only on this device" to put back on the other devices. */
let paperBefore: PaperChoice | null = null;
const paperDone = (words: string, offer: "only-here" | "everywhere" | null): void => {
  paperSaid.textContent = words;
  paperOffer.hidden = offer === null;
  if (offer !== null) {
    paperOffer.textContent = offer === "only-here" ? "Only on this device" : "Use everywhere";
    paperOffer.dataset.offer = offer;
  }
  paintPaper();
};
paperForNewButton.addEventListener("click", () => {
  const mine = paperChoice;
  // This device keeps its own: the change stays here.
  if (parsePaperChoice(deviceKeep.get(PAPER_NEW_KEY)) !== null) {
    void deviceKeep.set(PAPER_NEW_KEY, JSON.stringify(mine)).then((kept) => paperDone(kept ? "New pages on this device start on this paper." : "This device could not keep it. Try again.", "everywhere"));
    return;
  }
  paperBefore = settings.paper ?? null;
  // Kept at once on this device (saveSettings sets it before it asks the Mac), so the button says so at once.
  const saving = saveSettings({ paper: mine });
  paintPaper();
  void saving.then(() => paperDone(settingsSaves.reached ? "New pages start on this paper, on all your devices." : "New pages start on this paper.", settingsSaves.reached ? "only-here" : null));
});
paperOffer.addEventListener("click", () => {
  if (paperOffer.dataset.offer === "only-here") {
    void deviceKeep.set(PAPER_NEW_KEY, JSON.stringify(forNewPaper() ?? paperChoice)).then((kept) =>
      kept ? saveSettings({ paper: paperBefore }).then(() => paperDone("Kept on this device only. Your other devices keep the paper before.", "everywhere")) : paperDone("This device could not keep it. Try again.", null),
    );
    return;
  }
  const mine = parsePaperChoice(deviceKeep.get(PAPER_NEW_KEY));
  void deviceKeep.set(PAPER_NEW_KEY, null).then(() => {
    if (mine !== null) void saveSettings({ paper: mine }).then(() => paperDone("Saved for all your devices.", null));
  });
});
const paperMore = el("details", { class: "more", attrs: { id: "paper" } }, [
  el("summary", {}, [canvasIcon("paper"), el("span", { class: "t" }, [el("b", { text: "Paper" }), paperNote])]),
  el("div", { class: "body" }, [paperColours, paperStyles, el("div", { class: "btns" }, [paperForNewButton]), el("div", { class: "paper-said" }, [paperSaid, paperOffer])]),
]);

const measuresList = el("dl", { class: "dl", attrs: { id: "measures-list" } });
// Shown while Settings › Advanced › Show measures is on.
const measuresBox = el("section", { attrs: { id: "measures", "aria-label": "Measures" } }, [el("h3", { class: "sect-h", text: "Measures" }), measuresList]);
measuresBox.hidden = true;
// Fingers (finger-switches.ts, the same view as Settings › Pen and fingers), clean-up and the pen's detail: in the
// one "Pen and fingers" row (below), with the pen.
const fingerUi = mountFingerSwitches(
  {
    finger: () => fingerDraws(fingerSetting),
    setFinger: (on) => {
      fingerSetting = on ? "on" : "off";
      void deviceKeep.set(FINGER_KEY, fingerSetting);
    },
    oneFinger: () => oneFingerPans,
    setOneFinger: (on) => {
      oneFingerPans = on;
      localSet(ONE_FINGER_PAN_KEY, on ? "on" : null);
    },
  },
  announce,
);
const fingerSets = el("div", { class: "body sets finger-sets", attrs: { id: "settings", role: "group", "aria-label": "Fingers and ink" } }, [
  ...fingerUi.rows,
  setRow("Hold to clean up", "Hold the pen still at the end of a line or shape; writing is never changed", (t, n) => switchButton("snap-shapes", t, n)).row,
  // How finely the pen's readings are kept (canvas-keeper.ts): named apart from Storage's kept original ink.
  setRow("Pen detail", null, () => selectOf("ink-level", [["least", "Less"], ["default", "Default"], ["full", "Everything the pen gives"]]), true).row,
  measuresBox,
]);

// The agent on this page: one entry, a sheet beside the page that acts on it (Do) or explains it (Explain, the tutor).
const agentButton = el("button", { class: "btn", attrs: { type: "button", id: "agent-open" } }, [canvasIcon("agent", true), "Agent"]);
agentButton.addEventListener("click", () => {
  shell.close();
  showAgent(defaultAgentMode(agentUi?.hasSelection() ?? false), false);
});
const notebookMore = el("details", { class: "more", attrs: { id: "nb-more" } }, [
  el("summary", {}, [canvasIcon("more"), el("span", { class: "t" }, [el("b", { text: "More" })])]),
  el("div", { class: "body" }, [
    el("h3", { class: "sect-h", text: "Write with" }),
    toolGrid,
    editRow,
    el("ul", { class: "rows nb-rows" }, [el("li", {}, [toolsSwitch.row]), el("li", {}, [pageMore])]),
  ]),
]);
shell.top([pageHead]);
shell.tools(
  [
    el("ul", { class: "rows nb-rows first" }, [
      el("li", {}, [newPage]),
      el("li", { attrs: { "data-pill-off": "" } }, [toolButton("section", false)]),
      el("li", { attrs: { "data-pill-off": "" } }, [el("div", { class: "btns undo-row" }, [undoRedo("undo", false), undoRedo("redo", false)])]),
      el("li", { attrs: { "data-pill-off": "" } }, [dictateHere]),
      el("li", {}, [paperMore]),
      el("li", {}, [agentButton]),
      el("li", {}, [notebookMore]),
    ]),
  ],
);

/** This page's paper, kept on this device: drawn at once, the menu marked, the summary line said. */
function setPaper(next: PaperChoice, words: string): void {
  paperChoice = next;
  paperKind = next.style;
  localSet(paperKey(page), JSON.stringify(next));
  applyPaper();
  announce(words);
}

/** The paper's colour under everything (canvas.css reads --page-paper), the ink and ruling read again for it, and the menu marked. */
function applyPaper(): void {
  const bg = paperBg(paperChoice.colour);
  const root = document.documentElement;
  if (bg === null) {
    root.style.removeProperty("--page-paper");
    delete root.dataset.paperTone;
  } else {
    root.style.setProperty("--page-paper", bg);
    root.dataset.paperTone = isDark(bg) ? "dark" : "light";
  }
  readColours();
  // A typed result on this paper is in the page's ink as shown on it.
  if (bg === null) root.style.removeProperty("--paper-ink");
  else root.style.setProperty("--paper-ink", shown("currentColor"));
  paperDirty = true;
  overlayDirty = true;
  requestFrame();
  paintPaper();
}

function paintPaper(): void {
  for (const b of paperColours.querySelectorAll<HTMLElement>("[data-paper-colour]")) b.setAttribute("aria-pressed", String(b.dataset.paperColour === paperChoice.colour));
  for (const b of document.querySelectorAll<HTMLElement>("[data-paper]")) b.setAttribute("aria-pressed", String(b.dataset.paper === paperChoice.style));
  const colour = PAPER_COLOURS.find((c) => c.id === paperChoice.colour)!;
  paperNote.textContent = (colour.id === "auto" ? "Auto" : colour.label.split(",")[0]!) + ", " + paperChoice.style;
  const forNew = forNewPaper();
  const same = forNew !== null && forNew.colour === paperChoice.colour && forNew.style === paperChoice.style;
  paperForNewButton.textContent = same ? "New pages use this paper" : "Use for new pages";
  paperForNewButton.setAttribute("aria-disabled", String(same));
}

// The pill on the page: Pen, Eraser, Select and Text, then Undo and Redo; a tap on the Pen or the Eraser
// again opens its panel (tip, width, colour; size), and the grip moves the pill (pill-pops.ts, below). Text ("Aa")
// opens a typed box where the pen was, with its mic: two taps to dictate.
const pill = must<HTMLElement>("#toolpill");
const pillText = el("button", { class: "tool pill-text", attrs: { type: "button", id: "pill-text", "aria-label": "Text", "aria-describedby": "pill-text-help" } }, [el("span", { class: "aa", text: "Aa", attrs: { "aria-hidden": "true" } })]);
pillText.addEventListener("click", () => {
  if (tool === "select") setSelection([]);
  openTextAt(typeHere());
});
pill.append(
  ...(["pen", "eraser", "select"] as const).map((t) => toolButton(t, true)),
  pillText,
  el("p", { class: "sr", text: "Type here, where the pen was. Its box has a mic for Lära's listening.", attrs: { id: "pill-text-help" } }),
  el("span", { class: "sep", attrs: { "aria-hidden": "true" } }),
  undoRedo("undo", true),
  undoRedo("redo", true),
);
toolButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-tool]")];

/** Marks the picked colour and width everywhere they show. */
function paintPicks(): void {
  for (const b of document.querySelectorAll<HTMLElement>("[data-ink]")) if (b.tagName === "BUTTON") b.setAttribute("aria-pressed", String(b.dataset.ink === inkPick.id));
}

/** Zen (only the button) or the tools on the page too; kept by the server with the other settings. */
/** Set once the person turns the tools on the page on or off here: from then on their choice stands. */
const PILL_CHOSEN_KEY = "lara-toolpill-chosen";
let pageTools = settings.chrome.mode === "standard" || pillByDefault();
function applyMode(): void {
  pill.hidden = !pageTools;
  // With the tools on the page, the menu does not say them again: Mark to convert (the pill's Select, then
  // Convert…, does it), Undo and Redo, the Pen, Eraser and Select, and the Pen row (the pill's Pen panel reaches it).
  for (const n of document.querySelectorAll<HTMLElement>("[data-pill-off]")) n.hidden = pageTools;
  toolGrid.hidden = pageTools;
  // The pill's Text does what the menu's Text and Dictate do: the menu says neither again.
  menuText.hidden = pageTools;
  paintPenRow();
  if (!pill.hidden) requestAnimationFrame(() => placePill(keptPillAt(), false));
  must<HTMLElement>("#app").classList.toggle("pill-on", pageTools);
  toolsSwitch.row.querySelector("button")?.setAttribute("aria-checked", String(pageTools));
}
must<HTMLButtonElement>("#tools-switch").addEventListener("click", () => {
  pageTools = !pageTools;
  localSet(PILL_CHOSEN_KEY, "yes");
  applyMode();
  void saveSettings({ chrome: { mode: pageTools ? "standard" : "zen", corner: settings.chrome.corner } });
  announce(pageTools ? "The tools are on the page." : "Zen: only the menu button is on the page.");
});

// The shell keeps the button's corner on this device; the server keeps it too, for the next device.
const SIDE_CORNERS: Readonly<Record<string, "tl" | "bl" | "br">> = { left: "tl", "bottom-left": "bl", "bottom-right": "br" };
new MutationObserver(() => {
  const corner = SIDE_CORNERS[menuButton.dataset.side ?? ""] ?? "tr";
  if (corner !== settings.chrome.corner) void saveSettings({ chrome: { mode: settings.chrome.mode, corner } });
}).observe(menuButton, { attributes: true, attributeFilter: ["data-side"] });

// A focus or a find that scrolls the overlay to reach a card off the screen pans the canvas by as
// much instead, so the card comes into sight still beside its ink, and the overlay never drifts.
overlay.addEventListener("scroll", () => {
  const sx = overlay.scrollLeft;
  const sy = overlay.scrollTop;
  if (sx === 0 && sy === 0) return;
  overlay.scrollLeft = 0;
  overlay.scrollTop = 0;
  setView(panBy(view, -sx, -sy));
  placeOverlay();
});

addEventListener("resize", () => {
  measureCanvas();
  overlayDirty = true;
  paperDirty = true;
  requestFrame();
});
// The surface's place is read again only when something can have moved it.
addEventListener("scroll", measureCanvas, { capture: true, passive: true });
globalThis.visualViewport?.addEventListener("resize", measureCanvas);
globalThis.visualViewport?.addEventListener("scroll", measureCanvas);

// ---- settings ----------------------------------------------------------------------------------------

/** One of the finger and ink rows, found in its row (it joins the page with the Pen and fingers row, further down). */
function inSets<T extends HTMLElement>(sel: string): T {
  const e = fingerSets.querySelector<T>(sel);
  if (!e) throw new Error("lara-sida: the page has no " + sel);
  return e;
}
const levelSelect = inSets<HTMLSelectElement>("#ink-level");
const snapButton = inSets<HTMLButtonElement>("#snap-shapes");

function paintSettings(): void {
  paintMoreSettings();
  levelSelect.value = settings.ink.level;
  snapButton.setAttribute("aria-checked", String(snapOn));
}

const saveSettings = (patch: SettingsPatch): Promise<void> => settingsSaves.save(patch);

levelSelect.addEventListener("change", () => {
  const v = levelSelect.value;
  if (v === "least" || v === "default" || v === "full") void saveSettings({ ink: { level: v } });
});
snapButton.addEventListener("click", () => {
  snapOn = !snapOn;
  localSet(SNAP_KEY, snapSettingText(snapOn));
  paintSettings();
});

function paintMoreSettings(): void {
  fingerUi.paint();
  for (const b of document.querySelectorAll<HTMLElement>("[data-paper]")) b.setAttribute("aria-pressed", String(b.dataset.paper === paperKind));
}

// The expert choices are in Settings › Advanced: read again when they change there (another tab, or back from it).
addEventListener("storage", (e) => {
  if ((e as StorageEvent).key === PEN_IN_USE_KEY) penInUseS = parsePenInUse(localGet(PEN_IN_USE_KEY));
  if ((e as StorageEvent).key === MEASURES_KEY) {
    measuresOn = localGet(MEASURES_KEY) === "on";
    applyMeasures();
  }
});
clearButton.addEventListener("click", () => {
  const n = board.strokes.size;
  if (n === 0) return announce("This page has no ink to clear.");
  clearQuestionLine.textContent = clearQuestion(n);
  clearAsk.hidden = false;
  clearButton.setAttribute("aria-expanded", "true");
  must<HTMLButtonElement>("#clear-keep").focus();
});
const endClear = (): void => {
  clearAsk.hidden = true;
  clearButton.setAttribute("aria-expanded", "false");
  clearButton.focus();
};
must<HTMLButtonElement>("#clear-keep").addEventListener("click", endClear);
must<HTMLButtonElement>("#clear-yes").addEventListener("click", () => {
  const ids = board.strokes.all().map((s) => s.meta.id);
  setSelection([]);
  // One operation, so one Undo brings the whole page back.
  if (ids.length > 0) board.do(board.removal(ids));
  endClear();
  announce("Page cleared: " + ids.length + (ids.length === 1 ? " stroke" : " strokes") + ". Undo brings them back.");
});

// ---- measures: numbers for the person on the page, sent nowhere ---------------------------------

let measuresOn = localGet(MEASURES_KEY) === "on";
let measuresTimer: ReturnType<typeof setInterval> | null = null;
let measuresFrame = 0;

/** While the measures show, every frame is timed, so long frames can be counted. */
function timeFrames(now: number): void {
  measures.frame(now);
  measuresFrame = measuresOn ? requestAnimationFrame(timeFrames) : 0;
}

function paintMeasures(): void {
  const c = core.counters();
  const now = performance.now();
  measures.coalesced(now, c.coalescedSamples);
  const l = measures.latency();
  const ms = (v: number): string => (Number.isNaN(v) ? "none yet" : v.toFixed(1) + " ms");
  const rows: [string, string][] = [
    ["Strokes begun", String(c.begun)],
    ["Kept", String(c.ended + c.cancelledKept)],
    ["Cancelled, ink kept", String(c.cancelledKept)],
    ["Cleaned up into shapes", String(c.snapped)],
    ["Saved on this device", String(device?.counts.savedOnDevice ?? 0)],
    ["Could not keep", String(keeper.failed)],
    ["Lost lifts, ink kept", String(c.orphaned + c.stale)],
    ["Shape checks at a rest", String(c.shapeChecks)],
    ["Held on your Mac", String(device?.counts.acked ?? 0)],
    ["Waiting to send", String(device?.depth ?? 0)],
    ["Pen to screen, middle", ms(l.p50)],
    ["Pen to screen, slowest 1 in 100", ms(l.p99)],
    ["Frames over 16 ms, last 10 s", String(measures.longFrames(now))],
    ["Extra pen readings a second", measures.coalescedPerSecond(now).toFixed(0)],
    ["Last cancel", c.lastCancelReason === "" ? "none" : c.lastCancelReason],
    ["Ink kept out of sight, not loaded", heldWords()],
  ];
  measuresList.replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]));
}

function applyMeasures(): void {
  measuresBox.hidden = !measuresOn;
  if (measuresOn) {
    paintMeasures();
    measuresTimer ??= setInterval(paintMeasures, 1000);
    if (!measuresFrame) {
      measures.pause();
      measuresFrame = requestAnimationFrame(timeFrames);
    }
  } else {
    if (measuresTimer !== null) clearInterval(measuresTimer);
    measuresTimer = null;
    if (measuresFrame) cancelAnimationFrame(measuresFrame);
    measuresFrame = 0;
  }
}


// ---- pages ----------------------------------------------------------------------------------------------

let pages: PageInfo[] = [{ id: page, title: "", created: 0, updated: 0, strokes: 0 }];
const current = (): PageInfo => pages.find((p) => p.id === page) ?? { id: page, title: "", created: 0, updated: 0, strokes: 0 };

/** How long "Undo" stands after a page is deleted. */
const DELETE_UNDO_MS = 8000;
/** A delete of the open page, carried to the page opened next so its Undo stands there: { id, title, until }. */
const UNDO_DELETE_KEY = "lara-undo-delete";

/** Recently deleted and Erased ink (in More) and the deleted page's banner, with its way back to the Library (page-safety-view.ts). */
const pageSafety = mountPageSafety({
  library: libraryHref({ from: page }),
  page,
  get: getJson,
  post: postJson,
  announce,
  say,
  now: () => Date.now(),
  open: (id) => location.assign("?page=" + encodeURIComponent(id)),
  pull: () => pullInk(),
});
appletNote.after(pageSafety.banner);
notebookMore.querySelector(".nb-rows")?.append(el("li", {}, [pageSafety.erased]));
/** A deleted page takes no ink: its pen and finger strokes are refused before they start. */
function pageGoneNow(): boolean {
  return pageSafety.gone;
}
// The page opened last on this device: the Library's Continue (library-data.ts continueOf).
void deviceKeep.set(LAST_PAGE_KEY, page);

/** The page's name where it shows (the menu's head, the tab), and portals named by the pages they lead to. */
function paintPages(): void {
  pageName.textContent = pageLabel(current());
  renameButton.setAttribute("aria-label", "This page: " + pageLabel(current()) + ". Rename");
  document.title = "Lära: " + pageLabel(current());
  // A portal to another page is named by that page's name, once the names are known.
  pageTitles.clear();
  for (const p of pages) if (p.title.trim() !== "") pageTitles.set(p.id, p.title.trim());
  for (const [id, c] of chips) {
    const p = portals.get(id);
    if (p) c.setAttribute("aria-label", portalWords(p));
  }
  renderPortalList();
}

/** The list of pages, read and written: a list from before a rename or a delete is not shown after it (fresh-reads.ts). */
const pageReads = createReads();

async function renamePage(id: string, title: string): Promise<boolean> {
  const answer = await pageReads.write(postJson(renamePath(id), renameBody(title)));
  const renamed = ok(answer) ? parsePageReply(answer.body) : undefined;
  if (!renamed) {
    say(answer.status === 404 ? "Lära on your Mac cannot rename pages yet." : "The page was not renamed. Try again.");
    return false;
  }
  pages = pages.map((p) => (p.id === renamed.id ? renamed : p));
  paintPages();
  announce("Renamed to " + pageLabel(renamed) + ".");
  return true;
}

/**
 * Deletes a page at once (page.remove is written before anything else, so leaving can lose nothing); Undo writes
 * page.restore. The open page deleted: the most recently changed page left in this project opens, never one deleted
 * (page-safety.ts); none left, a fresh page is made there. Its Undo stands on the page opened next.
 */
async function deletePage(p: PageInfo): Promise<void> {
  if (p.id === page) deletedHere = true;
  // keepalive: a delete in flight when the person leaves is still sent (inside ro it is the device's own log).
  const answer = await pageReads.write(
    fetchForSync(removePagePath(p.id), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", keepalive: true })
      .then((res) => ({ status: res.status as number | null, body: null as unknown }))
      .catch(() => ({ status: null, body: null })),
  );
  if (!ok(answer)) {
    deletedHere = false;
    say(answer.status === 404 ? "Lära on your Mac cannot delete pages yet." : "The page was not deleted. Try again.");
    return;
  }
  pages = pages.filter((x) => x.id !== p.id);
  const until = Date.now() + DELETE_UNDO_MS;
  if (p.id !== page) {
    paintPages();
    void loadPages();
    offerUndoDelete({ id: p.id, title: pageLabel(p), until }, false);
    return;
  }
  const next = nextPageAfterDelete(pages.filter((x) => noteProject.holds(x.id)), new Set([p.id]));
  let open = "open" in next ? next.open : null;
  if (open === null) {
    const made = await postJson(API_PAGES, JSON.stringify({ title: newNoteTitle(new Date()) }));
    const fresh = ok(made) ? parsePageReply(made.body) : undefined;
    if (fresh) await noteProject.placeNewPage(fresh.id);
    open = fresh?.id ?? null;
  }
  sessionSet(UNDO_DELETE_KEY, JSON.stringify({ id: p.id, title: pageLabel(p), until }));
  if (open !== null) location.assign("?page=" + encodeURIComponent(open));
  else {
    // No page could be made (the Mac away in a browser): this page stays, said deleted, with Restore.
    sessionSet(UNDO_DELETE_KEY, null);
    void loadPages();
  }
}

/** The note "Deleted X." with Undo until the time is up; left: the delete was of the page opened before this one. */
function offerUndoDelete(d: { readonly id: string; readonly title: string; readonly until: number }, left: boolean): void {
  const undoDelete = el("button", { class: "btn primary", text: "Undo", attrs: { type: "button", "data-act": "undo-delete" } });
  const timer = setTimeout(() => {
    if (undoDelete.isConnected) hideAppletNote();
  }, Math.max(0, d.until - Date.now()));
  undoDelete.addEventListener("click", async () => {
    clearTimeout(timer);
    undoDelete.disabled = true;
    const answer = await pageReads.write(postJson(restorePagePath(d.id), "{}"));
    hideAppletNote();
    if (!ok(answer)) {
      say("The page was not brought back. It is under Recently deleted in the Library.");
      return;
    }
    announce(d.title + " is back.");
    if (left) location.assign("?page=" + encodeURIComponent(d.id));
    else void loadPages();
  });
  // The note is on the page, so the menu makes way for it; Undo takes the focus, as the one thing to do next.
  if (shell.isOpen) shell.close();
  showAppletNote("Deleted " + d.title + ".", [undoDelete]);
  undoDelete.focus();
}

// A delete of the page opened before: its Undo stands here for the rest of its time.
{
  const carried = safeJson(sessionGet(UNDO_DELETE_KEY)) as { id?: unknown; title?: unknown; until?: unknown } | null;
  sessionSet(UNDO_DELETE_KEY, null);
  if (carried !== null && typeof carried === "object" && typeof carried.id === "string" && isPageId(carried.id) && typeof carried.title === "string" && typeof carried.until === "number" && carried.until > Date.now()) {
    offerUndoDelete({ id: carried.id, title: carried.title, until: carried.until }, true);
  }
}

async function loadPages(): Promise<void> {
  const answer = await pageReads.read(() => getJson(API_PAGES), ok);
  if (answer === null) return;
  if (ok(answer)) {
    const got = parsePagesAnswer(answer.body);
    // A page no entry names yet is listed as it is opened; a deleted page never is (it shows its banner instead).
    const purged = got.purged.includes(page);
    if (purged) {
      purgedForGood = true;
      device?.pageGone?.();
    }
    const known = purged || got.pages.some((p) => p.id === page) || got.removed.some((p) => p.id === page);
    const cleared = got.purged.length > 0 ? clearPurged(got.purged) : null;
    pages = known ? got.pages : [current(), ...got.pages];
    if (cleared === null) pageSafety.setDeleted(got.removed);
    else {
      // No ink is taken from here on, whatever the clean-up still has to do.
      if (purged) pageSafety.setDeleted(got.removed, { lost: null });
      const lost = await cleared;
      pageSafety.setDeleted(got.removed, purged ? { lost } : null);
    }
  }
  paintPages();
}

/**
 * Notes deleted for good on the Mac: what this device kept of them goes (purged-notes.ts). What had never reached the Mac
 * is said in the Library, or here when it is this page: resolves those words, or null. This page's own ink and undo steps
 * go from the screen by opening it again, empty.
 */
async function clearPurged(purged: readonly string[]): Promise<string | null> {
  const titles = new Map(pages.flatMap((p) => (p.title.trim() !== "" ? [[p.id, p.title.trim()] as const] : [])));
  const lost = await pageWork(purgedNotes.take(purged, titles));
  if (!purged.includes(page)) return null;
  // Once: a device whose store cannot be cleared keeps the banner over what it still holds, never a page that reloads for ever.
  if ((board.strokes.size > 0 || regions.size > 0) && sessionGet(EMPTIED_KEY) !== page) {
    sessionSet(EMPTIED_KEY, page);
    deletedHere = true;
    location.reload();
    return null;
  }
  if (!lost.some((l) => l.page === page)) return purgedHereWords;
  void purgedNotes.said(page);
  return (purgedHereWords = lostHereWords(deviceWord));
}
/** The page opened again to empty it, in this tab. */
const EMPTIED_KEY = "lara-purged-emptied";
/** Said on this page's banner for as long as it is open; the device's own record of it is then done with. */
let purgedHereWords: string | null = null;

newPage.addEventListener("click", async () => {
  newPage.disabled = true;
  const answer = await postJson(API_PAGES, JSON.stringify({ title: newNoteTitle(new Date()) }));
  const made = ok(answer) ? parsePageReply(answer.body) : undefined;
  // A new page lands in this page's project, named as the Library names a new note; if the move fails, it is in Notes and opens all the same.
  if (made) await noteProject.placeNewPage(made.id);
  newPage.disabled = false;
  if (made) return location.assign("?page=" + encodeURIComponent(made.id));
  say(answer.status === 404 ? "Lära on your Mac cannot make new pages yet." : "The new page was not made. Try again.");
});

deleteHereButton.addEventListener("click", () => void deletePage(current()));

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
  await renamePage(page, renameInput.value);
  endRename();
});

convertViewButton.addEventListener("click", () => {
  if (convertViewButton.getAttribute("aria-disabled") === "true") return say("Converting waits until Lära on your Mac answers.");
  void convertView();
});

/** The reader, as GET /api/config tells it: named under the convert button, so a person knows where a picture goes. */
async function loadReader(): Promise<void> {
  const answer = await getJson(API_CONFIG);
  if (!ok(answer)) return;
  const r = parseOpenness(answer.body).reader;
  reader = r === null ? null : r.ready ? { ready: true, name: readerName(r) } : { ready: false, why: r.why };
  readerPrice = r !== null && r.ready ? { model: modelWords(r.model), perRead: r.perRead ?? { kind: "unknown" } } : null;
  if (menuFor !== null) fillRegionMenu(menuFor);
  renderOverlay();
}

// ---- the device keeps the ink; the server hears in the background -------------------------------

let device: PageInk | null = null;
let deviceStore: DeviceStore | null = null;
/** The last ask for new strokes got no answer; the next sign of the server asks again. */
let pullFailed = false;
let conflictSaid = false;
/** Work for idle time: the thinning of strokes kept as drawn. */
const idleJobs: (() => void)[] = [];
/**
 * The keeping of ink: each operation goes to the device's store at once, its thinning in idle
 * time; one that fails is counted and shown, and never stops the rest.
 */
const keeper = new InkKeeper({
  level: () => settings.ink.level,
  idle: (fn) => {
    idleJobs.push(fn);
    scheduleIdle();
  },
  changed: () => showSync(),
});

board.listen((op) => {
  const mark = agentUi?.replay(op, replaying) ?? "none";
  if (mark !== "none") {
    markSeen = mark;
    labelDirty = true;
    requestFrame();
    return;
  }
  if (replaying !== null) replaySections(op);
  // A stroke stamped at its lift is on the paper already; any other change draws its tiles again.
  if (!stamping) markChanged(op);
  labelDirty = true;
  requestFrame();
  if (loading) return;
  pageRest.edited();
  if (inkMemoryOnly) return;
  // Handed to the device's store now, in this task: before any timer, idle callback or reload.
  keeper.hand(op);
});

/** The page at rest: when what was not read again while the person wrote is read (rereads.ts). */
const pageRest = new Rest({
  now: () => performance.now(),
  later: (fn, ms) => setTimeout(fn, ms),
  settleMs: EDITS_SETTLE_MS,
  busy: () => core.activeCount > 0 || (device?.depth ?? 0) + keeper.unhanded > 0,
  rested: () => {
    canvasRereads.rested();
    inkRereads.rested();
  },
});

let idleQueued = false;
/** Since when the keeping has waited for a pen to lift; it waits at most a second. */
let idleWaitingSince: number | null = null;

function scheduleIdle(): void {
  if (idleQueued) return;
  idleQueued = true;
  const ric = (globalThis as { requestIdleCallback?: (fn: () => void, o: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === "function") ric(runIdle, { timeout: 400 });
  else setTimeout(runIdle, 30);
}

/** The work kept out of pointer handlers: thinning, the device store, the outbox, sections and the pen flag. */
function runIdle(): void {
  idleQueued = false;
  const now = performance.now();
  if (core.activeCount > 0) {
    // A stroke in progress has the main thread; the keeping waits for the lift, but not long.
    idleWaitingSince ??= now;
    if (now - idleWaitingSince < 1000) {
      idleQueued = true;
      setTimeout(runIdle, 120);
      return;
    }
  }
  idleWaitingSince = null;
  keepNow();
}

function keepNow(): void {
  const joined = joinQueue.splice(0).filter((s) => board.strokes.has(s.meta.id));
  if (joined.length > 0) joinRegions(joined);
  for (const fn of idleJobs.splice(0)) {
    try {
      fn();
    } catch {
      // One job that throws leaves the others to run; the keeper counts its own failures.
    }
  }
  if (!pageGoneNow() && !deletedHere) {
    loadThumbPictures();
    thumbnails.settled(page, thumbSnapshot);
  }
}

/** The stored pictures of sections kept as pictures whose ink is gone, decoded for the preview, by blob key. */
const thumbPictures = new Map<string, HTMLImageElement>();
const thumbLoading = new Set<string>();
/** Loads the pictures the preview needs; each one in asks for the preview again, so it is drawn with it. */
function loadThumbPictures(): void {
  for (const blob of pictureBlobs(thumbSnapshot())) {
    if (thumbPictures.has(blob) || thumbLoading.has(blob)) continue;
    thumbLoading.add(blob);
    const img = pictureOf({ blob, width: 1, height: 1 }, "");
    img.addEventListener(
      "load",
      () => {
        thumbPictures.set(blob, img);
        thumbLoading.delete(blob);
        if (!pageGoneNow() && !deletedHere) thumbnails.settled(page, thumbSnapshot);
      },
      { once: true },
    );
    img.addEventListener("error", () => thumbLoading.delete(blob), { once: true });
  }
}

/** What the Library's preview of this page shows: the ink, the sections, their stored pictures and the paper (library-thumbs.ts draws it). */
const thumbSnapshot = (): ThumbSnapshot => ({ strokes: board.strokes.all(), regions: [...regions.values()], paper: paperBg(paperChoice.colour), pattern: paperKind, show: showOf, ink: (c) => inkColour(c, colours), pictures: (blob) => thumbPictures.get(blob) ?? null });

/** The page goes away, or out of sight: what idle time has not done is started now, and the unsent leave once more. */
function leavePage(): void {
  const joined = joinQueue.splice(0).filter((s) => board.strokes.has(s.meta.id));
  if (joined.length > 0) joinRegions(joined);
  if (viewTimer !== null) {
    clearTimeout(viewTimer);
    viewTimer = null;
    keepView();
  }
  // The settings' changes whose turn has not come go now, as one.
  const settingsLeft = settingsSaves.leave();
  if (settingsLeft !== null) void send(API_SETTINGS, { method: "PUT", headers: { "Content-Type": "application/json" }, body: settingsBody(settingsLeft), keepalive: true }).catch(() => undefined);
  keeper.leave();
  // A deleted page has no preview: the Library lists it no more (the server refuses one).
  if (!pageGoneNow() && !deletedHere) thumbnails.pageLeft(page, thumbSnapshot);
}

let syncSaid = "";
/** The dot on the ≡ button and its words in the panel: saved, saving, or kept on this device while the server is away. */
function showSync(): void {
  const d = device;
  if (!d) return;
  pageRest.look();
  // Until the person has dismissed them: the notice says why (showRefused).
  const refused = d.sender.refused.length;
  if (d instanceof LogInk) {
    const said = appletSyncWords(d.status, d.depth + keeper.unhanded);
    const known = withRefused(refused, said.text);
    const lost = keeper.failed > 0 ? "could not keep " + keeper.failed + " on " + deviceWord + (known === "all saved" ? "" : "; " + known) : known;
    if (lost === syncSaid) return;
    syncSaid = lost;
    shell.sync(keeper.failed > 0 || refused > 0 ? "offline" : said.state, lost.charAt(0).toUpperCase() + lost.slice(1));
    return;
  }
  const depth = d.depth + keeper.unhanded;
  const text = syncMark({ refused, depth, failure: d.sender.failure, lasting: (deviceStore?.lasting ?? false) && !d.storeFailed, device: deviceWord, memoryOnly: inkMemoryOnly, notKept: keeper.failed });
  if (text === syncSaid) return;
  syncSaid = text;
  const state = text === "all saved" ? "saved" : inkMemoryOnly || keeper.failed > 0 || refused > 0 || d.sender.failure !== null ? "offline" : "saving";
  shell.sync(state, text.charAt(0).toUpperCase() + text.slice(1));
}

const refusedBox = must<HTMLElement>("#refused");
const refusedText = must<HTMLElement>("#refused-text");
const refusedActions = must<HTMLElement>("#refused-actions");
const refusedData = must<HTMLTextAreaElement>("#refused-data");
const refusedDataLabel = must<HTMLElement>("#refused-data-label");
const refusedCopyStatus = must<HTMLElement>("#refused-copy-status");

/** The changes the server refused, as the notice reads them. */
function refusedList(): Refused[] {
  return (device?.sender.refused ?? []).map((e) => ({
    data: JSON.stringify(e.op.op === "add" ? { kind: "add", stroke: e.op.stroke } : e.op.op === "canvas" ? { kind: "canvas", method: e.op.method, path: e.op.path, ...(e.op.body !== undefined ? { body: e.op.body } : {}) } : { kind: e.op.op, ids: [e.op.id] }),
    reason: e.refused ?? "",
  }));
}

/** The refused changes: a visible notice, read once, with a way to copy them out; it is never dropped unseen. */
function showRefused(): void {
  const list = refusedList();
  const text = refusedNotice(list);
  const any = text !== "";
  refusedBox.classList.toggle("sr", !any);
  refusedBox.classList.toggle("note", any);
  refusedBox.classList.toggle("bad", any);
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
  const data = refusedExport(refusedList());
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
  void device?.sender.dismissRefused().then(showRefused);
  canvasEl.focus();
});

/** Timers for the sender, by its own numbers, so it never depends on what setTimeout returns. */
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let timerId = 0;
const clock: SenderClock = {
  now: () => Date.now(),
  later(fn, ms) {
    const id = ++timerId;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms),
    );
    return id;
  },
  cancel(id) {
    const t = timers.get(id);
    if (t !== undefined) clearTimeout(t);
    timers.delete(id);
  },
};

// Through the transport: fetch in a browser, appletHost.request inside Zephium (where LogInk is used instead, so this is the Mac's alone).
const fetchForSync: FetchLike = (path, init) => send(path, init as SendInit);

/** Puts strokes on the board without keeping them again: they are the device's or the server's already. */
function quietly(run: () => void): void {
  loading = true;
  try {
    run();
  } finally {
    loading = false;
  }
}

function addQuietly(strokes: readonly Stroke[]): void {
  // Ink a converted section keeps out of sight is not put on the board: only what shows is in the page.
  const held = regions.size > 0 ? sectionHeld() : null;
  const fresh = strokes.filter((s) => !board.strokes.has(s.meta.id) && !(held?.has(s.meta.id) ?? false));
  if (fresh.length > 0) quietly(() => board.apply({ kind: "add", strokes: fresh.map((stroke) => ({ stroke })) }));
}

/** What both kinds of ink tell the page: the sync mark, refusals, and a canvas call taken. */
const inkEvents: Pick<SenderEvents, "change" | "refused" | "canvasDone"> = {
  change: () => showSync(),
  refused: (entries) => {
    for (const e of entries) if (e.op.op === "canvas" && e.op.key.startsWith("region:")) unsaved.delete(e.op.key.slice("region:".length));
    showRefused();
    // What a refused section is now, only the Mac knows: another device may have deleted it.
    if (entries.some((e) => e.page === page && e.op.op === "canvas" && waitingOf(e.op) !== null)) rereadCanvas(true);
  },
  canvasDone: (entry, body) => {
    macIsBack(true);
    if (entry.page !== page || entry.op.op !== "canvas") return;
    const key = entry.op.key;
    if (key.startsWith("region:") && entry.op.method === "PUT") unsaved.delete(key.slice("region:".length));
    const about = waitingOf(entry.op);
    // A newer change of the section waits, or it is being converted: this older answer must not undo what shows, and the last answer says it all.
    if (about === null || about.gone || canvasReads.waits(about.id)) return;
    const got = parseRegionReply(safeJson(body));
    if (got) takeRegionReply(got);
  },
};

/**
 * Inside Zephium: the host's log is the ink. The board is read from it (or from its cache) with no
 * network; each change is appended at once; nothing is queued in IndexedDB.
 */
async function openLogInk(applet: NonNullable<ReturnType<typeof appletParts>>): Promise<void> {
  const d = new LogInk({ page, board: applet.board, api: applet.api, level: () => settings.ink.level, kv: applet.host.kv, events: inkEvents, readStatus: () => applet.host.sync.status() });
  const opened = await d.open();
  device = d;
  inkSource = d;
  addQuietly(opened.visible);
  keeper.attach(d);
  d.noteStatus(await applet.host.sync.status().catch(() => null));
  showSync();
  showRefused();
}

/** Opens the device's store and paints what it holds, with no network at all. */
async function openDevice(): Promise<void> {
  const applet = appletParts();
  if (applet !== null) return openLogInk(applet);
  deviceStore = (await openIdbStore()) ?? new MemoryDeviceStore();
  const d = new DeviceInk({
    page,
    store: deviceStore,
    transport: httpTransport(fetchForSync),
    clock,
    random: Math.random,
    events: {
      ...inkEvents,
      acked: () => {
        if (pullFailed) void pullInk();
        macIsBack(true);
      },
      // Deleted for good on the Mac while something of it waited here, this page or another.
      purged: (gone) => void (gone === page ? loadPages() : clearPurged([gone])),
      conflict: (_page, ids) => {
        if (conflictSaid) return;
        conflictSaid = true;
        say(ids.length + (ids.length === 1 ? " stroke differs" : " strokes differ") + " from the copy on your Mac. Yours stay on " + deviceWord + ".");
      },
      notStored: (_page, ids) => {
        // The server keeps no ink: from now on it lives only on this screen. Said once.
        if (!inkMemoryOnly) announce("Lära on your Mac is set to keep no ink. Your strokes stay on this screen until you leave the page.");
        inkMemoryOnly = true;
        void device?.forget(ids);
        showSync();
      },
    },
  });
  const opened = await d.open();
  device = d;
  inkSource = d;
  addQuietly(opened.visible);
  // Strokes written while the store opened are handed over now.
  keeper.attach(d);
  // An older page kept unsent changes in localStorage: they move to the device store, once.
  const legacy = localGet(queueKey);
  if (legacy !== null) {
    const saved = parseSavedOutbox(legacy);
    const adds = saved.pending.flatMap((op) => (op.kind === "add" ? parseStrokeList({ strokes: [op.stroke] }).strokes : []));
    addQuietly(adds.filter((s) => !d.has(s.meta.id)));
    await d.adopt(saved.pending);
    localSet(queueKey, saved.refused.length > 0 ? saveOutboxText({ pending: [], refused: saved.refused }) : null);
  }
  showSync();
  showRefused();
  scheduleIdle();
}

/** Asks the server only for what is new, and merges it by id. */
const inkRereads = new Rereads({ read: readInk, wait: () => pageRest.wait() });
const pullInk = (): Promise<void> => inkRereads.read();

async function readInk(): Promise<ReadCame> {
  const d = device;
  if (!d) return "unanswered";
  const r = await d.pull();
  pullFailed = r === null;
  if (!r) {
    showSync();
    return "unanswered";
  }
  addQuietly([...r.add, ...r.show]);
  const gone = r.hide.filter((id) => board.strokes.has(id));
  if (gone.length > 0) quietly(() => board.apply(board.removal(gone)));
  if (r.held !== undefined) heldCounts = r.held;
  // The page's own load is in: a section shown with its ink may fetch it now.
  inkPulled = true;
  if (regions.size > 0) settleHeld();
  showSync();
  // A stroke changed here while the answer was on its way, and acknowledged since, is asked about again.
  return r.again ? "overtaken" : "taken";
}

/** A sign that the Mac answers: what waited for one goes. An acknowledged change is one too (`acknowledged`), perhaps for every stroke: it asks for nothing that got an answer already. */
function macIsBack(acknowledged = false): void {
  canvasRereads.wake();
  if (!acknowledged || settingsAway) void askSettings().then((answered) => {
    if (!answered) return;
    writingChanged();
    paintSettings();
  });
}

addEventListener("online", () => {
  device?.sender.wake();
  void pullInk();
  macIsBack();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") return leavePage();
  device?.sender.wake();
  void pullInk();
  macIsBack();
});
// Leaving the page starts at once what idle time had not done, and sends the unsent with keepalive.
addEventListener("pagehide", leavePage);

// ---- how the person writes, temporary guides, the settle (one block, for the merge) -----------------

/**
 * The pen and "I write in all caps", one setting for every device with "Only on this device"
 * (writing-settings.ts): training and the notebook read the same one. Read once here and again when
 * it changes, never in a pointer handler.
 */
const writingStore = createWritingStore({
  local: browserLocal(),
  shared: () => settings.writing,
  // Not kept by the Mac: this device keeps it as its own (writing-settings.ts), so the shared one is as it was.
  putShared: (part) => settingsSaves.ask({ writing: part }),
});
let writingNow: Writing = writingStore.now();
let penNow = writingNow.pen;
function writingChanged(): void {
  writingNow = writingStore.now();
  penNow = writingNow.pen;
  penWordsEl.textContent = penWords(penNow);
  paintPillNames();
  paintSelectBar();
  if (penMore.open) penView.show();
}

// ≡ › More › Pen: the same view as training's "Pen and tip" (hand-try-view.ts), with its try pad.
const penSaid = writingOffer(writingStore, () => writingChanged());
const penBody = el("div", { class: "body nb-pen", attrs: { id: "nb-pen" } });
const penWordsEl = el("span", { class: "muted small" });
// The ink's colour is set in one place, the Pen panel: this row opens that same panel (colour, tip and width).
const penPanelOpen = el("button", { class: "btn", attrs: { type: "button", id: "pen-panel-open", "aria-haspopup": "dialog", "aria-controls": "pen-pop" } }, [canvasIcon("pen", true), "Colour, tip and width"]);
penPanelOpen.addEventListener("click", () => openPenPanel());
const penMore = el("details", { class: "more", attrs: { id: "pen-more" } }, [el("summary", {}, [canvasIcon("pen"), el("span", { class: "t" }, [el("b", { text: "Pen and fingers" }), penWordsEl])]), el("div", { class: "body btns" }, [penPanelOpen]), penBody, fingerSets]);
const penRow = el("li", {}, [penMore]);
/** The Pen and fingers row shows in More always, with the tools on the page or off (the pill's "All pen settings" opens it too). */
function paintPenRow(): void {
  penRow.hidden = false;
}
/** The Pen panel (colour, tip and width), from ≡ › More › Pen and fingers: beside the pill's Pen, or the ≡ button with the pill off. */
function openPenPanel(): void {
  shell.close();
  if (tool !== "pen") setTool("pen", false);
  const from = pill.hidden ? menuButton : (pill.querySelector<HTMLElement>('[data-tool="pen"]') ?? menuButton);
  eraserPop.close(false);
  penPop.open(from);
}

/** "All pen settings" in the pill's Pen panel: the menu opens at More › Pen. */
function openPenRow(): void {
  penPop.close(false);
  if (!shell.isOpen) shell.open();
  notebookMore.open = true;
  penMore.open = true;
  paintPenRow();
  penMore.querySelector<HTMLElement>("summary")?.focus();
  penMore.scrollIntoView({ block: "nearest" });
}
// The menu closed: a Pen row opened from the pill folds away again.
{
  const panel = document.getElementById("shell-menu");
  if (panel)
    new MutationObserver(() => {
      if (panel.hidden && pageTools && penMore.open) {
        penMore.open = false;
        paintPenRow();
      }
    }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
}
const penView = mountPen(penBody, {
  pen: () => penNow,
  setPen(p) {
    void writingStore.set({ ...writingStore.now(), pen: p }).then((s: WritingSaid) => {
      penSaid.said(s);
      writingNow = writingStore.now();
      penNow = writingNow.pen;
      penWordsEl.textContent = penWords(penNow);
      paintPillNames();
    });
    penNow = p;
    penWordsEl.textContent = penWords(p);
    paintPillNames();
  },
  below: penSaid.element,
});
penWordsEl.textContent = penWords(penNow);
penMore.addEventListener("toggle", () => {
  if (penMore.open) penView.show();
  else penView.hide();
  paintPenRow();
});
// Pen and fingers sits before Erased ink: the pen first, the safety net last.
notebookMore.querySelector("ul.nb-rows")?.insertBefore(penRow, pageSafety.erased.parentElement);
paintPenRow();

/** Strokes moved onto a guide, settling there: drawn moving on the marks layer for a moment, not yet on the paper. */
let settling: { readonly ids: ReadonlySet<string>; readonly from: readonly Stroke[]; readonly move: Rigid; readonly start: number } | null = null;
const SETTLE_MS = 220;

/** A written line laid onto its guide: new strokes for the old, moved rigidly, as one step of the history. */
function nudgeStrokes(strokes: readonly Stroke[], move: Rigid): void {
  const placed = placedStrokes(board, strokes.map((s) => s.meta.id));
  if (placed.length === 0) return;
  const moved = placed.map(({ stroke }) => ({ stroke: { meta: { ...stroke.meta, id: randomId() }, samples: stroke.samples.map((q) => moveRigid(q, move)) } as Stroke }));
  if (!reducedMotion()) settling = { ids: new Set(moved.map((m) => m.stroke.meta.id)), from: placed.map((p) => p.stroke), move, start: performance.now() };
  board.do({ kind: "batch", ops: [{ kind: "remove", strokes: placed }, { kind: "add", strokes: moved }] });
  if (settling) requestAnimationFrame(settleStep);
}

function settleStep(now: number): void {
  const s = settling;
  if (!s) return;
  marksDirty = true;
  requestFrame();
  if (now - s.start < SETTLE_MS) {
    requestAnimationFrame(settleStep);
    return;
  }
  settling = null;
  for (const id of s.ids) {
    const st = board.strokes.get(id);
    if (st) markStroke(st);
  }
}

/** The settle's frame on the marks layer: the old ink part of the way to its guide. */
function drawSettle(c: CanvasRenderingContext2D): void {
  const s = settling;
  if (!s) return;
  const t = Math.min(1, (performance.now() - s.start) / SETTLE_MS);
  const m = partOf(s.move, 1 - (1 - t) * (1 - t));
  for (const st of s.from) {
    const p = pathOf({ ...st, samples: st.samples.map((q) => moveRigid(q, m)) });
    c.globalAlpha = p.opacity;
    c.fillStyle = shown(st.meta.color);
    c.fill(p.path);
  }
  c.globalAlpha = 1;
}

/** The convert sheet on a turned page: upright on the screen, beside where the section's dot shows. */
function placeTopMenu(m: HTMLElement, id: string): void {
  const r = regions.get(id);
  const stage = sheet.stage();
  if (!r || stage.width < 600) {
    m.style.transform = "";
    return;
  }
  const at = sheetToStage(toScreen(view, { x: r.rect.x + r.rect.w, y: r.rect.y }), sheet.sheet(), stage);
  const w = m.offsetWidth || 380;
  const mh = m.offsetHeight || 480;
  const x = at.x + 30 + w <= stage.width - 8 ? at.x + 30 : clampN(at.x - w - 30, 8, Math.max(8, stage.width - w - 8));
  const y = clampN(at.y - 8, 8, Math.max(8, stage.height - mh - 8));
  m.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
}

// Temporary guides (guides-view.ts): asked for from the Select bar's Guides.
const guides = mountGuides({
  overlay,
  toCanvas: (x, y) => toCanvas(view, sheet.onSheet(x, y)),
  toScreen: (p) => toScreen(view, p),
  scale: () => view.scale,
  centre: () => viewCentre(view, size()),
  redraw: () => redrawMarks(),
  say: announce,
  startPitch: async () => startingPitch(await myHand().catch(() => null)),
  penDown: () => live.size > 0,
  strokes: (ids) => ids.map((id) => board.strokes.get(id)).filter((s): s is Stroke => s !== undefined && s.shape === undefined),
  nudge: (strokes, move) => nudgeStrokes(strokes, move),
  focusCanvas: () => canvasEl.focus(),
});
// Guides for a part are the Select bar's (a box over ink or over nothing, or Enter in Select by keys); the whole page's
// ruling is Paper's. One place for each.


// ---- the tool pill's panels, the sizes, the precise eraser, the selection's bar (one block, for the merge) ----

/**
 * On a tablet the tools are on the page from the start, until the person turns them off: a touch
 * screen at least 600 points on its short side, and no choice made here yet.
 */
function pillByDefault(): boolean {
  if (localGet(PILL_CHOSEN_KEY) !== null) return false;
  const short = Math.min(globalThis.screen?.width ?? innerWidth, globalThis.screen?.height ?? innerHeight, Math.max(innerWidth, innerHeight));
  const touch = (navigator.maxTouchPoints ?? 0) > 0 || (globalThis.matchMedia?.("(any-pointer: coarse)").matches ?? false);
  return touch && short >= 600;
}

/** The eraser's size while its slider moves, before it is kept. */
let eraserLive: number | null = null;
const penOffer = writingOffer(writingStore, () => writingChanged());
const eraserOffer = writingOffer(writingStore, () => writingChanged());

/**
 * An old line width this device still keeps (the menu's Fine or Bold, which no control sets any more) is folded into
 * the pen's own width once, so the line does not change thickness under the person; then it is forgotten. Only with
 * the Mac's settings read, so the pen it folds into is the shared one.
 */
function foldKeptWidth(): void {
  const kept = localGet(WIDTH_KEY);
  if (kept === null) return;
  const folded = foldOldWidth(kept, writingStore.now().pen);
  localSet(WIDTH_KEY, null);
  if (folded !== null) keepWriting({ ...writingStore.now(), pen: folded }, penOffer);
}

/** Keeps a change to how the person writes, and says what it did in the panel it came from. */
function keepWriting(next: Writing, said: { said(s: WritingSaid): void }): void {
  writingNow = next;
  paintPillNames();
  void writingStore.set(next).then((s: WritingSaid) => {
    said.said(s);
    writingNow = writingStore.now();
    penNow = writingNow.pen;
    penWordsEl.textContent = penWords(penNow);
    paintPillNames();
    paintSelectBar();
  });
}

const penPopBodyEl = penPopBody({
  pen: () => penNow,
  setPen(p, done) {
    penNow = p;
    penWordsEl.textContent = penWords(p);
    if (tool !== "pen") setTool("pen", false);
    paintPillNames();
    if (done) keepWriting({ ...writingStore.now(), pen: p }, penOffer);
  },
  inks: INK_CHOICES,
  ink: () => inkPick.id,
  pickInk,
  // The pen's line on the glass: its width, as training draws it.
  linePx: (pt) => pxOfPt(pt),
  said: penOffer.element,
  more: () => openPenRow(),
});
const eraserPopBodyEl = eraserPopBody({
  size: () => eraserLive ?? writingNow.toolSizes.eraser,
  setSize(v, done) {
    eraserLive = done ? null : v;
    redrawMarks();
    if (done) keepWriting({ ...writingStore.now(), toolSizes: { ...writingStore.now().toolSizes, eraser: v } }, eraserOffer);
  },
  mode: () => writingNow.eraserMode,
  setMode(m: EraserMode) {
    keepWriting({ ...writingStore.now(), eraserMode: m }, eraserOffer);
    announce(m === "precise" ? "The eraser rubs out only where it passes." : "The eraser takes each stroke it touches.");
  },
  said: eraserOffer.element,
});
const app = must<HTMLElement>("#app");
const penPop = mountPop("pen-pop", "Pen", penPopBodyEl.element, pill, app, () => {
  eraserPop.close(false);
  penPopBodyEl.paint();
});
const eraserPop = mountPop("eraser-pop", "Eraser", eraserPopBodyEl.element, pill, app, () => {
  penPop.close(false);
  eraserPopBodyEl.paint();
});
const pillAgainHint = el("p", { class: "sr", text: "Press again for its tip, width and colour, or its size.", attrs: { id: "pill-again" } });
pill.append(pillAgainHint);
for (const [t, pop] of [["pen", "pen-pop"], ["eraser", "eraser-pop"]] as const) {
  const b = pill.querySelector<HTMLButtonElement>('[data-tool="' + t + '"]');
  b?.setAttribute("aria-haspopup", "dialog");
  b?.setAttribute("aria-expanded", "false");
  b?.setAttribute("aria-controls", pop);
  b?.setAttribute("aria-describedby", "pill-again");
}
// A tap on the tool already in hand opens its panel; a tap on another tool closes any panel.
pill.addEventListener(
  "click",
  (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-tool]");
    if (!b) return;
    const t = b.dataset.tool;
    const pop = t === "pen" ? penPop : t === "eraser" ? eraserPop : null;
    if (pop && tool === t) {
      e.stopPropagation();
      if (pop.isOpen) pop.close(true);
      else pop.open(b);
      return;
    }
    penPop.close(false);
    eraserPop.close(false);
  },
  true,
);

// The grip moves the pill anywhere on the page; where it was put is kept on this device.
const PILL_AT_KEY = "lara-toolpill-at";
const grip = el("button", { class: "tool pill-grip", attrs: { type: "button", "aria-label": "Move the tools", "aria-describedby": "pill-grip-help" } }, [canvasIcon("grip")]);
pill.prepend(grip, el("p", { class: "sr", text: "Drag, or use the arrow keys, to move the tools.", attrs: { id: "pill-grip-help" } }));
function placePill(at: { x: number; y: number } | null, keep: boolean): void {
  if (at === null) {
    for (const k of ["left", "top", "right", "bottom", "transform"] as const) pill.style[k] = "";
    delete pill.dataset.placed;
  } else {
    const a = app.getBoundingClientRect();
    const x = Math.max(4, Math.min(a.width - pill.offsetWidth - 4, at.x));
    const y = Math.max(4, Math.min(a.height - pill.offsetHeight - 4, at.y));
    Object.assign(pill.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto", transform: "none" });
    pill.dataset.placed = "";
    if (keep) localSet(PILL_AT_KEY, JSON.stringify({ fx: x / Math.max(1, a.width), fy: y / Math.max(1, a.height) }));
  }
  penPop.close(false);
  eraserPop.close(false);
  clearOfMenu();
}

/**
 * The pill never covers the ≡ button (on a phone the pill runs along the bottom, where the button may be
 * dragged): when they meet, the pill steps clear of it, above the button if there is room, else below.
 * Not kept: the place the person chose stands, and is used again when the button leaves.
 */
function clearOfMenu(): void {
  const btn = document.querySelector<HTMLElement>(".menu-btn");
  if (pill.hidden || !btn) return;
  const p = pill.getBoundingClientRect();
  const b = btn.getBoundingClientRect();
  const gap = 8;
  const meets = p.left < b.right + gap && b.left - gap < p.right && p.top < b.bottom + gap && b.top - gap < p.bottom;
  if (!meets) return;
  const a = app.getBoundingClientRect();
  const above = b.top - a.top - gap - p.height;
  const y = above >= 4 ? above : b.bottom - a.top + gap;
  Object.assign(pill.style, { left: p.left - a.left + "px", top: y + "px", right: "auto", bottom: "auto", transform: "none" });
}
function keptPillAt(): { x: number; y: number } | null {
  try {
    const v = JSON.parse(localGet(PILL_AT_KEY) ?? "null") as { fx?: unknown; fy?: unknown } | null;
    if (!v || typeof v.fx !== "number" || typeof v.fy !== "number") return null;
    const a = app.getBoundingClientRect();
    return { x: v.fx * a.width, y: v.fy * a.height };
  } catch {
    return null;
  }
}
let gripDrag: { id: number; dx: number; dy: number } | null = null;
/** Whether the last press on the grip moved the tools: a press that did not is a tap, which says how to move them. */
let gripMoved = false;
const gripTip = el("p", { class: "pill-tip", text: "Drag here to move the tools. Arrow keys move them too.", attrs: { id: "pill-grip-tip" } });
gripTip.hidden = true;
app.append(gripTip);
const hideGripTip = (): void => {
  gripTip.hidden = true;
};
grip.addEventListener("click", () => {
  if (gripMoved) {
    gripMoved = false;
    return;
  }
  // Beside the grip, on the side with room; it goes at the next press anywhere.
  const a = app.getBoundingClientRect();
  const g = grip.getBoundingClientRect();
  gripTip.hidden = false;
  const w = gripTip.offsetWidth;
  const right = g.right - a.left + 8 + w <= a.width - 8;
  Object.assign(gripTip.style, { left: (right ? g.right - a.left + 8 : Math.max(8, g.left - a.left - 8 - w)) + "px", top: Math.max(8, g.top - a.top) + "px" });
  announce(gripTip.textContent ?? "");
  addEventListener("pointerdown", hideGripTip, { once: true, capture: true });
});
grip.addEventListener("pointerdown", (e) => {
  const r = pill.getBoundingClientRect();
  gripDrag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
  gripMoved = false;
  try {
    grip.setPointerCapture(e.pointerId);
  } catch {
    // Gone already: its up ends the drag.
  }
  e.preventDefault();
});
grip.addEventListener("pointermove", (e) => {
  if (gripDrag?.id !== e.pointerId) return;
  gripMoved = true;
  hideGripTip();
  const a = app.getBoundingClientRect();
  placePill({ x: e.clientX - a.left - gripDrag.dx, y: e.clientY - a.top - gripDrag.dy }, false);
});
const gripUp = (e: PointerEvent): void => {
  if (gripDrag?.id !== e.pointerId) return;
  gripDrag = null;
  if (pill.dataset.placed !== undefined) {
    const a = app.getBoundingClientRect();
    const r = pill.getBoundingClientRect();
    placePill({ x: r.left - a.left, y: r.top - a.top }, true);
    announce("The tools are moved.");
  }
};
grip.addEventListener("pointerup", gripUp);
grip.addEventListener("pointercancel", gripUp);
grip.addEventListener("keydown", (e) => {
  const d = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key];
  if (!d) return;
  e.preventDefault();
  const a = app.getBoundingClientRect();
  const r = pill.getBoundingClientRect();
  placePill({ x: r.left - a.left + d[0]!, y: r.top - a.top + d[1]! }, true);
  hideGripTip();
});
placePill(keptPillAt(), false);
addEventListener("resize", () => placePill(keptPillAt(), false));

pillReady = true;

/**
 * The pill's buttons say what is in hand, as the walk's do (hand-walk-tools.ts): the Pen shows its tip's icon and
 * is named by it ("Pen: pencil"); the Eraser's name says its way ("Eraser: precise"); Select picked again to stay
 * shows a lock and says so ("Select, stays on"). The menu's Select with the tools off the page too.
 */
function paintPillNames(): void {
  if (!pillReady) return;
  const penB = pill.querySelector<HTMLButtonElement>('[data-tool="pen"]');
  const tip = penNow.tip;
  if (penB !== null && penB.dataset.tip !== tip) {
    penB.replaceChildren(tipIcon(tip));
    penB.dataset.tip = tip;
  }
  penB?.setAttribute("aria-label", "Pen: " + TIP_WORDS[tip].toLowerCase());
  pill.querySelector('[data-tool="eraser"]')?.setAttribute("aria-label", "Eraser: " + (writingNow.eraserMode === "precise" ? "precise" : "whole strokes"));
  const stay = selectStay && tool === "select";
  for (const b of document.querySelectorAll<HTMLElement>('[data-tool="select"]')) {
    b.toggleAttribute("data-stay", stay);
    if (b.closest("#toolpill") !== null) b.setAttribute("aria-label", stay ? "Select, stays on" : "Select");
    else if (stay) b.setAttribute("aria-label", "Select, stays on");
    else b.removeAttribute("aria-label");
  }
}
// A small lock on Select, shown while it stays (canvas.css [data-stay]).
for (const b of document.querySelectorAll<HTMLElement>('[data-tool="select"]')) b.append(lockGlyph());
function lockGlyph(): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("class", "lock");
  s.setAttribute("viewBox", "0 0 12 12");
  s.setAttribute("aria-hidden", "true");
  const body = document.createElementNS(NS, "rect");
  for (const [k, v] of [["x", "2"], ["y", "5.5"], ["width", "8"], ["height", "5.5"], ["rx", "1.2"]]) body.setAttribute(k!, v!);
  const arc = document.createElementNS(NS, "path");
  arc.setAttribute("d", "M4 5.5V4a2 2 0 0 1 4 0v1.5");
  s.append(arc, body);
  return s;
}
paintPillNames();

/**
 * At rest the pill covers no writing: when the paper moves under it, or a result lands there, and the other side of
 * the screen is clearer, it goes to that side (overlay-rules.ts pillSide). Only on a wide screen, only while the
 * person has not put it somewhere themselves, and never while the pen is down.
 */
let pillRestTimer: ReturnType<typeof setTimeout> | null = null;
function pillAtRest(): void {
  if (!pillReady || pill.hidden || pill.dataset.placed !== undefined) return;
  if (pillRestTimer !== null) clearTimeout(pillRestTimer);
  pillRestTimer = setTimeout(settlePillSide, 350);
}
function settlePillSide(): void {
  pillRestTimer = null;
  if (pill.hidden || pill.dataset.placed !== undefined || live.size > 0) return;
  const a = app.getBoundingClientRect();
  if (a.width < NARROW) return;
  const p = pill.getBoundingClientRect();
  const now: "left" | "right" = pill.dataset.side === "right" ? "right" : "left";
  // The pill's box on each side, with room round it, in the app's pixels.
  const pad = 16;
  const at = (side: "left" | "right"): Box => {
    const x = side === now ? p.left - a.left : a.width - (p.right - a.left);
    return { x: x - pad, y: p.top - a.top - pad, w: p.width + 2 * pad, h: p.height + 2 * pad };
  };
  const hidden = hiddenInk();
  const under = (b: Box): number => {
    let n = 0;
    for (const pl of plates.values()) {
      if (!pl.el.isConnected) continue;
      const r = pl.el.getBoundingClientRect();
      if (r.width > 0 && overlaps(b, { x: r.left - a.left, y: r.top - a.top, w: r.width, h: r.height })) n++;
    }
    const lo = toCanvas(view, sheet.onSheet(b.x + a.left, b.y + a.top));
    const hi = toCanvas(view, sheet.onSheet(b.x + b.w + a.left, b.y + b.h + a.top));
    for (const st of board.strokes.inRect({ minX: Math.min(lo.x, hi.x), minY: Math.min(lo.y, hi.y), maxX: Math.max(lo.x, hi.x), maxY: Math.max(lo.y, hi.y) })) if (!hidden.has(st.meta.id)) n++;
    return n;
  };
  const side = pillSide(now, { left: under(at("left")), right: under(at("right")) });
  if (side === now) return;
  if (side === "right") pill.dataset.side = "right";
  else delete pill.dataset.side;
  clearOfMenu();
}
// The ≡ button moved to another corner: the pill goes back to its own place, clear of the button.
{
  const btn = document.querySelector<HTMLElement>(".menu-btn");
  if (btn) new MutationObserver(() => placePill(keptPillAt(), false)).observe(btn, { attributes: true, attributeFilter: ["data-side", "class", "style"] });
}

// ---- the eraser: its path and its ring (its two ways are erase.ts's, the walk's too) ----

/** Where the eraser was last, during a drag, so its path between readings is erased too. */
let eraseLast: { x: number; y: number } | null = null;
function eraseTrail(points: readonly { x: number; y: number }[], radius: number): { x: number; y: number }[] {
  const out = sweep(eraseLast, points, Math.max(radius / 2, 0.5 / view.scale));
  eraseLast = out.at(-1) ?? eraseLast;
  return out;
}

/** The eraser at one point over the strokes under it (erase.ts, the walk's too): one Board operation, or null when it changes nothing. */
function eraseOp(ids: readonly string[], at: { x: number; y: number }, radius: number, mode: EraserMode): Op | null {
  const strokes = ids.map((id) => board.strokes.get(id)).filter((s): s is Stroke => s !== undefined);
  const e = eraseReading(strokes, at, radius, mode, randomId);
  if (e.removed.length === 0) return null;
  if (e.added.length === 0) return board.removal([...e.removed]);
  return { kind: "batch", ops: [{ kind: "remove", strokes: placedStrokes(board, [...e.removed]) }, { kind: "add", strokes: e.added.map((stroke) => ({ stroke })) }] };
}

/** The eraser's ring at its real size: where the pen hovers, and where it erases. */
function drawEraserRing(c: CanvasRenderingContext2D, px: number): void {
  if (tool !== "eraser") return;
  const erasing = [...live.values()].some((l) => l.kind === "erase");
  const at = erasing ? eraseLast : hoverAt;
  if (!at) return;
  const r = eraserRadius(eraserLive ?? writingNow.toolSizes.eraser, view.scale);
  c.save();
  c.lineWidth = 1.5 * px;
  c.strokeStyle = colours.muted;
  c.globalAlpha = 0.85;
  c.beginPath();
  c.arc(at.x, at.y, r, 0, 2 * Math.PI);
  c.stroke();
  c.restore();
}

// ---- the selection's bar, at the selection: Convert…, Type here, Guides, Agent, Delete and ✕ ----

/** A box over nothing: kept, drawn, and offered Type here and Guides. */
function setSelectArea(box: { x: number; y: number; w: number; h: number }): void {
  selectArea = box;
  paintSelectBar();
  redrawMarks();
  announce("A box over nothing. Type here or Guides.");
}

selectMore.addEventListener("click", () => {
  selectMoreOpen = !selectMoreOpen;
  paintSelectBar();
  if (selectMoreOpen) selectSmooth.focus();
});

/**
 * The selection's one bar: which buttons show for what is selected. Move is by drag (or the arrow keys) for all.
 * - ink: Convert…, Type here, Guides, Agent, Delete, ✕; one stroke adds More (Smooth, Back to my ink);
 * - converted sections: Convert again… (one section), Type here (under it), Guides (over it), Agent, Delete, ✕;
 * - ink and sections together: Agent, Delete, ✕ (a mix is not converted at once);
 * - a box over nothing: Type here, Guides, ✕.
 */
function paintSelectBar(): void {
  const n = selected.size;
  const m = selSections.size;
  const empty = n + m === 0 && selectArea !== null;
  const ink = n > 0 && m === 0;
  const sections = m > 0 && n === 0;
  selectBar.hidden = n + m === 0 && !empty;
  selectBar.toggleAttribute("data-empty", empty);
  selectCount.textContent = empty ? "Empty box" : selectionWords(m, n);
  // On a phone the count shows as a small badge; the words above stay for a screen reader.
  must<HTMLElement>("#select-badge").textContent = empty ? "" : String(n + m);
  selectConvert.hidden = !(ink || (sections && m === 1));
  // For ink, the primary converts straight to the kind last chosen and says it; its chevron opens the sheet.
  const primary = convertPrimary(writingNow.convertKind ?? null);
  selectConvert.textContent = sections ? "Convert again…" : primary.label;
  selectConvert.setAttribute("aria-haspopup", sections || primary.direct === null ? "dialog" : "false");
  selectKinds.hidden = !(ink && primary.direct !== null);
  must<HTMLElement>("#select-convert-group").hidden = selectConvert.hidden;
  for (const id of ["#select-type", "#select-guides"]) must<HTMLElement>(id).hidden = !(ink || empty || (sections && m === 1));
  for (const id of ["#select-agent", "#select-delete"]) must<HTMLElement>(id).hidden = n + m === 0;
  paintFrameSwitch();
  // A section, or a mix with one: copied where its ink is, as one step.
  must<HTMLElement>("#select-duplicate").hidden = m === 0 || agentUi === null;
  // One stroke: it can be smoothed, and one that was cleaned up or smoothed can go back to the ink as written.
  const one = n === 1 && m === 0 ? board.strokes.get([...selected][0]!) : undefined;
  if (one === undefined) selectMoreOpen = false;
  selectMore.hidden = one === undefined;
  selectMore.setAttribute("aria-expanded", String(selectMoreOpen));
  selectSmooth.hidden = one === undefined || !selectMoreOpen;
  selectBack.hidden = one?.written === undefined || !selectMoreOpen;
  placeSelectBar();
}

/** The bar beside the selection on the screen (under it, else over it), the page's turn counted. */
function placeSelectBar(): void {
  const bar = must<HTMLElement>("#select-bar");
  const box = selectionBox();
  if (bar.hidden || !box) return;
  const stage = sheet.stage();
  const s = sheet.sheet();
  const corners = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].map(([x, y]) => sheetToStage(toScreen(view, { x: x!, y: y! }), s, stage));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const sel = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  // The stage's place inside what the bar is placed in.
  const main = must<HTMLElement>("#main").getBoundingClientRect();
  // The bar never covers the tools on the page: the room beside the pill is the room it has.
  let area = { x: 0, y: 0, w: stage.width, h: stage.height };
  if (!pill.hidden) {
    const p = pill.getBoundingClientRect();
    const px = p.left - main.left;
    const py = p.top - main.top;
    if (p.height > p.width) {
      if (px + p.width / 2 < stage.width / 2) area = { ...area, x: px + p.width, w: stage.width - px - p.width };
      else area = { ...area, w: px };
    } else if (py + p.height / 2 > stage.height / 2) area = { ...area, h: py };
    else area = { ...area, y: py + p.height, h: stage.height - py - p.height };
  }
  // Never wider than the room it has (on a phone beside the pill it wraps onto lines instead).
  bar.style.maxWidth = Math.max(160, Math.floor(area.w - 16)) + "px";
  const at = besideSelection({ w: bar.offsetWidth, h: bar.offsetHeight }, sel, area);
  const parent = (bar.offsetParent ?? document.body).getBoundingClientRect();
  Object.assign(bar.style, { left: Math.round(at.x + main.left - parent.left) + "px", top: Math.round(at.y + main.top - parent.top) + "px", bottom: "auto", transform: "none" });
}

/** How far under a section its "Type here" text starts, in page units. */
const TYPE_UNDER_GAP = 16;
must<HTMLButtonElement>("#select-type").addEventListener("click", () => {
  const box = selectionBox();
  if (!box) return;
  // Over ink or nothing, the text starts at the box; for a section, just under it, so the section stays as it is.
  const under = selSections.size > 0 && selected.size === 0;
  setSelection([]);
  afterSelectAction();
  openTextAt(under ? { x: box.x, y: box.y + box.h + TYPE_UNDER_GAP } : { x: box.x, y: box.y });
});
must<HTMLButtonElement>("#select-guides").addEventListener("click", () => {
  const box = selectionBox();
  if (!box) return;
  setSelection([]);
  // The guides are for writing inside: the pen comes back with them (unless Select stays).
  afterSelectAction();
  void guides.openOver({ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h });
});
must<HTMLButtonElement>("#select-agent").addEventListener("click", () => {
  // The selection stays: the agent acts on it.
  showAgent(defaultAgentMode(true), false);
});

// The canvas's help says how to turn the page by keys.
document.getElementById("canvas-help")?.append(" Two fingers twisting turn the page; [ and ] turn it by keys, and backslash stands it upright.");

// ---- start ---------------------------------------------------------------------------------------------

/** The view to open at: the place in the link, else the one this device kept, else the server's. */
function initialView(state: { view?: { x: number; y: number; zoom: number } } | undefined, kept: { x: number; y: number; zoom: number } | null): void {
  const at = parseAt(params.get("at"));
  const regionId = params.get("region");
  const r = regionId ? regions.get(regionId) : undefined;
  if (r) setView(regionView(r));
  else if (at) setView(centreOn(at, at.zoom ?? 1, size()));
  else if (kept) setView({ x: kept.x, y: kept.y, scale: kept.zoom });
  else if (state?.view) setView({ x: state.view.x, y: state.view.y, scale: state.view.zoom });
  if (r) handles.get(r.id)?.focus();
}

/**
 * Inside Zephium, the first open: until a sync round has pulled the notebook, the page says it is
 * coming. With the Mac away nothing is said: the notebook works here, and an action that needs the
 * Mac says so itself (log-ink.ts firstOpenWords). Nothing is moved from Safari: the Mac's log
 * already holds what Safari wrote, and the first pull brings it.
 */
function sayFirstOpen(s: AppletStatus | null): void {
  const applet = appletParts();
  if (applet === null) return;
  const words = firstOpenWords(applet.board.entries().length === 0, s);
  if (words === null) {
    if (offered === null) hideAppletNote();
    return;
  }
  showAppletNote(words);
}

if (appletParts() !== null) {
  // The first-open line ("This needs the Mac.") goes once the notebook holds something: the person
  // is writing, and the line must not sit over the convert sheet's button on a phone.
  appletParts()!.board.onChange(() => {
    if (offered === null && !appletNote.hidden && appletParts()!.board.entries().length > 0) hideAppletNote();
  });
  addEventListener("applet-sync", (e) => {
    const d = (e as CustomEvent<AppletStatus>).detail;
    if (device instanceof LogInk) device.noteStatus(d);
    if ((d?.pulled ?? 0) > 0) void pullInk().then(() => Promise.all([refreshCanvas(), loadPages(), noteProject.load()]));
    sayFirstOpen(d ?? null);
    showSync();
  });
  onMacChange((reachable) => {
    if (reachable === true) {
      macIsBack();
      offerWaiting();
      void checkLeanWaiting();
    }
  });
}

/**
 * The page's own first reads, while any is out: html[data-page-loading] (the start, the agent's state, the
 * explainers' counts). A test waits for it to go before it leaves the page, so it never cancels one of them.
 */
const pageRead = pageWork;

async function start(): Promise<void> {
  // The device's ink paints first, with no network; the server is asked only after.
  await openDevice();
  const applet = appletParts();
  if (applet !== null) {
    sayFirstOpen(device instanceof LogInk ? device.status : null);
    // A round now, so what other devices wrote comes in without waiting for the host's own.
    void applet.host.sync.now().catch(() => undefined);
  }
  // The touch choices kept on this device (inside ro, the host's kv): read, then used.
  void Promise.all([FINGER_KEY, PEN_SEEN_KEY, FINGER_HINT_KEY].map((k) => deviceKeep.load(k))).then(() => {
    fingerSetting = parseFinger(deviceKeep.get(FINGER_KEY));
    penSeen = penSeen || deviceKeep.get(PEN_SEEN_KEY) === "1";
    paintMoreSettings();
  });
  const canvasAsked = canvasReads.ask();
  const [, canvasAnswer] = await Promise.all([askSettings(), getJson(canvasPath(page)), pullInk(), loadPages(), loadReader(), noteProject.load(), deviceKeep.load(PAPER_NEW_KEY)]);
  if (settingsSaves.reached) {
    // The pen and all caps another device may have changed.
    writingChanged();
    foldKeptWidth();
    pageTools = settings.chrome.mode === "standard" || pillByDefault();
    applyMode();
  }
  // A page with no paper of its own takes the paper for new pages: this device's own (inside ro, just read from the
  // host's kv), else the one that may have come from another device.
  if (parsePaperChoice(localGet(paperKey(page))) === null) {
    const next = paperOf(null, forNewPaper(), parsePaper(localGet(PAPER_KEY)));
    if (next.colour !== paperChoice.colour || next.style !== paperChoice.style) {
      paperChoice = next;
      paperKind = next.style;
      applyPaper();
    }
  }
  paintSettings();
  support = supportFor(canvasAnswer.status);
  const state = support === "canvas" ? parseCanvas(canvasAnswer.body, page) : undefined;
  const took = state === undefined || purgedForGood ? null : takeCanvas(canvasAsked, state);
  canvasNote.hidden = support === "canvas";
  canvasNote.textContent = support === "strokes-only" ? "Sections, portals and converting need a newer Lära on your Mac." : support === "unreachable" ? "Lära on your Mac is not answering: sections made now wait on this device; portals and converting wait until it answers." : "";
  for (const b of toolButtons) if (b.dataset.tool === "section" || b.dataset.tool === "text") b.setAttribute("aria-disabled", String(!canKeepSections()));
  for (const b of toolButtons) if (b.dataset.tool === "portal") b.setAttribute("aria-disabled", String(support !== "canvas"));
  must<HTMLButtonElement>("#convert-view").setAttribute("aria-disabled", String(support !== "canvas"));
  if (support === "canvas") noteSections();
  // Sections marked and never filled are not kept on the page (one step: Undo brings them back).
  dropEmptySections();
  renderOverlay();
  // The neat drawings the agent laid on this page, and its conversation, from the Mac (or this device with the Mac off).
  if (support === "canvas" || (inApplet() && macReachable() === false)) void pageRead(agentUi?.load() ?? Promise.resolve()).catch(() => undefined);
  initialView(state, (await device?.loadView()) ?? null);
  if ([...regions.values()].some((r) => r.state === "converting")) startPolling();
  if (took?.again) rereadCanvas(true);
  if (applet !== null) offerWaiting();
  // The explainers made from this page's notes, for each card's count; read again when the page is shown again (back from making one).
  if (support === "canvas") void pageRead(loadExplainerGraph()).catch(() => undefined);
}
addEventListener("pageshow", (e) => {
  if (!(e as PageTransitionEvent).persisted) return;
  // Back from Settings: its Advanced choices may have changed.
  penInUseS = parsePenInUse(localGet(PEN_IN_USE_KEY));
  measuresOn = localGet(MEASURES_KEY) === "on";
  applyMeasures();
  if (support === "canvas") void loadExplainerGraph();
});

agentUi = createAgentPage({
  page,
  app: must<HTMLElement>("#app"),
  main: must<HTMLElement>("#main"),
  overlay,
  canvas: canvasEl,
  view: () => view,
  size,
  tool: () => tool,
  selectedStrokes: () => [...selected],
  insideSelection,
  regions: () => [...regions.values()],
  sectionName: (id) => {
    const r = regions.get(id);
    const n = r ? nameOf(r) : "a section";
    return n.startsWith("Section ") ? "s" + n.slice(1) : n;
  },
  refresh: async () => {
    // Inside Zephium a turn the Mac wrote comes by the log: a round pulls it first.
    const applet = appletParts();
    if (applet !== null && macReachable() !== false && (await syncRound(applet.host, SYNC_FIRST_MS))) await applet.board.refresh().catch(() => 0);
    await pullInk();
    await refreshCanvas();
  },
  convert: (region, want) => void convert(region, want as Want),
  record: (op) => {
    board.record(op);
    labelDirty = true;
    requestFrame();
  },
  redrawInk: () => redraw(),
  takePointer: (id) => {
    routes.delete(id);
    fingers.delete(id);
    gesture = fingerUp(gesture, view, id);
    panTrail = [];
  },
  client: pickAgentClient,
  pageText,
  pageAt: (x, y) => toCanvas(view, sheet.onSheet(x, y)),
  // A picked section shows its frame and its one handle; let go, it is only its content again.
  picked: (id) => {
    if (chosenSection === id) return;
    chosenSection = id;
    paintFrameSwitch();
    paintHandles();
    overlayDirty = true;
    redraw();
  },
});
agentUi.element.querySelector(".nt-head")?.after(agentMode.element);
canvasEl.dataset.view = "0.00,0.00,1.0000";
must<HTMLButtonElement>("#select-done").append(canvasIcon("close", true));
// On a phone these show as their icons, each named by its word (canvas.css); wider, as their words.
for (const [id, name] of [["#select-type", "type"], ["#select-guides", "guides"], ["#select-duplicate", "pages"], ["#select-agent", "agent"], ["#select-delete", "trash"]] as const) must<HTMLButtonElement>(id).prepend(canvasIcon(name, true));
measureCanvas();
applyMeasures();
applyPaper();
// Light or dark, by the system or by Settings: the canvas reads the stylesheet's colours again.
dark.addEventListener("change", () => requestAnimationFrame(readColours));
new MutationObserver(readColours).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
paintSettings();
paintPicks();
applyMode();
paintBack();
paintPortalBar();
updateLabel();
redraw();
void pageRead(start());
