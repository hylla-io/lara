import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import type { Runner } from "./edges.ts";
import { buildWav, concatWav, createJoiner, parseWav, wavSeconds, type WavFormat } from "./join.ts";

const mono16: WavFormat = { audioFormat: 1, channels: 1, sampleRate: 1000, bitsPerSample: 16 };
const tone = (samples: number, value: number) => buildWav(mono16, new Uint8Array(samples * 2).fill(value));

test("a built wav parses back, and its length is its samples over its rate", () => {
  const wav = parseWav(tone(500, 3));
  expect(wav.format).toEqual(mono16);
  expect(wav.data.length).toBe(1000);
  expect(wavSeconds(wav)).toBe(0.5);
  expect(() => parseWav(new Uint8Array(20))).toThrow("not a wav");
});

test("an extensible wav (as afconvert writes) reads as its sub-format", () => {
  const plain = tone(10, 0);
  const ext = new Uint8Array(plain.length + 24);
  ext.set(plain.subarray(0, 16));
  const v = new DataView(ext.buffer);
  v.setUint32(16, 40, true);
  ext.set(plain.subarray(20, 36), 20);
  v.setUint16(20, 0xfffe, true);
  v.setUint16(44, 1, true);
  ext.set(plain.subarray(36), 60);
  const wav = parseWav(ext);
  expect(wav.format).toEqual(mono16);
  expect(wav.data.length).toBe(20);
});

test("joins PCM in order and gives each part's length", () => {
  const { audio, seconds } = concatWav([tone(250, 1), tone(750, 2)]);
  const wav = parseWav(audio);
  expect(seconds).toEqual([0.25, 0.75]);
  expect(wav.data.length).toBe(2000);
  expect(wav.data[0]).toBe(1);
  expect(wav.data[1999]).toBe(2);
  expect(() => concatWav([tone(1, 1), buildWav({ ...mono16, sampleRate: 2000 }, new Uint8Array(2))])).toThrow("differ");
  expect(() => concatWav([])).toThrow("nothing to join");
});

test("m4a: decodes each part with afconvert, joins, encodes once; marks come from decoded lengths", async () => {
  const calls: string[][] = [];
  // Decoding a fake m4a of n bytes gives n*100 samples; encoding prefixes M4A.
  const run: Runner = async (argv) => {
    calls.push([...argv]);
    const from = argv.at(-2) ?? "";
    const to = argv.at(-1) ?? "";
    const input = new Uint8Array(await readFile(from));
    await writeFile(to, argv.includes("WAVE") ? tone(input.length * 100, input[0] ?? 0) : new Uint8Array([77, ...input.subarray(0, 4)]));
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const join = createJoiner({ run, probe: async () => 0.9 });
  const out = await join([new Uint8Array([5, 5]), new Uint8Array([6, 6, 6, 6, 6])], "m4a");
  expect(out.partSeconds).toEqual([0.2, 0.5]);
  expect(out.seconds).toBe(0.9);
  expect(out.mediaType).toBe("audio/mp4");
  expect(out.audio[0]).toBe(77);
  expect(calls.map((c) => c.slice(0, 3))).toEqual([
    ["/usr/bin/afconvert", "-f", "WAVE"],
    ["/usr/bin/afconvert", "-f", "WAVE"],
    ["/usr/bin/afconvert", "-f", "m4af"],
  ]);
});

test("mp3 frames join as bytes; each part is measured", async () => {
  const lengths: number[] = [];
  const probe = async (path: string) => {
    const n = (await readFile(path)).length;
    lengths.push(n);
    return n / 10;
  };
  const run: Runner = async () => ({ exitCode: 1, stdout: "", stderr: "not used" });
  const out = await createJoiner({ run, probe })([new Uint8Array([1, 2]), new Uint8Array([3])], "mp3");
  expect(Array.from(out.audio)).toEqual([1, 2, 3]);
  expect(out.partSeconds).toEqual([0.2, 0.1]);
  expect(out.seconds).toBeCloseTo(0.3, 10);
  await expect(createJoiner({ run, probe })([], "mp3")).rejects.toThrow("nothing to join");
});

test("wav joins without any program", async () => {
  const run: Runner = async () => ({ exitCode: 1, stdout: "", stderr: "not used" });
  const out = await createJoiner({ run, probe: async () => 0 })([tone(100, 1), tone(300, 1)], "wav");
  expect(out.partSeconds).toEqual([0.1, 0.3]);
  expect(out.seconds).toBeCloseTo(0.4, 10);
});
