/**
 * The mic button: speech to text into a text box, for talking to the tutor and for writing anywhere.
 *
 *   mountSpeechButton(field, { before?, after?, context? }) -> { button, line, start(), dispose() }
 *
 * One small round button (44 by 44) goes beside the box, and one line under it says what is happening; at rest the
 * line is hidden and the button is all there is. Tap to start and stop, or hold to talk, as Settings › Speech says.
 * Escape stops and throws the recording away. The words land at the box's caret. The first time, the line says
 * in one sentence where the voice goes and about what it costs; after each turn, what it cost.
 *
 * context() is the converted text of the page or section in view (never a picture of the ink); its names and terms
 * are sent only when "Use the page for spelling" is on. When this device cannot record (no microphone API, as in a
 * web view that is not a secure context) the button looks off (greyed, a slash through the mic, aria-disabled) and a
 * tap says so in one line ("No microphone here. Use the keyboard's mic key.") and puts the caret in the box; what the
 * keyboard's dictation types is still fixed when the box is left, and who fixes it waits behind one quiet tap.
 *
 * The turns themselves are speech-turn.ts; the plan and the words, speech-data.ts; where the calls go, speech-calls.ts.
 */
import { type Capture, costLine, fixerOf, type LevelMeter, type MediaDeps, mediaRecorderCapture, type Mic, type MicView, type PageTerms } from "tal";
import { el, getJson } from "./dom.ts";
import { appletParts } from "./applet-boot.ts";
import { connectionsOf, type DeviceHost, keptSettings } from "./device-models.ts";
import { inApplet, macReachable, send } from "./transport.ts";
import { type Answer, deviceCalls, macCalls, type SpeechCalls, type SpeechConnections } from "./speech-calls.ts";
import { API_SPEECH, checkedSpeech, contextTerms, type DeviceConnection, insertAt, NO_MICROPHONE, planSpeech, readSpeechWire, SPEECH_CACHE_KEY, SPEECH_OWN_KEY, type SpeechPlan, speechEnv, type SpeechWire, type Where, withSpeechSettings } from "./speech-data.ts";
import { foldSettings, type LoggedEntry } from "lara-delat";
import type { SpeechSettings } from "tal";
import { createTurns, type Turns } from "./speech-turn.ts";
import { dictateBrief, doneCostWords, listeningBrief, listeningWords } from "./speech-brief.ts";
import { deviceKeep } from "./device-keep.ts";

export interface SpeechButtonOptions {
  /** The button goes just before this element (the box's send button); after the box when left out. */
  readonly before?: Element | null;
  /** The line goes just after this element (the box's row); after the button's parent when left out. */
  readonly after?: Element | null;
  /** The converted text of the page or section in view, for spelling; "" when there is none. */
  readonly context?: () => string;
}

export interface SpeechButton {
  readonly button: HTMLButtonElement;
  readonly line: HTMLElement;
  /** Starts a turn now, as a tap would (the menu's "Dictate" item). */
  start(): void;
  /** Stops any turn and removes the button and its line. */
  dispose(): void;
}

// ---- what the Mac says, kept for when it is off ------------------------------------------------------

let setup: Promise<{ wire: SpeechWire | null; mac: boolean }> | null = null;
let setupAt = 0;
/** How long the Mac's answer is used before it is asked again. */
const SETUP_MS = 60_000;

function readCache(): SpeechWire | null {
  try {
    const text = globalThis.localStorage?.getItem(SPEECH_CACHE_KEY);
    return text ? readSpeechWire(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

/** The Mac's speech settings and what it has, or the copy kept on this device when it does not answer. */
export function speechSetup(fresh = false): Promise<{ wire: SpeechWire | null; mac: boolean }> {
  if (setup !== null && !fresh && Date.now() - setupAt < SETUP_MS) return setup;
  setupAt = Date.now();
  setup = getJson(API_SPEECH).then((a) => {
    const wire = a.status === 200 ? readSpeechWire(a.body) : null;
    if (wire !== null) {
      try {
        globalThis.localStorage?.setItem(SPEECH_CACHE_KEY, JSON.stringify(a.body));
      } catch {
        // a full or missing store keeps no copy
      }
      return { wire, mac: true };
    }
    // The Mac is off: its last answer, with the settings the log holds now (a change made on another device).
    const cached = readCache();
    return { wire: cached === null ? null : withSpeechSettings(cached, loggedSpeech()), mac: false };
  });
  return setup;
}

/** Settings › Speech as the log holds them (inside Zephium, with the Mac off), when they pass Lära's rule; else null. */
function loggedSpeech(): SpeechSettings | null {
  const board = appletParts()?.board as { entries?: () => readonly LoggedEntry[] } | undefined;
  if (board?.entries === undefined) return null;
  try {
    return checkedSpeech(foldSettings(board.entries()).speech);
  } catch {
    return null;
  }
}

/**
 * This device's own speech settings ("Only on this device"), when it keeps them and they pass; else null. Kept in
 * localStorage in a browser and in the host's kv inside ro (device-keep.ts): read with loadOwnSpeech() first.
 */
export function ownSpeech(): SpeechSettings | null {
  try {
    const text = deviceKeep.get(SPEECH_OWN_KEY);
    return text ? checkedSpeech(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

/** Reads this device's own speech settings where they are kept (inside ro, the host's kv; once). */
export const loadOwnSpeech = async (): Promise<SpeechSettings | null> => (await deviceKeep.load(SPEECH_OWN_KEY), ownSpeech());

/** Keeps (or with null, forgets) this device's own speech settings; false when the device could not keep them. */
export function keepOwnSpeech(settings: SpeechSettings | null): Promise<boolean> {
  return deviceKeep.set(SPEECH_OWN_KEY, settings === null ? null : JSON.stringify(settings));
}

/** This device's connections in Zephium (names and hosts), or none in a browser. */
async function deviceConnections(): Promise<DeviceConnection[]> {
  const c = connectionsOf((appletParts()?.host ?? null) as unknown as DeviceHost | null);
  if (c === null) return [];
  try {
    return (await c.list()).map((x) => ({ name: x.name, host: x.host }));
  } catch {
    return [];
  }
}

/** Both are needed to record: the microphone (only in a secure context) and a recorder. */
export const canRecord = (): boolean => typeof globalThis.navigator?.mediaDevices?.getUserMedia === "function" && typeof globalThis.MediaRecorder === "function";

// ---- recording -----------------------------------------------------------------------------------

/** The level of the voice from an AnalyserNode: the RMS of the time-domain samples, 0 to 1. None when the stream is not one. */
function analyserMeter(stream: unknown): LevelMeter {
  try {
    const Ctx = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx === undefined) throw new Error("no audio context");
    const ctx = new Ctx();
    const source = ctx.createMediaStreamSource(stream as MediaStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    return {
      level() {
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += v * v;
        return Math.min(1, Math.sqrt(sum / data.length) * 4);
      },
      close() {
        source.disconnect();
        void ctx.close().catch(() => undefined);
      },
    };
  } catch {
    return { level: () => 0, close: () => undefined };
  }
}

function realCapture(): Capture {
  const md = globalThis.navigator?.mediaDevices;
  const deps: MediaDeps = {
    ...(typeof md?.getUserMedia === "function" ? { getUserMedia: (c: { readonly audio: true }) => md.getUserMedia(c) } : {}),
    isTypeSupported: (t) => typeof MediaRecorder === "function" && typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(t),
    createRecorder: (stream, options) => new MediaRecorder(stream as MediaStream, options.mimeType !== undefined ? { mimeType: options.mimeType } : {}) as never,
    now: () => performance.now(),
    meter: analyserMeter,
  };
  return mediaRecorderCapture(deps);
}

// ---- the look --------------------------------------------------------------------------------------

/** Its own look wins over a form's button rules (the canvas editor's `.fix button`), so the selectors are made strong. */
const B = ":root button.speech-btn.speech-btn";
const STYLE = [
  B + "{flex:none;position:relative;width:44px;height:44px;min-width:44px;min-height:44px;border-radius:50%;border:1px solid var(--line-2);background:var(--surface);color:var(--ink);display:inline-grid;place-items:center;padding:0;cursor:pointer;touch-action:manipulation;-webkit-user-select:none;user-select:none}",
  B + " svg{width:22px;height:22px}",
  B + ".on{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}",
  B + " .lvl{position:absolute;inset:-5px;border-radius:50%;border:2px solid var(--accent);opacity:0;transform:scale(calc(1 + var(--lvl, 0) * .22));transition:transform .08s linear;pointer-events:none}",
  B + ".on .lvl{opacity:.55}",
  B + "[aria-busy=true]{opacity:.75}",
  // No microphone here: plainly off, never the filled look of a main action; the slash says why at a glance.
  B + "[aria-disabled=true]{background:transparent;color:var(--ink-3);border-color:var(--line-2);cursor:default}",
  B + " .slash{display:none}",
  B + "[aria-disabled=true] .slash{display:inline}",
  "@media (prefers-reduced-motion:reduce){" + B + " .lvl{transform:none;transition:none}}",
  ".speech-line{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin:6px 2px 0;font-size:14px;line-height:1.35;color:var(--ink-2)}",
  ".speech-line[hidden]{display:none}",
  ".speech-line .t{flex:1 1 14em;min-width:0}",
  ".speech-line .btn{min-height:44px}",
  // While listening: the time, then where the voice goes and about what it costs as one quiet tap for the whole sentence.
  ".speech-line[data-phase=listening] .t{flex:0 1 auto}",
  ".speech-line .speech-where{min-height:44px;padding:0;border:0;background:none;color:var(--ink-2);font:inherit;text-decoration:underline dotted;text-underline-offset:3px;cursor:pointer}",
  ".speech-line [data-speech=cancel]{margin-left:auto}",
  ".speech-line .speech-more{flex:1 0 100%;margin:0}",
  ".speech-line .speech-where[hidden],.speech-line .speech-more[hidden]{display:none}",
].join("\n");

function addStyle(): void {
  if (document.getElementById("speech-style") !== null) return;
  document.head.append(el("style", { attrs: { id: "speech-style" }, text: STYLE }));
}

const SVG = "http://www.w3.org/2000/svg";
/** The microphone, as the button and the menu's "Dictate" item show it. */
export function micIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const parts: [string, Record<string, string>][] = [
    ["rect", { x: "9", y: "3", width: "6", height: "11", rx: "3" }],
    ["path", { d: "M5.5 11a6.5 6.5 0 0 0 13 0" }],
    ["path", { d: "M12 17.5V21" }],
  ];
  for (const [tag, attrs] of parts) {
    const s = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "1.8");
    s.setAttribute("stroke-linecap", "round");
    svg.append(s);
  }
  return svg;
}

// ---- the device's own spend, with the Mac off ----------------------------------------------------------

export const SPEECH_DEVICE_KEY = "lara.speech.device";

async function noteDeviceTurn(mic: Mic): Promise<void> {
  const kv = appletParts()?.host.kv;
  if (kv === undefined) return;
  const usd = mic.costs.reduce((n, c) => n + (c.usd ?? 0), 0);
  const day = new Date().toDateString();
  const kept = (await kv.get(SPEECH_DEVICE_KEY).catch(() => null)) as { day?: unknown; usd?: unknown; turns?: unknown } | null;
  const same = kept !== null && kept.day === day && typeof kept.usd === "number" && typeof kept.turns === "number";
  await kv.set(SPEECH_DEVICE_KEY, { day, usd: (same ? (kept.usd as number) : 0) + usd, turns: (same ? (kept.turns as number) : 0) + 1 } as never).catch(() => undefined);
}

// ---- the button --------------------------------------------------------------------------------------

let ids = 0;

export function mountSpeechButton(field: HTMLTextAreaElement | HTMLInputElement, options: SpeechButtonOptions = {}): SpeechButton {
  addStyle();
  const n = ++ids;
  const lvl = el("span", { class: "lvl", attrs: { "aria-hidden": "true" } });
  const icon = micIcon();
  const slash = document.createElementNS(SVG, "path");
  slash.setAttribute("class", "slash");
  for (const [k, v] of Object.entries({ d: "M4 3.5l16 17", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round" })) slash.setAttribute(k, v);
  icon.append(slash);
  /** Nothing can be recorded here: the button is shown off, and a tap only readies the keyboard's own dictation. */
  const noMic = !canRecord();
  const button = el("button", { class: "speech-btn", attrs: { type: "button", "aria-label": noMic ? "Microphone" : "Start talking", "data-speech": "mic", "aria-describedby": "speech-t-" + n, ...(noMic ? { "aria-disabled": "true" } : {}) } }, [icon, lvl]);
  const words = el("span", { class: "t", attrs: { id: "speech-t-" + n, role: "status", "aria-live": "polite" } });
  const cancel = el("button", { class: "btn quiet", text: "Discard", attrs: { type: "button", "data-speech": "cancel" } });
  // While listening: "to Together · about $0.0009", and on a tap the whole line of what is sent where and the estimate.
  const more = el("span", { class: "speech-more small", attrs: { id: "speech-more-" + n, "data-speech": "more" } });
  more.hidden = true;
  const whereButton = el("button", { class: "speech-where", attrs: { type: "button", "data-speech": "where", "aria-expanded": "false", "aria-controls": "speech-more-" + n } });
  whereButton.hidden = true;
  whereButton.addEventListener("click", () => {
    const open = whereButton.getAttribute("aria-expanded") !== "true";
    whereButton.setAttribute("aria-expanded", String(open));
    more.hidden = !open;
  });
  const line = el("p", { class: "speech-line", attrs: { "data-speech": "line" } }, [words, whereButton, cancel, more]);
  line.hidden = true;
  if (options.before?.parentElement) options.before.parentElement.insertBefore(button, options.before);
  else field.after(button);
  if (options.after) options.after.after(line);
  else (button.parentElement ?? field).after(line);

  // The copy the Mac last gave, so the button is right at rest before the Mac is asked again.
  let wire: SpeechWire | null = readCache();
  let mac = false;
  let where: Where = { macReachable: false, deviceConnections: [], audioCapture: canRecord() };
  let plan: SpeechPlan = planSpeech(null, speechEnv(null, where), 0);
  let terms: PageTerms = { terms: [], prompt: "", keyterms: [] };
  let calls: SpeechCalls | null = null;
  let touched = false;
  let deviceCap = 200_000;
  /** The Mac is asked at the first touch of the box or the button, not when the page opens. */
  let loaded: Promise<void> | null = null;
  let ready = false;
  const ensure = (): Promise<void> => (loaded ??= refresh().then(() => void (ready = true)));

  const refresh = async (fresh = false): Promise<void> => {
    const [s, own] = await Promise.all([speechSetup(fresh), loadOwnSpeech()]);
    // This device's own settings, when it keeps them, over the shared ones; they go with each call to the Mac.
    wire = s.wire === null ? null : withSpeechSettings(s.wire, own);
    mac = s.mac && macReachable() !== false;
    where = { macReachable: mac, deviceConnections: inApplet() ? await deviceConnections() : [], audioCapture: canRecord() };
    const host = appletParts()?.host as unknown as DeviceHost | undefined;
    if (host !== undefined) deviceCap = (await keptSettings(host).catch(() => null))?.capTokens ?? deviceCap;
    replan();
  };

  const replan = (): void => {
    terms = contextTerms(options.context?.() ?? "", wire?.settings.sendContext ?? false);
    plan = planSpeech(wire, speechEnv(wire, where), terms.prompt.length);
    if (!plan.sendsContext) terms = { terms: [], prompt: "", keyterms: [] };
    calls = callsFor(plan);
  };

  const callsFor = (p: SpeechPlan): SpeechCalls | null => {
    if (p.route.via === "system" && p.fixVia === null) return null;
    const viaDevice = p.route.via === "device" || p.fixVia === "device";
    const mc = macCalls({
      post: async (path, body): Promise<Answer> => {
        try {
          const res = "form" in body ? await send(path, { method: "POST", form: body.form }) : await send(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: body.json });
          return { status: res.status, body: await res.json().catch(() => null) };
        } catch {
          return { status: null, body: null };
        }
      },
      inApplet: inApplet(),
      terms: () => terms,
      own: ownSpeech,
    });
    if (!viaDevice) return mc;
    const host = appletParts()?.host as unknown as (DeviceHost & { connections?: SpeechConnections }) | undefined;
    const conns = connectionsOf(host ?? null) as SpeechConnections | null;
    const connection = p.route.via === "device" ? p.route.connection : where.deviceConnections.find((c) => c.host === "openrouter.ai")?.name;
    if (host === undefined || conns === null || connection === undefined) return mc;
    const dc = deviceCalls({
      host: conns,
      events: globalThis as unknown as Window,
      connection,
      listener: p.listener,
      fixer: p.fixerModel,
      fixPrice: p.fixer.price,
      ...(wire?.settings.language !== undefined ? { language: wire.settings.language } : {}),
      terms: () => terms,
      kv: host.kv,
      capTokens: () => deviceCap,
    });
    return { transcribe: p.route.via === "device" ? dc.transcribe : mc.transcribe, fix: p.fixVia === "device" ? dc.fix : mc.fix };
  };

  const render = (v: MicView, mic: Mic): void => {
    // Before the Mac's answer is first read (at the first touch), the button is named for what this device can do.
    // No microphone: one name, off, never pressed; the line says why and what to do.
    button.setAttribute("aria-label", noMic ? "Microphone" : !ready && wire === null && mic.phase.at === "idle" ? "Start talking" : v.label);
    if (!noMic && (plan.config.mode === "tap-to-toggle" || plan.config.system)) button.setAttribute("aria-pressed", String(v.pressed));
    else button.removeAttribute("aria-pressed");
    button.setAttribute("aria-busy", String(v.busy));
    const listening = mic.phase.at === "listening" || (mic.phase.at === "dictate" && !noMic);
    button.classList.toggle("on", listening);
    button.style.setProperty("--lvl", String(v.level ?? 0));
    // A chosen listener that cannot run here is said once, with the turn it falls back on.
    const note = !noMic && plan.note !== null && (mic.phase.at === "dictate" || (mic.phase.at === "failed" && plan.config.system)) ? plan.note + " " : "";
    // Listening with a voice that leaves the device: the time, and the short where-and-cost; the rest on a tap.
    const contextChars = plan.sendsContext ? terms.prompt.length : 0;
    const fixName = plan.fixVia === null ? "" : plan.fixer.id === "harness" ? "Claude Code" : (plan.fixerModel?.name ?? "the chat model");
    const brief =
      mic.phase.at === "listening" && !plan.config.system
        ? listeningBrief(plan.listener, plan.fixVia === null ? fixerOf("none") : plan.fixer, plan.config.maxSeconds, contextChars)
        : mic.phase.at === "dictate" && noMic
          ? dictateBrief(fixName, plan.fixer, plan.config.maxSeconds, contextChars)
          : "";
    // The cost of a finished turn, once, in plain words ("Under a cent.").
    const said = mic.phase.at === "done" ? v.status.replace(costLine(mic.costs), doneCostWords(mic.costs)).trim() : v.status;
    const status =
      mic.phase.at === "listening" && brief !== ""
        ? note + listeningWords(mic.phase.elapsedMs, plan.config.maxSeconds)
        : mic.phase.at === "dictate" && noMic
          ? (plan.note ?? NO_MICROPHONE)
          : note + said;
    words.textContent = status;
    whereButton.hidden = brief === "";
    if (brief !== "") {
      whereButton.textContent = brief;
      whereButton.setAttribute("aria-label", brief + ". Show what is sent where");
      more.textContent = [plan.config.disclosure, plan.config.estimate].filter((s) => s !== "").join(" ");
    } else {
      whereButton.setAttribute("aria-expanded", "false");
      more.hidden = true;
    }
    // Dictation ends with the mic or by leaving the box: no second "Done" beside them.
    cancel.hidden = !v.canCancel || mic.phase.at === "dictate";
    // While listening it throws the recording away; after, it stops the call.
    cancel.textContent = mic.phase.at === "listening" || mic.phase.at === "asking-permission" ? "Discard" : mic.phase.at === "dictate" ? "Done" : "Stop";
    line.hidden = status.trim() === "" && cancel.hidden;
    line.dataset.phase = mic.phase.at;
  };

  const turns: Turns = createTurns({
    config: () => {
      replan();
      return plan.config;
    },
    capture: () => (plan.listener.capture === "audio" && canRecord() ? realCapture() : null),
    transcribe: (clip, signal) => (calls ?? macCalls({ post: async () => ({ status: null, body: null }), inApplet: false, terms: () => terms })).transcribe(clip, signal),
    fix: (raw, signal) => calls!.fix(raw, signal),
    field: {
      value: () => field.value,
      insert(text, range) {
        const v = field.value;
        let start = range?.start ?? (touched ? (field.selectionStart ?? v.length) : v.length);
        let end = range?.end ?? (touched ? (field.selectionEnd ?? start) : v.length);
        const put = range !== undefined ? { value: v.slice(0, start) + text + v.slice(end), caret: start + text.length } : insertAt(v, start, end, text);
        field.value = put.value;
        start = end = put.caret;
        field.setSelectionRange(start, end);
        touched = true;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      },
      focus: () => field.focus(),
    },
    render,
    frame: (fn) => {
      const id = requestAnimationFrame(fn);
      return () => cancelAnimationFrame(id);
    },
    onTurn: (mic) => {
      if (plan.route.via === "device" || plan.fixVia === "device") void noteDeviceTurn(mic);
    },
  });

  // Events wait, in order, only until the Mac's answer is first read.
  let chain: Promise<void> = Promise.resolve();
  const act = (event: Parameters<Turns["send"]>[0]): void => {
    if (ready) return turns.send(event);
    chain = chain.then(ensure).then(() => turns.send(event));
  };

  // The caret: where the person last was in the box.
  for (const t of ["focus", "select", "keyup", "pointerup"]) field.addEventListener(t, () => (touched = true));
  for (const t of ["focus", "pointerenter"]) {
    field.addEventListener(t, () => void ensure());
    button.addEventListener(t, () => void ensure());
  }
  // Dictation is done when the box is left for anything but this button.
  field.addEventListener("blur", (e) => {
    if ((e as FocusEvent).relatedTarget !== button) turns.left();
  });

  const hold = (): boolean => plan.config.mode === "push-to-talk" && !plan.config.system;
  let held = false;
  button.addEventListener("pointerdown", (e) => {
    if (!hold() || e.button !== 0) return;
    e.preventDefault();
    held = true;
    button.setPointerCapture?.(e.pointerId);
    act({ type: "press" });
  });
  const letGo = (): void => {
    if (!held) return;
    held = false;
    act({ type: "release" });
  };
  button.addEventListener("pointerup", letGo);
  button.addEventListener("pointercancel", letGo);
  button.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return;
    if (!hold() || (e.key !== " " && e.key !== "Enter")) return;
    e.preventDefault();
    if (!e.repeat && !held) {
      held = true;
      act({ type: "press" });
    }
  });
  button.addEventListener("keyup", (e) => {
    if (hold() && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      letGo();
    }
  });
  button.addEventListener("click", (e) => {
    // Hold to talk is pointers and keys; a click is the tap of tap to toggle (and of dictation).
    if (hold()) return e.preventDefault();
    act({ type: "toggle" });
  });
  const escape = (e: KeyboardEvent): void => {
    const at = turns.mic.phase.at;
    if (e.key !== "Escape" || at === "idle") return;
    // A finished turn's line goes quietly; Escape goes on to close what it closes.
    if (at === "done" || at === "failed") return void turns.send({ type: "dismiss" });
    e.preventDefault();
    e.stopPropagation();
    turns.send({ type: "cancel" });
    button.focus();
  };
  // Escape stops a turn wherever the focus is (a tap does not move the focus to a button in Safari), before a sheet takes it to close.
  const busy = (): boolean => ["asking-permission", "listening", "transcribing", "fixing"].includes(turns.mic.phase.at);
  const onKey = (e: KeyboardEvent): void => {
    if (busy() || e.target === button || e.target === field || line.contains(e.target as Node)) escape(e);
  };
  document.addEventListener("keydown", onKey, true);
  cancel.addEventListener("click", () => {
    turns.send({ type: "cancel" });
    button.focus();
  });

  return {
    button,
    line,
    start() {
      void ensure().then(() => turns.start());
    },
    dispose() {
      turns.dispose();
      document.removeEventListener("keydown", onKey, true);
      button.remove();
      line.remove();
    },
  };
}
