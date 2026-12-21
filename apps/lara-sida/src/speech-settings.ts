/**
 * Settings › Speech: every choice the owner makes for speech to text, each with its price and where it runs, and in
 * one plain line what is sent where. Apple dictation is always first and cannot be taken away. The listener and the
 * fixer are on the first level with "Use the page for spelling"; the language, the longest recording, hold or tap,
 * and the "About this device" line wait in one closed More. The choices are kept on the Mac (PUT /api/speech/settings),
 * so a device shows the copy it last saw when the Mac is off, and says so.
 */
import { APPLE_DICTATION, fixerAvailability, fixerOf, type ListenerSpec, listenerAvailability, type SpeechSettings } from "tal";
import { type FixerModel, SPEECH_CHAT_PROVIDERS } from "lara-delat";
import { el, ok, sendJson } from "./dom.ts";
import { createReads, inTurn } from "./fresh-reads.ts";
import { plainPrice, providerWords } from "lara-delat";
import { canRecord, keepOwnSpeech, loadOwnSpeech, ownSpeech, speechSetup } from "./speech-button.ts";
import { API_SPEECH_SETTINGS, fixerPriceWords, priceWords, speechEnv, type SpeechWire, withSpeechSettings } from "./speech-data.ts";
import { appletParts } from "./applet-boot.ts";
import { connectionsOf, type DeviceHost } from "./device-models.ts";
import { inApplet } from "./transport.ts";

/** Where a listener does its work, in a few words. */
export function whereRuns(spec: ListenerSpec): string {
  const ep = spec.endpoint;
  if (ep === undefined) return "on this device, or Apple's servers as your device's settings say";
  if (ep.host === "openrouter.ai") return "on Together, through OpenRouter";
  if (ep.host === "api.openai.com") return "at OpenAI";
  return "at " + ep.host;
}

/** A choice that cannot run here says what it needs, shortly; ro's own Settings named as such. */
const notHere = (needs: string): string => "not ready here: " + needs.charAt(0).toLowerCase() + needs.slice(1).replace(/\.$/, "").replace("as a connection on this device", "as a connection in ro");

const LANGUAGES: readonly [string, string][] = [["", "Detect it"], ["en", "English"], ["sv", "Svenska"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"]];
const LENGTHS: readonly [number, string][] = [[30, "30 seconds"], [60, "1 minute"], [120, "2 minutes"], [300, "5 minutes"], [600, "10 minutes"]];

/** "This device": what it offers for recording, in plain words, for whoever finds the microphone missing. */
export function deviceLine(scope: { readonly isSecureContext?: boolean; readonly navigator?: { readonly mediaDevices?: unknown } }, recorder: string): string {
  const yes = (b: boolean): string => (b ? "yes" : "no");
  return "This device: secure page " + yes(scope.isSecureContext === true) + ", microphone access " + yes(typeof scope.navigator?.mediaDevices === "object" && scope.navigator.mediaDevices !== null) + ", recording " + yes(recorder === "function") + ".";
}

export function mountSpeechSettings(sect: HTMLElement): void {
  const body = el("div", { attrs: { id: "speech-body" } });
  const said = el("p", { class: "small muted", attrs: { id: "speech-said", role: "status" } });
  // One offer under what was said: keep the last change on this device only, or share this device's own.
  const offer = el("button", { class: "btn", attrs: { type: "button", id: "speech-offer" } });
  offer.hidden = true;
  sect.append(body, said, offer);
  sect.hidden = false;
  if (document.getElementById("speech-settings-style") === null) {
    // The page-text switch is 44 px tall to press, its track drawn 32 px as every switch here.
    document.head.append(el("style", { attrs: { id: "speech-settings-style" }, text: "#speech-ctx{height:44px;margin:0;padding:6px 0;background-clip:content-box;border-radius:16px/22px}#speech-ctx:after{top:9px}" }));
  }
  // The arrow keys go round a list, as the radio pattern says; WebKit stops at the ends by itself.
  body.addEventListener("keydown", (e) => {
    const r = e.target;
    if (!(r instanceof HTMLInputElement) || r.type !== "radio" || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (next === 0) return;
    const group = [...body.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter((x) => x.name === r.name && !x.disabled);
    const at = group.indexOf(r);
    const end = next === 1 ? at === group.length - 1 : at === 0;
    if (!end || group.length < 2) return;
    e.preventDefault();
    const to = group[next === 1 ? 0 : group.length - 1]!;
    to.focus();
    to.click();
  });
  let wire: SpeechWire | null = null;
  /** The Mac's own (shared) settings, under this device's own when it keeps them. */
  let shared: SpeechSettings | null = null;
  let mac = false;
  /** The shared settings before the last change, for "Only on this device" to put back on the other devices. */
  let before: SpeechSettings | null = null;
  const offering = (kind: "only-here" | "everywhere" | null): void => {
    offer.hidden = kind === null;
    if (kind !== null) {
      offer.textContent = kind === "only-here" ? "Only on this device" : "Use everywhere";
      offer.dataset.offer = kind;
    }
  };
  /** The settings, read and written: ones from before a choice are not shown after it (fresh-reads.ts). */
  const reads = createReads();
  /**
   * The choices, one after another: a PUT carries all the settings, so each is built at its turn, from what the one before
   * it left. While any waits nothing is drawn, so no control goes back to what it was before the person's choice.
   */
  const turn = inTurn();
  let waiting = 0;
  /** `work` says what is drawn after it: the Mac's settings read again, this device's own over the ones read last, or, nothing changed, the ones held. */
  const change = async (work: () => Promise<"read" | "own" | "failed">): Promise<void> => {
    waiting += 1;
    const did = await turn(work).finally(() => (waiting -= 1));
    if (did !== "failed") await load(did === "read");
    else if (waiting === 0) draw();
  };
  const putShared = async (next: SpeechSettings): Promise<string | null> => {
    const answer = await reads.write(sendJson("PUT", API_SPEECH_SETTINGS, JSON.stringify({ settings: next })));
    if (ok(answer)) {
      // The Mac has them: the next choice is made on these, though the read after this one is still out.
      shared = next;
      if (wire !== null && ownSpeech() === null) wire = withSpeechSettings(wire, next);
      return null;
    }
    const message = (answer.body as { message?: unknown } | null)?.message;
    return answer.status === null ? "Lära on your Mac is not answering, so this was not kept." : typeof message === "string" ? message : "That was not kept. Try again.";
  };
  offer.addEventListener("click", () => {
    const onlyHere = offer.dataset.offer === "only-here";
    void change(async () => {
      if (onlyHere) {
        const mine = now();
        const failed = before === null ? null : await putShared(before);
        if (failed !== null) {
          said.textContent = failed;
          offering(null);
          return "failed";
        }
        const kept = await keepOwnSpeech(mine);
        said.textContent = kept ? "Kept on this device only. Your other devices keep the settings before." : "This device could not keep it. Try again.";
        offering(kept ? "everywhere" : null);
        return "read";
      }
      const mine = ownSpeech();
      const failed = mine === null ? null : await putShared(mine);
      if (failed !== null) {
        said.textContent = failed;
        offering(null);
        return "failed";
      }
      await keepOwnSpeech(null);
      offering(null);
      said.textContent = "Saved for all your devices.";
      return "read";
    });
  });

  /** One name for one thing on the page: the Claude "plan" as in Models, and an unknown price said shortly. */
  const plain = (line: string): string => line.replace("price not known yet; each turn's cost shows after it", "price not known").replace("Claude subscription", "Claude plan").replace("on your subscription", "on your Claude plan");
  const radio = (group: string, value: string, checked: boolean, title: string, lines: readonly string[], onPick: () => void): HTMLLIElement => {
    const id = group + "-" + value.replace(/[^a-z0-9]+/gi, "-");
    const input = el("input", { attrs: { type: "radio", name: group, id, value } });
    input.checked = checked;
    input.disabled = !mac;
    input.addEventListener("change", onPick);
    return el("li", {}, [input, el("label", { attrs: { for: id } }, [el("b", { text: title }), el("span", { class: "small muted", text: lines.map(plain).join(" · "), attrs: { style: "display:block" } })])]);
  };

  /** One choice: `next` makes the new settings from the ones held at its turn. */
  const save = (next: (now: SpeechSettings) => SpeechSettings, words: string): Promise<void> =>
    change(async () => {
      const chosen = next(now());
      // This device keeps its own: the change stays here.
      if (ownSpeech() !== null) {
        const kept = await keepOwnSpeech(chosen);
        if (kept && wire !== null) wire = withSpeechSettings(wire, chosen);
        said.textContent = kept ? words + " On this device only." : "This device could not keep it. Try again.";
        offering("everywhere");
        return "own";
      }
      const was = shared;
      const failed = await putShared(chosen);
      if (failed !== null) {
        said.textContent = failed;
        offering(null);
        return "failed";
      }
      before = was;
      said.textContent = words;
      offering("only-here");
      return "read";
    });

  /** The settings as last read or acknowledged. */
  const now = (): SpeechSettings => wire!.settings;

  /**
   * Draws again into the nodes already there (see morph), so the control in use keeps its focus and its place for a
   * screen reader while an arrow key walks a list and each choice is saved and drawn.
   */
  const draw = (): void => {
    const next = el("div", {}, drawn());
    morphChildren(body, next);
  };

  const drawn = (): Node[] => {
    if (wire === null) {
      return [el("p", { text: "Speech settings are kept on your Mac, and it is not answering now. Apple dictation still works: tap the microphone key on the keyboard." })];
    }
    const w = wire;
    const s = w.settings;
    const env = speechEnv(w, { macReachable: mac, deviceConnections: deviceConns, audioCapture: canRecord() });
    const chosen = w.listener;
    // Who listens and fixes, and what each costs, are said in Models' Listening and Fixing rows; here are the choices.

    // Who listens: Apple dictation first, always there.
    const listeners = [APPLE_DICTATION, ...w.listeners.filter((l) => l.id !== "apple-dictation")];
    const lrows = listeners.map((l) => {
      const a = listenerAvailability(l, env);
      const lines = [plainPrice(priceWords(l)), whereRuns(l)];
      if (!a.available) lines.push(notHere(l.needs));
      return radio("speech-listener", l.id, l.id === s.listener, l.name, lines, () => {
        void save((s) => ({ ...s, listener: l.id, ...(l.id !== "custom" ? { custom: undefined } : {}), ...(s.fixer === "keywords" && l.keyTerms === null ? { fixer: "none" } : {}) }) as SpeechSettings, l.name + " listens from now on.");
      });
    });
    const sends = el("p", { class: "small", attrs: { id: "speech-sends" }, text: chosen.sendsTo });

    // Who fixes: none, a chat model (only on the allowed providers), or Claude Code on the Mac.
    const chatRow = (m: FixerModel): HTMLLIElement => {
      const spec = fixerOf("chat", { model: m.name, ...(m.price !== undefined ? { price: m.price } : {}) });
      const a = fixerAvailability(spec, chosen, env, m.id);
      const lines = [plainPrice(fixerPriceWords(m, "chat")), "on " + m.providers.map(providerWords).join(", then ")];
      if (!a.available) lines.push(notHere(spec.needs));
      return radio("speech-fixer", "chat:" + m.id, s.fixer === "chat" && s.fixerModel === m.id, m.name, lines, () => void save((s) => ({ ...s, fixer: "chat", fixerModel: m.id }), m.name + " fixes names and spelling from now on."));
    };
    const harness = fixerOf("harness");
    const ha = fixerAvailability(harness, chosen, env);
    const frows = [
      radio("speech-fixer", "none", s.fixer === "none", "No fixing", ["free", "the words as heard"], () => void save((s) => withoutModel({ ...s, fixer: "none" }), "The words are kept as heard.")),
      ...w.fixerModels.filter((m) => m.providers.every((p) => SPEECH_CHAT_PROVIDERS.includes(p))).map(chatRow),
      radio("speech-fixer", "harness", s.fixer === "harness", harness.name, [fixerPriceWords(null, "harness"), ...(ha.available ? [] : [notHere(harness.needs)])], () => void save((s) => withoutModel({ ...s, fixer: "harness" }), "Claude Code on the Mac fixes names and spelling from now on.")),
    ];

    // The page's words for spelling: one switch, and one plain line of what it sends.
    const ctxTitle = el("b", { text: "Use the page for spelling", attrs: { id: "speech-ctx-t" } });
    const ctxNote = el("span", { attrs: { id: "speech-ctx-n" }, text: s.sendContext ? "Names and terms from the converted text of the page you are on go with your recording and to the fixer. Your ink is never sent." : "Off: nothing of your pages is sent; names may be spelled as heard." });
    const ctx = el("button", { class: "switch", attrs: { type: "button", role: "switch", id: "speech-ctx", "aria-checked": String(s.sendContext), "aria-labelledby": "speech-ctx-t", "aria-describedby": "speech-ctx-n" } });
    ctx.disabled = !mac;
    ctx.addEventListener("click", () => {
      const on = ctx.getAttribute("aria-checked") !== "true";
      ctx.setAttribute("aria-checked", String(on));
      void save((s) => ({ ...s, sendContext: on }), on ? "The page's names and terms help with spelling." : "Nothing of your pages is sent.");
    });

    // More, closed: language, length, hold or tap, and this device's facts.
    const lang = el("select", { attrs: { id: "speech-lang" } }, LANGUAGES.map(([v, t]) => el("option", { text: t, attrs: { value: v } })));
    lang.value = s.language ?? "";
    lang.disabled = !mac;
    lang.addEventListener("change", () => {
      const to = lang.value;
      void save(({ language: _l, ...rest }) => (to === "" ? rest : { ...rest, language: to }) as SpeechSettings, to === "" ? "The listener finds the language itself." : "The listener expects " + (lang.selectedOptions[0]?.textContent ?? lang.value) + ".");
    });
    const len = el("select", { attrs: { id: "speech-len" } }, LENGTHS.map(([v, t]) => el("option", { text: t, attrs: { value: String(v) } })));
    if (!LENGTHS.some(([v]) => v === s.maxSeconds)) len.append(el("option", { text: s.maxSeconds + " seconds", attrs: { value: String(s.maxSeconds) } }));
    len.value = String(s.maxSeconds);
    len.disabled = !mac;
    len.addEventListener("change", () => {
      const seconds = Number(len.value);
      void save((s) => ({ ...s, maxSeconds: seconds }), "A recording stops by itself after " + (len.selectedOptions[0]?.textContent ?? len.value) + ".");
    });
    const modes = el("div", { class: "seg", attrs: { role: "group", "aria-labelledby": "speech-mode-t", id: "speech-mode" } }, (["tap-to-toggle", "push-to-talk"] as const).map((m) => {
      const b = el("button", { text: m === "tap-to-toggle" ? "Tap to start and stop" : "Hold to talk", attrs: { type: "button", id: "speech-mode-" + m, "aria-pressed": String(s.mode === m), "data-mode": m } });
      b.disabled = !mac;
      b.addEventListener("click", () => void save((s) => ({ ...s, mode: m }), m === "tap-to-toggle" ? "Tap the button to start, and again to stop." : "Hold the button while you talk."));
      return b;
    }));
    const recorder = typeof (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
    const more = el("details", { class: "more", attrs: { id: "speech-more" } }, [
      el("summary", {}, ["More ", el("span", { class: "muted small", text: "language, length, hold or tap, this device" })]),
      el("div", { class: "body sets" }, [
        el("div", { class: "set" }, [el("label", { class: "t", attrs: { for: "speech-lang" } }, [el("b", { text: "Language" }), el("span", { text: "What you speak; detect it, or say it for better words" })]), lang]),
        el("div", { class: "set" }, [el("label", { class: "t", attrs: { for: "speech-len" } }, [el("b", { text: "Longest recording" }), el("span", { text: "It stops by itself here" })]), len]),
        el("div", { class: "set" }, [el("span", { class: "t" }, [el("b", { text: "The button", attrs: { id: "speech-mode-t" } }), el("span", { text: "Tap to start and stop, or hold while you talk" })]), modes]),
        el("p", { class: "small muted", attrs: { id: "speech-device" }, text: deviceLine(globalThis as never, recorder) }),
      ]),
    ]);

    return [
      ...(mac ? [] : [el("p", { class: "note", text: "Lära on your Mac is not answering. This is the last copy this device saw; changes wait for the Mac." })]),
      el("fieldset", { class: "choices" }, [el("legend", { class: "more-h", text: "Listening" }), el("ul", { class: "options", attrs: { id: "speech-listeners" } }, lrows)]),
      sends,
      el("fieldset", { class: "choices" }, [el("legend", { class: "more-h", text: "Fixing what was heard" }), el("ul", { class: "options", attrs: { id: "speech-fixers" } }, frows)]),
      el("div", { class: "set" }, [el("span", { class: "t" }, [ctxTitle, ctxNote]), ctx]),
      more,
    ];
  };

  let deviceConns: { name: string; host: string }[] = [];
  const load = async (fresh = false): Promise<void> => {
    let first = true;
    const read = await reads.read(() => {
      // Asked again: the answer kept from before the choice is the one that is too old.
      const anew = fresh || !first;
      first = false;
      return Promise.all([speechSetup(anew), loadOwnSpeech()]);
    });
    if (read === null) return;
    const [s, own] = read;
    shared = s.wire?.settings ?? null;
    // This device's own settings, when it keeps them, are what it shows and uses (inside ro, from the host's kv).
    wire = s.wire === null ? null : withSpeechSettings(s.wire, own);
    if (own !== null && offer.hidden) {
      said.textContent = "This device keeps its own speech settings.";
      offering("everywhere");
    }
    mac = s.mac;
    if (inApplet()) {
      const c = connectionsOf((appletParts()?.host ?? null) as unknown as DeviceHost | null);
      deviceConns = c === null ? [] : await c.list().then((l) => l.map((x) => ({ name: x.name, host: x.host })), () => []);
    }
    if (waiting === 0) draw();
  };
  void load(true);
}

const withoutModel = (s: SpeechSettings): SpeechSettings => {
  const { fixerModel: _m, ...rest } = s;
  return rest as SpeechSettings;
};

/**
 * Makes old's children look like next's, keeping every old node whose tag and id still match (its listeners and its
 * focus with it), and taking next's node where they do not. A details keeps whether it is open.
 */
export function morphChildren(old: Node, next: Node): void {
  const a = [...old.childNodes];
  const b = [...next.childNodes];
  if (a.length !== b.length) {
    (old as Element).replaceChildren(...b);
    return;
  }
  for (let i = 0; i < a.length; i++) morph(a[i]!, b[i]!);
}

function morph(old: Node, next: Node): void {
  if (old.nodeType !== next.nodeType) {
    (old as ChildNode).replaceWith(next);
    return;
  }
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue;
    return;
  }
  if (!(old instanceof Element) || !(next instanceof Element)) return;
  if (old.tagName !== next.tagName || old.id !== next.id) {
    old.replaceWith(next);
    return;
  }
  // Attributes are set, never taken away: these controls keep the same ones from draw to draw, and what others put
  // on a node (a details' open, a test's key) stays.
  for (const { name, value } of [...next.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  morphChildren(old, next);
  if (old instanceof HTMLInputElement && next instanceof HTMLInputElement) {
    old.checked = next.checked;
    old.disabled = next.disabled;
  } else if (old instanceof HTMLSelectElement && next instanceof HTMLSelectElement) {
    old.disabled = next.disabled;
    old.value = next.value;
  } else if (old instanceof HTMLButtonElement && next instanceof HTMLButtonElement) {
    old.disabled = next.disabled;
  }
}
