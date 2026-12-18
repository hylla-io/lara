/**
 * Joins a scene's sentence clips into one file, the shape paj plays a scene's narration from.
 * wav joins as PCM; m4a is decoded to PCM with afconvert, joined, and encoded again; mp3 frames
 * are joined as they are, which every browser plays.
 */
import { join } from "node:path";
import { mustSucceed, readBytes, withScratch, writePrivate, type Runner } from "./edges.ts";
import type { Probe } from "./probe.ts";
import { MEDIA_TYPES, type AudioFormat } from "./types.ts";

export interface WavFormat {
  readonly audioFormat: number;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
}

export interface Wav {
  readonly format: WavFormat;
  readonly data: Uint8Array;
}

const ascii = (b: Uint8Array, at: number) => String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

export function parseWav(bytes: Uint8Array): Wav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || ascii(bytes, 0) !== "RIFF" || ascii(bytes, 8) !== "WAVE") throw new Error("lara-rost: not a wav file");
  let format: WavFormat | null = null;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt " && size >= 16) {
      const tag = view.getUint16(body, true);
      // WAVE_FORMAT_EXTENSIBLE (afconvert writes it) keeps the real format code in its sub-format's first two bytes.
      const audioFormat = tag === 0xfffe && size >= 40 ? view.getUint16(body + 24, true) : tag;
      format = {
        audioFormat,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (format === null) throw new Error("lara-rost: wav data before its format");
      return { format, data: bytes.subarray(body, Math.min(bytes.length, body + size)) };
    }
    at = body + size + (size % 2);
  }
  throw new Error("lara-rost: wav file without data");
}

export function buildWav(format: WavFormat, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(44 + data.length);
  const view = new DataView(out.buffer);
  const put = (at: number, s: string) => {
    for (let i = 0; i < 4; i += 1) out[at + i] = s.charCodeAt(i);
  };
  const blockAlign = (format.channels * format.bitsPerSample) / 8;
  put(0, "RIFF");
  view.setUint32(4, 36 + data.length, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, format.audioFormat, true);
  view.setUint16(22, format.channels, true);
  view.setUint32(24, format.sampleRate, true);
  view.setUint32(28, format.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, format.bitsPerSample, true);
  put(36, "data");
  view.setUint32(40, data.length, true);
  out.set(data, 44);
  return out;
}

export function wavSeconds(wav: Wav): number {
  return wav.data.length / ((wav.format.sampleRate * wav.format.channels * wav.format.bitsPerSample) / 8);
}

/** Joins wav files of one format; each part's length in seconds comes back too. */
export function concatWav(parts: readonly Uint8Array[]): { audio: Uint8Array; seconds: number[] } {
  const wavs = parts.map(parseWav);
  const first = wavs[0];
  if (first === undefined) throw new Error("lara-rost: nothing to join");
  const same = (f: WavFormat) =>
    f.audioFormat === first.format.audioFormat &&
    f.channels === first.format.channels &&
    f.sampleRate === first.format.sampleRate &&
    f.bitsPerSample === first.format.bitsPerSample;
  if (!wavs.every((w) => same(w.format))) throw new Error("lara-rost: clips differ in sample format; cannot join");
  const data = new Uint8Array(wavs.reduce((n, w) => n + w.data.length, 0));
  let at = 0;
  for (const w of wavs) {
    data.set(w.data, at);
    at += w.data.length;
  }
  return { audio: buildWav(first.format, data), seconds: wavs.map(wavSeconds) };
}

export interface JoinedAudio {
  readonly audio: Uint8Array;
  readonly mediaType: string;
  readonly seconds: number;
  /** Each part's length inside the joined file, so marks match the file exactly. */
  readonly partSeconds: readonly number[];
}

export type Joiner = (parts: readonly Uint8Array[], format: AudioFormat) => Promise<JoinedAudio>;

export function createJoiner(options: { readonly run: Runner; readonly probe: Probe }): Joiner {
  return async (parts, format) => {
    if (parts.length === 0) throw new Error("lara-rost: nothing to join");
    return withScratch(async (dir) => {
      if (format === "wav") {
        const { audio, seconds } = concatWav(parts);
        return { audio, mediaType: MEDIA_TYPES.wav, seconds: seconds.reduce((a, b) => a + b, 0), partSeconds: seconds };
      }
      if (format === "mp3") {
        const audio = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        const partSeconds: number[] = [];
        let at = 0;
        for (const [i, p] of parts.entries()) {
          audio.set(p, at);
          at += p.length;
          const path = join(dir, `part-${i}.mp3`);
          await writePrivate(path, p);
          partSeconds.push(await options.probe(path));
        }
        const whole = join(dir, "whole.mp3");
        await writePrivate(whole, audio);
        return { audio, mediaType: MEDIA_TYPES.mp3, seconds: await options.probe(whole), partSeconds };
      }
      const pcm: Uint8Array[] = [];
      for (const [i, p] of parts.entries()) {
        const from = join(dir, `part-${i}.m4a`);
        const to = join(dir, `part-${i}.wav`);
        await writePrivate(from, p);
        mustSucceed(await options.run(["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", from, to]), "afconvert");
        pcm.push(await readBytes(to));
      }
      const { audio: wav, seconds } = concatWav(pcm);
      const wavPath = join(dir, "whole.wav");
      const outPath = join(dir, "whole.m4a");
      await writePrivate(wavPath, wav);
      mustSucceed(await options.run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", wavPath, outPath]), "afconvert");
      return { audio: await readBytes(outPath), mediaType: MEDIA_TYPES.m4a, seconds: await options.probe(outPath), partSeconds: seconds };
    });
  };
}
