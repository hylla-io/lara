import { expect, test } from "bun:test";
import { BUILTIN_HAND } from "handstil";
import { createTrainer, loadTrainer, saveTrainer } from "handstil/trainer";
import type { Answer } from "./dom.ts";
import { createHandSaver, DEVICE_FULL, localCopyText, parseLocalCopy, type SaveState, saveStateText, startingHand } from "./hand-save.ts";

function fakes(answers: Answer[], options: { full?: boolean } = {}) {
  const timers = new Map<number, () => void>();
  let next = 1;
  const sent: string[] = [];
  const states: SaveState[] = [];
  let stored: string | null = null;
  const saver = createHandSaver({
    put: async (body) => {
      sent.push(body);
      return answers.shift() ?? { status: 200, body: { ok: true } };
    },
    store: {
      get: () => stored,
      set: (t) => {
        if (options.full) throw new Error("QuotaExceededError");
        stored = t;
      },
      remove: () => void (stored = null),
    },
    setTimer: (fn) => {
      timers.set(next, fn);
      return next++;
    },
    clearTimer: (id) => void timers.delete(id),
    onState: (s) => states.push(s),
  });
  const fire = async (): Promise<void> => {
    const all = [...timers.entries()];
    timers.clear();
    for (const [, fn] of all) fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { saver, sent, states, fire, timers, stored: () => stored, put: (t: string) => void (stored = t) };
}

test("many changes in a quiet moment send one request; the device copy is marked saved after", async () => {
  const f = fakes([]);
  f.saver.change(BUILTIN_HAND, '{"n":1}');
  f.saver.change(BUILTIN_HAND, '{"n":2}');
  f.saver.change(BUILTIN_HAND, '{"n":3}');
  expect(f.timers.size).toBe(1);
  expect(parseLocalCopy(f.stored())?.unsaved).toBe(true);
  await f.fire();
  expect(f.sent.length).toBe(1);
  expect((JSON.parse(f.sent[0]!) as { progress: unknown }).progress).toEqual({ n: 3 });
  expect(f.states.map((s) => s.kind)).toEqual(["waiting", "waiting", "waiting", "saving", "saved"]);
  expect(parseLocalCopy(f.stored())).toMatchObject({ unsaved: false, progress: '{"n":3}' });
});

test("a server without the endpoint, or out of reach, keeps the hand on this device; a refusal says why", async () => {
  const f = fakes([{ status: 404, body: null }, { status: null, body: null }, { status: 422, body: { error: "bad-hand", message: "bad glyph" } }]);
  for (const want of ["device", "device", "failed"]) {
    f.saver.change(BUILTIN_HAND, null);
    await f.fire();
    expect(f.saver.state().kind).toBe(want as SaveState["kind"]);
    expect(parseLocalCopy(f.stored())?.unsaved).toBe(true);
  }
  expect(saveStateText(f.saver.state())).toContain("bad glyph");
});

test("a change made while a save is on the way is sent after it", async () => {
  let release: (a: Answer) => void = () => {};
  const timers: Array<() => void> = [];
  const sent: string[] = [];
  const saver = createHandSaver({
    put: (body) => {
      sent.push(body);
      return new Promise<Answer>((r) => (release = r));
    },
    store: { get: () => null, set: () => {}, remove: () => {} },
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
    onState: () => {},
  });
  saver.change(BUILTIN_HAND, '{"n":1}');
  timers.shift()!();
  saver.change(BUILTIN_HAND, '{"n":2}');
  release({ status: 200, body: {} });
  await new Promise((r) => setTimeout(r, 0));
  expect(saver.state().kind).toBe("waiting");
  timers.at(-1)!();
  expect(sent.length).toBe(2);
  expect((JSON.parse(sent[1]!) as { progress: unknown }).progress).toEqual({ n: 2 });
});

test("where to start: unsent changes on this device, then the server, then the device copy", () => {
  const server = { hand: BUILTIN_HAND, progress: "s" };
  const unsent = { hand: null, progress: "d", unsaved: true };
  const sentCopy = { hand: null, progress: "d", unsaved: false };
  expect(startingHand(server, unsent)).toMatchObject({ progress: "d", from: "device", resend: true });
  expect(startingHand(server, sentCopy)).toMatchObject({ progress: "s", from: "server", resend: false });
  expect(startingHand(null, sentCopy)).toMatchObject({ progress: "d", from: "device", resend: false });
  expect(startingHand({ hand: null, progress: null }, null)).toMatchObject({ from: "none" });
  expect(parseLocalCopy(localCopyText({ hand: BUILTIN_HAND, progress: null, unsaved: true }))?.hand?.name).toBe(BUILTIN_HAND.name);
  expect(parseLocalCopy("{")).toBeNull();
  expect(parseLocalCopy(null)).toBeNull();
});

test("a full device store is said plainly, and its old copy is removed so the server's copy is the truth", async () => {
  const f = fakes([{ status: 200, body: {} }], { full: true });
  f.put(localCopyText({ hand: BUILTIN_HAND, progress: '{"old":true}', unsaved: true }));
  f.saver.change(BUILTIN_HAND, '{"n":1}');
  expect(f.stored()).toBeNull();
  await f.fire();
  expect(f.saver.state()).toEqual({ kind: "saved", note: DEVICE_FULL });
  expect(saveStateText(f.saver.state())).toBe("Saved. " + DEVICE_FULL);
  // At the next load nothing on the device can win over the server.
  expect(startingHand({ hand: BUILTIN_HAND, progress: "s" }, parseLocalCopy(f.stored()))).toMatchObject({ from: "server", progress: "s" });
});

test("a full device store and a server that cannot be reached: the change is kept only in the open page, and it says so", async () => {
  const f = fakes([{ status: null, body: null }], { full: true });
  f.saver.change(BUILTIN_HAND, null);
  await f.fire();
  expect(f.saver.state().kind).toBe("failed");
  expect(saveStateText(f.saver.state())).toBe("Not saved: the server cannot be reached. This device's storage is full too, so the change is kept only in this open page until it saves.");
});

test("a body too large for the server gets its own plain message", async () => {
  const f = fakes([{ status: 413, body: { error: "too-large", message: "the body is larger than 8388608 bytes" } }]);
  f.saver.change(BUILTIN_HAND, null);
  await f.fire();
  expect(saveStateText(f.saver.state())).toBe("Not saved: the hand and its samples are too large for the server. Remove some samples, then it saves again.");
});

test("the device copy keeps the hand once and gives the whole progress back", () => {
  const progress = saveTrainer(createTrainer({ hand: BUILTIN_HAND, queue: ["l"] }));
  const text = localCopyText({ hand: BUILTIN_HAND, progress, unsaved: true });
  expect((JSON.parse(text) as { progress: string }).progress.includes('"glyphs"')).toBe(false);
  const back = parseLocalCopy(text)!;
  expect(loadTrainer(back.progress!).hand).toEqual(loadTrainer(progress).hand);
});
