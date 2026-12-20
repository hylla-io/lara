import { describe, expect, test } from "bun:test";
import { START, costLine, step, view, type Mic, type MicConfig, type MicEffect, type MicEvent } from "./mic.ts";

const cfg = (over: Partial<MicConfig> = {}): MicConfig => ({
  mode: "tap-to-toggle",
  system: false,
  fixing: true,
  maxSeconds: 120,
  disclosure: "Your recording goes to OpenRouter, which passes it to Together to write it out.",
  estimate: "About $0.0009 for 2 minutes.",
  ...over,
});

/** Runs events from a state; gives the last state and every effect in order. */
function run(config: MicConfig, events: readonly MicEvent[], from: Mic = START): { mic: Mic; effects: MicEffect[] } {
  let mic = from;
  const effects: MicEffect[] = [];
  for (const e of events) {
    const r = step(mic, e, config);
    mic = r.mic;
    effects.push(...r.effects);
  }
  return { mic, effects };
}

describe("tap to toggle", () => {
  test("a whole turn: permission, listening, sending, fixing, done with the cost", () => {
    const c = cfg();
    const r = run(c, [
      { type: "toggle" },
      { type: "permission", granted: true },
      { type: "tick", elapsedMs: 4200, level: 0.4 },
      { type: "toggle" },
      { type: "transcribed", text: "by koshi it holds", seconds: 4.2, cost: { usd: 0.0000315, kind: "reported" } },
      { type: "fixed", text: "By Cauchy it holds.", changes: [{ from: "koshi", to: "Cauchy", why: "name" }], cost: { usd: 0.00002, kind: "estimated" } },
    ]);
    expect(r.effects).toEqual([{ do: "ask-permission" }, { do: "start-capture" }, { do: "stop-and-send" }, { do: "fix", raw: "by koshi it holds" }, { do: "insert", text: "By Cauchy it holds." }]);
    expect(r.mic.phase).toEqual({ at: "done", text: "By Cauchy it holds.", raw: "by koshi it holds", changes: [{ from: "koshi", to: "Cauchy", why: "name" }] });
    expect(view(r.mic, c).status).toBe("Done. 1 fix. Cost: about $0.000052 (estimate).");
  });

  test("the status at each step, plain words; where it goes is said once", () => {
    const c = cfg();
    let m = run(c, [{ type: "toggle" }]).mic;
    expect(view(m, c)).toEqual({ label: "Start talking", pressed: false, busy: true, status: "Asking to use the microphone…", canCancel: true });
    m = run(c, [{ type: "permission", granted: true }, { type: "tick", elapsedMs: 7300, level: 2 }], m).mic;
    expect(view(m, c)).toEqual({
      label: "Stop talking",
      pressed: true,
      busy: false,
      status: "Listening 0:07 of 2:00. Your recording goes to OpenRouter, which passes it to Together to write it out. About $0.0009 for 2 minutes.",
      level: 1,
      canCancel: true,
    });
    m = run(c, [{ type: "toggle" }], m).mic;
    expect(view(m, c).status).toBe("Writing out what you said…");
    m = run(c, [{ type: "transcribed", text: "hello" }], m).mic;
    expect(view(m, c).status).toBe("Fixing names and spelling…");
    m = run(c, [{ type: "fixed", text: "Hello.", changes: [] }], m).mic;
    // The second turn does not say it again, and needs no permission.
    const second = run(c, [{ type: "toggle" }, { type: "tick", elapsedMs: 1000, level: 0 }], m);
    expect(second.effects).toEqual([{ do: "start-capture" }]);
    expect(view(second.mic, c).status).toBe("Listening 0:01 of 2:00.");
  });

  test("stops by itself at the limit", () => {
    const c = cfg({ maxSeconds: 30 });
    const r = run(c, [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 30_050, level: 0.1 }]);
    expect(r.effects.at(-1)).toEqual({ do: "stop-and-send" });
    expect(r.mic.phase).toEqual({ at: "transcribing", seconds: 30, stoppedAtLimit: true });
    expect(view(r.mic, c).status).toBe("Stopped at the 0:30 limit. Writing out what you said…");
  });

  test("too short is not sent", () => {
    const r = run(cfg(), [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 200, level: 0 }, { type: "toggle" }]);
    expect(r.effects.at(-1)).toEqual({ do: "cancel-capture" });
    expect(r.mic.phase).toEqual({ at: "idle", note: "Too short. Tap again when you are done talking." });
  });

  test("no fixing: done straight after the listener", () => {
    const r = run(cfg({ fixing: false }), [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 2000, level: 0 }, { type: "toggle" }, { type: "transcribed", text: " hi " }]);
    expect(r.effects.at(-1)).toEqual({ do: "insert", text: "hi" });
    expect(r.mic.phase.at).toBe("done");
  });
});

describe("push to talk", () => {
  test("hold, talk, release", () => {
    const c = cfg({ mode: "push-to-talk" });
    const granted: Mic = { ...START, granted: true };
    const r = run(c, [{ type: "press" }, { type: "tick", elapsedMs: 3000, level: 0.2 }, { type: "release" }], granted);
    expect(r.effects).toEqual([{ do: "start-capture" }, { do: "stop-and-send" }]);
    expect(view(run(c, [{ type: "press" }], granted).mic, c).label).toBe("Release to stop");
    expect(view(START, c).label).toBe("Hold to talk");
  });

  test("released while the permission prompt shows: allowed, then asked to hold again", () => {
    const c = cfg({ mode: "push-to-talk" });
    const r = run(c, [{ type: "press" }, { type: "release" }, { type: "permission", granted: true }]);
    expect(r.effects).toEqual([{ do: "ask-permission" }]);
    expect(r.mic.phase).toEqual({ at: "idle", note: "The microphone is allowed. Hold the button while you talk." });
    expect(r.mic.granted).toBe(true);
  });

  test("toggle does nothing in push-to-talk", () => {
    expect(run(cfg({ mode: "push-to-talk" }), [{ type: "toggle" }]).mic).toEqual(START);
  });
});

describe("Apple dictation", () => {
  test("focuses the text field; the typed text is then fixed", () => {
    const c = cfg({ system: true, disclosure: "Apple's dictation writes out your voice.", estimate: "" });
    const r = run(c, [{ type: "toggle" }]);
    expect(r.effects).toEqual([{ do: "focus-text-field" }]);
    expect(view(r.mic, c).status).toBe("Tap the microphone key on the keyboard and speak. Apple's dictation writes out your voice.");
    const d = run(c, [{ type: "dictated", text: "rieman sums" }], r.mic);
    expect(d.effects).toEqual([{ do: "fix", raw: "rieman sums" }]);
  });

  test("text dictated with no button press still gets fixed", () => {
    const r = run(cfg({ system: true }), [{ type: "dictated", text: "hello" }]);
    expect(r.effects).toEqual([{ do: "fix", raw: "hello" }]);
  });
});

describe("failures and cancel", () => {
  test("permission refused", () => {
    const r = run(cfg(), [{ type: "toggle" }, { type: "permission", granted: false }]);
    expect(view(r.mic, cfg()).status).toBe("The microphone was not allowed. Allow it in Settings, or use the keyboard's dictation.");
  });

  test("the listener failed, with a wait", () => {
    const r = run(cfg(), [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 2000, level: 0 }, { type: "toggle" }, { type: "transcribe-failed", reason: "The provider is busy. Try again in 3 seconds.", retryAfterMs: 3000 }]);
    expect(r.mic.phase).toEqual({ at: "failed", reason: "The provider is busy. Try again in 3 seconds.", retryAfterMs: 3000 });
  });

  test("nothing heard", () => {
    const r = run(cfg(), [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 2000, level: 0 }, { type: "toggle" }, { type: "transcribed", text: "  " }]);
    expect(r.mic.phase.at).toBe("failed");
  });

  test("a refused fix keeps the raw text and says so; a failed fix too", () => {
    const base = run(cfg(), [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 2000, level: 0 }, { type: "toggle" }, { type: "transcribed", text: "raw words" }]).mic;
    const kept = run(cfg(), [{ type: "fixed", text: "Other words entirely.", changes: [], kept: "the fix changed too many words" }], base);
    expect(kept.effects).toEqual([{ do: "insert", text: "raw words" }]);
    expect(view(kept.mic, cfg()).status).toBe("Done. The fix changed too much, so the text is as heard.");
    const failed = run(cfg(), [{ type: "fix-failed" }], base);
    expect(view(failed.mic, cfg()).status).toBe("Done. Fixing failed, so the text is as heard.");
  });

  const at: [string, MicEvent[], MicEffect[]][] = [
    ["asking", [{ type: "toggle" }], []],
    ["listening", [{ type: "toggle" }, { type: "permission", granted: true }], [{ do: "cancel-capture" }]],
    ["transcribing", [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 1000, level: 0 }, { type: "toggle" }], [{ do: "cancel-work" }]],
    ["fixing", [{ type: "toggle" }, { type: "permission", granted: true }, { type: "tick", elapsedMs: 1000, level: 0 }, { type: "toggle" }, { type: "transcribed", text: "a" }], [{ do: "cancel-work" }]],
  ];
  for (const [name, events, effects] of at) {
    test("cancel while " + name, () => {
      const before = run(cfg(), events).mic;
      const r = step(before, { type: "cancel" }, cfg());
      expect(r.effects).toEqual(effects);
      expect(r.mic.phase.at).toBe("idle");
    });
  }

  test("an event that does not fit changes nothing", () => {
    expect(step(START, { type: "transcribed", text: "x" }, cfg())).toEqual({ mic: START, effects: [] });
    expect(step(START, { type: "release" }, cfg())).toEqual({ mic: START, effects: [] });
  });
});

describe("costLine", () => {
  test("reported, estimated, free, subscription and unknown", () => {
    expect(costLine([])).toBe("");
    expect(costLine([{ usd: 0.0123, kind: "reported" }])).toBe("Cost: $0.012.");
    expect(costLine([{ usd: 0.00045, kind: "estimated" }])).toBe("Cost: about $0.00045 (estimate).");
    expect(costLine([{ usd: 0, kind: "free" }])).toBe("Free.");
    expect(costLine([{ usd: 0, kind: "free" }, { usd: 0, kind: "subscription" }])).toBe("No charge (subscription).");
    expect(costLine([{ usd: 0.001, kind: "reported" }, { usd: null, kind: "unknown" }])).toBe("Cost: not known.");
    expect(costLine([{ usd: 0.00000001, kind: "estimated" }])).toBe("Cost: under $0.000001.");
  });
});
