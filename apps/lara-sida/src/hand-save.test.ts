import { expect, test } from "bun:test";
import { BUILTIN_HAND } from "handstil";
import type { Answer } from "./dom.ts";
import { createHandSaver, localCopyText, parseLocalCopy, type SaveState, saveStateText, startingHand } from "./hand-save.ts";

function fakes(answers: Answer[]) {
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
    store: { get: () => stored, set: (t) => void (stored = t) },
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
  return { saver, sent, states, fire, timers, stored: () => stored };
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
    store: { get: () => null, set: () => {} },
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
