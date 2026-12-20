import { describe, expect, test } from "bun:test";
import { type BlobLike, type Capture, type FixOutcome, type MicConfig, type MicView, mediaRecorderCapture, type RecorderLike, type TranscribeResult } from "tal";
import { insertAt } from "./speech-data.ts";
import { createTurns, type TurnDeps } from "./speech-turn.ts";

/** A hand-written MediaRecorder: records one chunk of bytes, in audio/mp4 as Safari does. */
class FakeRecorder implements RecorderLike {
  mimeType = "audio/mp4";
  state = "inactive";
  ondataavailable: ((event: { readonly data: BlobLike }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  start(): void {
    this.state = "recording";
  }
  stop(): void {
    this.state = "inactive";
    const bytes = new Uint8Array([1, 2, 3, 4]);
    this.ondataavailable?.({ data: { size: bytes.length, type: "audio/mp4", arrayBuffer: async () => bytes.buffer } });
    this.onstop?.();
  }
}

interface Rig {
  clock: number;
  level: number;
  denied: boolean;
  missing: boolean;
  stopped: number;
  asks: number;
}

function fakeCapture(rig: Rig): Capture {
  return mediaRecorderCapture({
    ...(rig.missing
      ? {}
      : {
          getUserMedia: async () => {
            rig.asks += 1;
            if (rig.denied) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
            return { getTracks: () => [{ stop: () => void (rig.stopped += 1) }] };
          },
        }),
    isTypeSupported: (t) => t === "audio/mp4",
    createRecorder: () => new FakeRecorder(),
    now: () => rig.clock,
    meter: () => ({ level: () => rig.level, close: () => undefined }),
  });
}

/** A text box: its text and caret, as a textarea keeps them. */
function box(initial = "") {
  const b = { text: initial, caret: initial.length, focused: 0 };
  return {
    b,
    field: {
      value: () => b.text,
      insert(text: string, range?: { start: number; end: number }) {
        if (range !== undefined) {
          b.text = b.text.slice(0, range.start) + text + b.text.slice(range.end);
          b.caret = range.start + text.length;
        } else {
          const r = insertAt(b.text, b.caret, b.caret, text);
          b.text = r.value;
          b.caret = r.caret;
        }
      },
      focus: () => void (b.focused += 1),
    },
  };
}

const TAP: MicConfig = { mode: "tap-to-toggle", system: false, fixing: true, maxSeconds: 120, disclosure: "Your recording goes to OpenRouter.", estimate: "About $0.0009 for 2 minutes." };
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

function rig(over: Partial<Omit<TurnDeps, "config">> & { config?: MicConfig; rig?: Partial<Rig>; heard?: TranscribeResult; fixed?: (raw: string) => FixOutcome; initial?: string } = {}) {
  const r: Rig = { clock: 0, level: 0, denied: false, missing: false, stopped: 0, asks: 0, ...over.rig };
  const views: MicView[] = [];
  const frames: (() => void)[] = [];
  const sent: { clip: number; fixed: string[] } = { clip: 0, fixed: [] };
  const signals: AbortSignal[] = [];
  const { b, field } = box(over.initial);
  const turns = createTurns({
    config: () => over.config ?? TAP,
    capture: () => fakeCapture(r),
    transcribe: over.transcribe ?? (async (clip, signal) => {
      sent.clip += clip.bytes.length;
      signals.push(signal);
      return over.heard ?? { ok: true, text: "the koshy schwarz inequality", seconds: 3, cost: { usd: 0.0000225, kind: "reported" } };
    }),
    fix: over.fix ?? (async (raw, signal) => {
      sent.fixed.push(raw);
      signals.push(signal);
      return over.fixed?.(raw) ?? { text: raw.replace("koshy schwarz", "Cauchy–Schwarz"), changes: [{ from: "koshy schwarz", to: "Cauchy–Schwarz", why: "the page's name" }], result: "fixed", cost: { usd: 0.00001, kind: "reported" } };
    }),
    field,
    render: (v) => views.push(v),
    frame: (fn) => {
      frames.push(fn);
      return () => {
        const i = frames.indexOf(fn);
        if (i >= 0) frames.splice(i, 1);
      };
    },
  });
  return { r, turns, views, frames, sent, b, signals, last: () => views[views.length - 1]! };
}

describe("a turn, with a fake recorder", () => {
  test("tap: asks once, listens with the level, stops, sends, fixes from the page's name, and puts the words at the caret with the cost", async () => {
    const t = rig({ initial: "Question:" });
    expect(t.last()).toMatchObject({ label: "Start talking", pressed: false, status: "" });
    t.turns.send({ type: "toggle" });
    expect(t.last().status).toBe("Asking to use the microphone…");
    await settle();
    expect(t.r.asks).toBe(1);
    expect(t.turns.mic.phase.at).toBe("listening");
    expect(t.last()).toMatchObject({ label: "Stop talking", pressed: true });
    // Said once, the first time: where the voice goes and about what it costs.
    expect(t.last().status).toBe("Listening 0:00 of 2:00. Your recording goes to OpenRouter. About $0.0009 for 2 minutes.");
    t.r.clock = 2500;
    t.r.level = 0.4;
    t.frames.shift()!();
    expect(t.last()).toMatchObject({ level: 0.4 });
    expect(t.last().status).toStartWith("Listening 0:02 of 2:00.");
    t.r.clock = 3000;
    t.turns.send({ type: "toggle" });
    expect(t.last()).toMatchObject({ busy: true, status: "Writing out what you said…" });
    await settle();
    expect(t.sent.clip).toBe(4);
    expect(t.sent.fixed).toEqual(["the koshy schwarz inequality"]);
    expect(t.b.text).toBe("Question: the Cauchy–Schwarz inequality");
    expect(t.last().status).toBe("Done. 1 fix. Cost: $0.000033.");
    expect(t.r.stopped).toBe(1);
    expect(t.frames).toHaveLength(0);
    // The second turn says nothing of where the voice goes: it was said.
    t.turns.send({ type: "toggle" });
    await settle();
    expect(t.r.asks).toBe(2);
    expect(t.last().status).toBe("Listening 0:00 of 2:00.");
    t.turns.send({ type: "cancel" });
  });

  test("Escape (cancel) while listening: nothing is sent, the microphone is let go", async () => {
    const t = rig();
    t.turns.send({ type: "toggle" });
    await settle();
    t.r.clock = 2000;
    t.frames.shift()!();
    t.turns.send({ type: "cancel" });
    await settle();
    expect(t.sent.clip).toBe(0);
    expect(t.r.stopped).toBe(1);
    expect(t.last()).toMatchObject({ label: "Start talking", status: "Stopped. Nothing was sent." });
    expect(t.b.text).toBe("");
  });

  test("cancel while writing out: the call's signal is aborted and its answer is dropped", async () => {
    let release: (r: TranscribeResult) => void = () => undefined;
    let signal: AbortSignal | null = null;
    const t = rig({
      transcribe: (_clip, s) => {
        signal = s;
        return new Promise((resolve) => (release = resolve));
      },
    });
    t.turns.send({ type: "toggle" });
    await settle();
    t.r.clock = 2000;
    t.frames.shift()!();
    t.turns.send({ type: "toggle" });
    await settle();
    t.turns.send({ type: "cancel" });
    expect(signal!.aborted).toBe(true);
    release({ ok: true, text: "late words", seconds: 2, cost: { usd: 0, kind: "free" } });
    await settle();
    expect(t.b.text).toBe("");
    expect(t.last().status).toBe("Stopped.");
  });

  test("the provider busy: its wait in plain words, nothing put in the box", async () => {
    const t = rig({ heard: { ok: false, error: { kind: "busy", status: 429, words: "The provider is busy. Try again in 7 seconds.", retryAfterMs: 7000 } } });
    t.turns.send({ type: "toggle" });
    await settle();
    t.r.clock = 1500;
    t.frames.shift()!();
    t.turns.send({ type: "toggle" });
    await settle();
    expect(t.last().status).toBe("The provider is busy. Try again in 7 seconds.");
    expect(t.b.text).toBe("");
    expect(t.sent.fixed).toEqual([]);
  });

  test("the microphone not allowed, or not here at all: one calm line", async () => {
    const t = rig({ rig: { denied: true } });
    t.turns.send({ type: "toggle" });
    await settle();
    expect(t.last().status).toBe("The microphone was not allowed. Allow it in Settings, or use the keyboard's dictation.");
    const m = rig({ rig: { missing: true } });
    m.turns.send({ type: "toggle" });
    await settle();
    expect(m.last().status).toBe("Lära cannot record audio here. Use the microphone key on the keyboard (Apple dictation).");
  });

  test("hold to talk: released before the microphone was allowed records nothing", async () => {
    const t = rig({ config: { ...TAP, mode: "push-to-talk" } });
    t.turns.send({ type: "press" });
    t.turns.send({ type: "release" });
    await settle();
    expect(t.turns.mic.phase.at).toBe("idle");
    expect(t.last().status).toBe("The microphone is allowed. Hold the button while you talk.");
    expect(t.r.stopped).toBe(1);
    t.turns.send({ type: "press" });
    await settle();
    t.r.clock = 4000;
    t.frames.shift()!();
    t.turns.send({ type: "release" });
    await settle();
    expect(t.b.text).toBe("the Cauchy–Schwarz inequality");
  });

  test("a fix that changed too much: the words as heard, said so", async () => {
    const t = rig({ fixed: (raw) => ({ text: raw, changes: [], result: "kept", reason: "the fix added words", cost: { usd: 0.00001, kind: "reported" } }) });
    t.turns.send({ type: "toggle" });
    await settle();
    t.r.clock = 3000;
    t.frames.shift()!();
    t.turns.send({ type: "toggle" });
    await settle();
    expect(t.b.text).toBe("the koshy schwarz inequality");
    expect(t.last().status).toBe("Done. The fix changed too much, so the text is as heard. Cost: $0.000033.");
  });

  test("Apple dictation with a fixer: the box is focused, and only what the keyboard typed is fixed and replaced", async () => {
    const t = rig({ config: { ...TAP, system: true, disclosure: "Apple's dictation writes out your voice.", estimate: "" }, initial: "Prove the " });
    t.turns.start();
    expect(t.b.focused).toBe(1);
    expect(t.last().status).toBe("Tap the microphone key on the keyboard and speak. Apple's dictation writes out your voice.");
    // The keyboard's dictation types into the box.
    t.b.text = "Prove the koshy schwarz inequality for sums";
    t.turns.left();
    await settle();
    expect(t.sent.fixed).toEqual(["koshy schwarz inequality for sums"]);
    expect(t.b.text).toBe("Prove the Cauchy–Schwarz inequality for sums");
    expect(t.r.asks).toBe(0);
  });

  test("Apple dictation without a fixer: nothing is sent, the turn just ends", async () => {
    const t = rig({ config: { ...TAP, system: true, fixing: false, disclosure: "", estimate: "" } });
    t.turns.send({ type: "toggle" });
    t.b.text = "typed by the keyboard";
    t.turns.send({ type: "toggle" });
    await settle();
    expect(t.sent.fixed).toEqual([]);
    expect(t.b.text).toBe("typed by the keyboard");
    expect(t.turns.mic.phase.at).toBe("idle");
  });

  test("the limit stops the recording by itself", async () => {
    const t = rig({ config: { ...TAP, maxSeconds: 5 } });
    t.turns.send({ type: "toggle" });
    await settle();
    t.r.clock = 5200;
    t.frames.shift()!();
    expect(t.last().status).toBe("Stopped at the 0:05 limit. Writing out what you said…");
    await settle();
    expect(t.b.text).toBe("the Cauchy–Schwarz inequality");
  });
});
