import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type Settings, withSettingsPatch } from "./canvas-api.ts";
import { SettingsReads } from "./settings-reads.ts";

const level = (l: Settings["ink"]["level"], from: Settings = DEFAULT_SETTINGS): Settings => withSettingsPatch(from, { ink: { level: l } });
const caps = (from: Settings, allCaps: boolean): Settings => withSettingsPatch(from, { writing: { allCaps } });

test("a change made while the first read is out stands over its answer, acknowledged or not", () => {
  const s = new SettingsReads(DEFAULT_SETTINGS);
  const read = s.ask();
  const change = s.change({ ink: { level: "full" } });
  s.answered(change, level("full"));
  s.answered(read, level("least"));
  expect(s.now.ink.level).toBe("full");
  const waiting = new SettingsReads(DEFAULT_SETTINGS);
  const asked = waiting.ask();
  waiting.change({ ink: { level: "full" } });
  waiting.answered(asked, level("least"));
  expect(waiting.now.ink.level).toBe("full");
});

test("the answer of a change does not undo the change made after it, in either order", () => {
  for (const order of [[0, 1], [1, 0]] as const) {
    const s = new SettingsReads(DEFAULT_SETTINGS);
    const first = s.change({ ink: { level: "full" } });
    const second = s.change({ writing: { allCaps: true } });
    const answers = [() => s.answered(first, level("full")), () => s.answered(second, caps(level("full"), true))];
    answers[order[0]]!();
    expect([s.now.ink.level, s.now.writing]).toEqual(["full", { allCaps: true }]);
    answers[order[1]]!();
    expect([s.now.ink.level, s.now.writing]).toEqual(["full", { allCaps: true }]);
  }
});

test("a read asked for after a change was acknowledged is the server's word: another device's later change shows", () => {
  const s = new SettingsReads(DEFAULT_SETTINGS);
  s.answered(s.change({ ink: { level: "full" } }), level("full"));
  s.answered(s.ask(), level("least"));
  expect(s.now.ink.level).toBe("least");
});

test("a change the server did not keep holds on this device until it is dropped", () => {
  const s = new SettingsReads(DEFAULT_SETTINGS);
  const change = s.change({ ink: { level: "full" } });
  s.answered(s.ask(), DEFAULT_SETTINGS);
  expect(s.now.ink.level).toBe("full");
  s.drop(change);
  expect(s.now).toEqual(DEFAULT_SETTINGS);
});
