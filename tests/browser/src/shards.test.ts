import { describe, expect, test } from "bun:test";
import { byTime, defaultWorkers, parseArgs, selectUnits, shards } from "./shards.ts";

const u = (name: string) => ({ name, file: name.split(":")[0]! });
const UNITS = [u("core-steps:notebook"), u("core-steps:paj-hand"), u("library"), u("brand"), u("notebook-feel:perf"), u("notebook-feel:lift")];

describe("defaultWorkers", () => {
  test.each([[12, 6], [16, 6], [4, 2], [3, 1], [1, 1], [0, 1]])("%d cores give %d workers", (cores, want) => {
    expect(defaultWorkers(cores)).toBe(want);
  });
});

describe("parseArgs", () => {
  test("no flags: the default workers, everything, no shots", () => {
    const a = parseArgs([], 12, "/t.json");
    expect(a).toEqual({ workers: 6, only: null, shard: null, shots: null, timings: null, serial: false, profile: false, unit: null, result: null });
  });
  test("every flag", () => {
    const a = parseArgs(["--workers", "3", "--only", "library,brand", "--shard", "2/4", "--shots", "/s", "--timings", "/x.json", "--serial", "--profile"], 12, "/t.json");
    expect(a).toMatchObject({ workers: 3, only: ["library", "brand"], shard: { i: 2, n: 4 }, shots: "/s", timings: "/x.json", serial: true, profile: true });
  });
  test("a bare --timings writes the default file, also before another flag", () => {
    expect(parseArgs(["--timings"], 12, "/t.json").timings).toBe("/t.json");
    expect(parseArgs(["--timings", "--serial"], 12, "/t.json")).toMatchObject({ timings: "/t.json", serial: true });
  });
  test.each([
    [["--workers", "0"], "--workers must be a whole number of 1 or more"],
    [["--workers", "2.5"], "--workers must be a whole number of 1 or more"],
    [["--workers"], "--workers needs a value"],
    [["--shard", "0/3"], "--shard takes i/n with 1 <= i <= n"],
    [["--shard", "4/3"], "--shard takes i/n with 1 <= i <= n"],
    [["--shard", "1"], "--shard takes i/n with 1 <= i <= n"],
    [["--only", "--serial"], "--only needs a value"],
    [["--fast"], "unknown option --fast"],
  ])("%p is refused: %s", (argv, words) => {
    expect(() => parseArgs(argv, 12, "/t.json")).toThrow(words);
  });
});

describe("selectUnits", () => {
  test("nothing named: every unit, in list order", () => {
    expect(selectUnits(UNITS, null).map((x) => x.name)).toEqual(UNITS.map((x) => x.name));
  });
  test("a file names all its units; a unit's name names one; src/ and .ts may be written", () => {
    expect(selectUnits(UNITS, ["src/notebook-feel.ts", "core-steps:paj-hand", "brand.ts"]).map((x) => x.name)).toEqual(["core-steps:paj-hand", "brand", "notebook-feel:perf", "notebook-feel:lift"]);
  });
  test("a name that matches nothing is refused", () => {
    expect(() => selectUnits(UNITS, ["libary"])).toThrow("--only: no unit or step file is called libary");
  });
});

describe("byTime and shards", () => {
  const known = { "core-steps:notebook": 26, "core-steps:paj-hand": 6, library: 70, brand: 21, "notebook-feel:perf": 10 };
  test("longest first; a unit with no time counts as the longest known, ties by name", () => {
    expect(byTime(UNITS, known).map((x) => x.name)).toEqual(["library", "notebook-feel:lift", "core-steps:notebook", "brand", "notebook-feel:perf", "core-steps:paj-hand"]);
  });
  test("every unit lands in exactly one part, and the parts are balanced", () => {
    const parts = shards(UNITS, 3, known);
    expect(parts.flat().map((x) => x.name).sort()).toEqual(UNITS.map((x) => x.name).sort());
    const load = parts.map((p) => p.reduce((s, x) => s + ((known as Record<string, number>)[x.name] ?? 70), 0));
    expect(load).toEqual([70, 70, 63]);
  });
  test("more parts than units leaves the extra parts empty", () => {
    expect(shards(UNITS.slice(0, 2), 4, known).map((p) => p.length)).toEqual([1, 1, 0, 0]);
  });
  test("no times known: units are dealt round, by name", () => {
    expect(shards(UNITS, 2, {}).map((p) => p.map((x) => x.name))).toEqual([
      ["brand", "core-steps:paj-hand", "notebook-feel:lift"],
      ["core-steps:notebook", "library", "notebook-feel:perf"],
    ]);
  });
});
