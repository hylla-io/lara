import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch, withSettingsPatch } from "./canvas-api.ts";
import type { Answer } from "./dom.ts";
import { SettingsReads } from "./settings-reads.ts";
import { mergePatches, parseUnsent, SettingsSaves } from "./settings-saves.ts";

const tick = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const level = (l: Settings["ink"]["level"]): SettingsPatch => ({ ink: { level: l } });
const NONE: Answer = { status: null, body: null };

/** The Mac, whose PUTs are answered by hand; `kept` is what this device keeps. */
function mac(kept: { unsent: string | null } = { unsent: null }) {
  let holds: Settings = DEFAULT_SETTINGS;
  const puts: { patch: SettingsPatch; answer: (a: Answer) => void }[] = [];
  let notKept = 0;
  const reads = new SettingsReads(DEFAULT_SETTINGS);
  const saves = new SettingsSaves(
    { reads, put: (patch) => new Promise((answer) => puts.push({ patch, answer })), changed: () => undefined, keep: (p) => void (kept.unsent = p.length > 0 ? JSON.stringify(p) : null), notKept: () => void notKept++ },
    parseUnsent(kept.unsent),
  );
  return {
    saves,
    reads,
    kept,
    sent: () => puts.map((p) => p.patch),
    notKept: () => notKept,
    holds: () => holds,
    /** GET /api/settings answered. */
    get: () => saves.took(reads.ask(), holds),
    /** The nth PUT reaches the Mac and is answered. */
    async take(n: number): Promise<void> {
      holds = withSettingsPatch(holds, puts[n]!.patch);
      puts[n]!.answer({ status: 200, body: { settings: holds } });
      await tick();
    },
    async fail(n: number, a: Answer): Promise<void> {
      puts[n]!.answer(a);
      await tick();
    },
  };
}

test("two quick changes of one setting go one after the other: the Mac ends with the second", async () => {
  const m = mac();
  m.get();
  void m.saves.save(level("full"));
  void m.saves.save(level("least"));
  await tick();
  expect(m.sent()).toEqual([level("full")]);
  await m.take(0);
  expect(m.sent()).toEqual([level("full"), level("least")]);
  await m.take(1);
  expect([m.holds().ink.level, m.reads.now.ink.level]).toEqual(["least", "least"]);
});

test("changes made while the page opens wait for the Mac's first answer, and go one at a time, in order, once", async () => {
  const m = mac();
  void m.saves.save(level("full"));
  void m.saves.save({ chrome: { mode: "standard" } });
  void m.saves.save(level("least"));
  await tick();
  expect([m.sent(), m.reads.now.ink.level]).toEqual([[], "least"]);
  m.get();
  await tick();
  expect(m.sent()).toHaveLength(1);
  for (let i = 0; i < 3; i++) await m.take(i);
  expect(m.sent()).toEqual([level("full"), { chrome: { mode: "standard" } }, level("least")]);
  expect([m.holds().ink.level, m.holds().chrome.mode, m.kept.unsent]).toEqual(["least", "standard", null]);
});

test("made with the Mac away, and the page closed: a later visit shows them, and sends them once", async () => {
  const kept = { unsent: null as string | null };
  void mac(kept).saves.save(level("full"));
  const later = mac(kept);
  expect([later.reads.now.ink.level, later.sent()]).toEqual(["full", []]);
  later.get();
  await tick();
  await later.take(0);
  expect([later.holds().ink.level, later.sent().length, kept.unsent]).toEqual(["full", 1, null]);
  const last = mac(kept);
  last.get();
  await tick();
  expect(last.sent()).toEqual([]);
});

test("the Mac goes away again while they are sent: they wait on, with what is changed meanwhile behind them", async () => {
  const m = mac();
  void m.saves.save(level("full"));
  void m.saves.save(level("least"));
  m.get();
  await tick();
  const third = m.saves.save(level("default"));
  await m.fail(0, NONE);
  await third;
  expect([m.sent().length, m.saves.reached, parseUnsent(m.kept.unsent)]).toEqual([1, false, [level("full"), level("least"), level("default")]]);
  m.get();
  for (let i = 1; i < 4; i++) {
    await tick();
    await m.take(i);
  }
  expect([m.sent().length, m.holds().ink.level, m.notKept(), m.kept.unsent]).toEqual([4, "default", 0, null]);
});

test("a change the Mac does not keep is said, and holds on this device", async () => {
  const m = mac();
  void m.saves.save(level("full"));
  m.get();
  await tick();
  await m.fail(0, { status: 500, body: null });
  void m.saves.save(level("least"));
  await tick();
  await m.fail(1, NONE);
  expect([m.notKept(), m.kept.unsent, m.reads.now.ink.level]).toEqual([2, null, "least"]);
});

test("the pen's setting holds only if the Mac keeps it, and goes in the same line", async () => {
  const m = mac();
  expect(await m.saves.ask({ writing: { allCaps: true } })).toBe(false);
  expect(m.reads.now.writing).toBeUndefined();
  m.get();
  void m.saves.save(level("full"));
  const asked = m.saves.ask({ writing: { allCaps: true } });
  await tick();
  expect(m.sent()).toHaveLength(1);
  await m.take(0);
  await m.take(1);
  expect([await asked, m.reads.now.writing]).toEqual([true, { allCaps: true }]);
});

test("the page goes while a PUT hangs: the changes behind it go as one, and are not kept to be sent again", async () => {
  const m = mac();
  void m.saves.save(level("full"));
  void m.saves.save({ ink: { original: "0d" } });
  void m.saves.save(level("least"));
  m.get();
  await tick();
  expect(m.saves.leave()).toEqual({ ink: { original: "0d", level: "least" } });
  expect(m.saves.leave()).toBeNull();
  // The one that is out may not have arrived: it waits on.
  expect(parseUnsent(m.kept.unsent)).toEqual([level("full")]);
});

test("patches as one: the later word stands, null too; a kept list that does not read is none", () => {
  expect(mergePatches({ paper: { colour: "auto", style: "plain" }, ink: { level: "full" } } as SettingsPatch, { paper: null, chrome: { mode: "zen" } } as SettingsPatch)).toEqual({ paper: null, ink: { level: "full" }, chrome: { mode: "zen" } } as SettingsPatch);
  expect([parseUnsent(null), parseUnsent("{"), parseUnsent('{"a":1}'), parseUnsent('[1,null,{"ink":{}}]')]).toEqual([[], [], [], [{ ink: {} }]]);
});
