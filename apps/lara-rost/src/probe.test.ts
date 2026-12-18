import { expect, test } from "bun:test";
import { afinfoProbe, parseAfinfoDuration, probeBytes } from "./probe.ts";
import { fakeMacRunner } from "./testing/fakes.ts";

test("reads afinfo's estimated duration", () => {
  expect(parseAfinfoDuration("Num Tracks: 1\nestimated duration: 2.028481 sec\naudio bytes: 9189")).toBeCloseTo(2.028481, 6);
  expect(() => parseAfinfoDuration("nothing here")).toThrow("no duration");
  expect(() => parseAfinfoDuration("estimated duration: 0 sec")).toThrow("empty duration");
});

test("afinfoProbe runs afinfo with the path as one argument", async () => {
  const run = fakeMacRunner({ seconds: 3.5 });
  expect(await afinfoProbe(run)("/tmp/a b.m4a")).toBe(3.5);
  expect(run.calls[0]?.argv).toEqual(["/usr/bin/afinfo", "/tmp/a b.m4a"]);
});

test("probeBytes measures a private scratch copy with the right extension", async () => {
  let seen = "";
  const seconds = await probeBytes(async (path) => {
    seen = path;
    expect(await Bun.file(path).bytes()).toEqual(new Uint8Array([9, 9]));
    return 4;
  }, new Uint8Array([9, 9]), "mp3");
  expect(seconds).toBe(4);
  expect(seen.endsWith(".mp3")).toBe(true);
  expect(await Bun.file(seen).exists()).toBe(false);
});
