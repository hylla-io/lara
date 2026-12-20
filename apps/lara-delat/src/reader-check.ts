/**
 * The reader's self-check (Settings › Models, the reading row's "Test"): one tiny built-in picture, drawn here in
 * code ("2+2=4", no person's data), read through the configured chain, and each call shown as a step in plain
 * words: model, provider, time, tokens, thinking tokens, cost, and how it ended. Shared by the Mac (its route) and
 * the page (with the Mac off), so both say the same. Pure; no Node or Bun API.
 */
import { readFailureWords, readRegion, type ReaderModel } from "./reading.ts";

/** What the test picture says. */
export const CHECK_TEXT = "2+2=4";

/** A 5 by 7 bitmap of each character the picture draws, top row first. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
};

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: Uint8Array): number[] {
  const head = Uint8Array.from([...type].map((c) => c.charCodeAt(0)));
  const both = new Uint8Array(head.length + data.length);
  both.set(head);
  both.set(data, head.length);
  return [...u32(data.length), ...both, ...u32(crc32(both))];
}

/** zlib with stored (uncompressed) blocks: valid for every reader, and plain code. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const out: number[] = [0x78, 0x01];
  for (let at = 0; at < raw.length || at === 0; at += 65535) {
    const part = raw.subarray(at, Math.min(raw.length, at + 65535));
    const last = at + 65535 >= raw.length ? 1 : 0;
    out.push(last, part.length & 255, part.length >>> 8, ~part.length & 255, (~part.length >>> 8) & 255, ...part);
    if (last) break;
  }
  out.push(...u32(adler32(raw)));
  return Uint8Array.from(out);
}

/** The test picture: "2+2=4" in black on white, as a grayscale PNG. The same bytes every time. */
export function checkPicture(scale = 8): { readonly png: Uint8Array; readonly width: number; readonly height: number } {
  const margin = 4 * scale;
  const gap = 2 * scale;
  const chars = [...CHECK_TEXT];
  const width = margin * 2 + chars.length * 5 * scale + (chars.length - 1) * gap;
  const height = margin * 2 + 7 * scale;
  const raw = new Uint8Array((width + 1) * height).fill(255);
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
  chars.forEach((ch, i) => {
    const g = GLYPHS[ch]!;
    const left = margin + i * (5 * scale + gap);
    for (let gy = 0; gy < 7; gy++)
      for (let gx = 0; gx < 5; gx++) {
        if (g[gy]![gx] !== "1") continue;
        for (let dy = 0; dy < scale; dy++) {
          const row = (margin + gy * scale + dy) * (width + 1) + 1;
          raw.fill(0, row + left + gx * scale, row + left + gx * scale + scale);
        }
      }
  });
  const ihdr = Uint8Array.from([...u32(width), ...u32(height), 8, 0, 0, 0, 0]);
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", ihdr), ...chunk("IDAT", zlibStored(raw)), ...chunk("IEND", new Uint8Array(0))]);
  return { png, width, height };
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** One call of the check, as uttag's observed tells it (its CallStep): numbers and names only. */
export interface CheckCall {
  readonly model: string;
  readonly provider?: string;
  readonly ms: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens?: number;
  readonly costUsd?: number;
  readonly finish?: string;
  readonly reasoning?: "off" | "on";
  readonly maxOutputTokens?: number;
  readonly outcome: string;
  readonly status?: number;
}

/** One step as the page shows it. */
export interface CheckStep extends CheckCall {
  /** How the call ended, in plain words. */
  readonly words: string;
}

export interface CheckResult {
  readonly ok: boolean;
  /** The whole outcome in plain words. */
  readonly words: string;
  readonly steps: readonly CheckStep[];
  /** What every step cost together; absent when any did not say. */
  readonly costUsd?: number;
}

/** How one call ended, in plain words; never the model's or the provider's own text. */
export function stepWords(c: Pick<CheckCall, "outcome" | "status" | "reasoning" | "maxOutputTokens">): string {
  const asked = c.reasoning === "on" ? " (thinking on)" : c.reasoning === "off" ? " (thinking off)" : "";
  switch (c.outcome) {
    case "ok":
      return "Answered" + asked + ".";
    case "out-of-room":
      return "Ran out of room: it used all " + (c.maxOutputTokens ?? "its") + " tokens and wrote no answer" + asked + ".";
    case "cut-short":
      return "Its answer was cut short at " + (c.maxOutputTokens ?? "its") + " tokens" + asked + ".";
    case "bad-response":
      return "It answered, but the answer could not be read" + asked + ".";
    case "provider-error":
      return c.status === 429 ? "The provider was busy (429)." : c.status === 401 || c.status === 403 ? "The key was not accepted (" + c.status + ")." : "The provider refused" + (c.status !== undefined ? " (" + c.status + ")" : "") + ".";
    case "unreachable":
      return "The service could not be reached.";
    case "refused-by-limits":
      return "Stopped by Lära's daily cap; nothing was sent.";
    case "provider-not-allowed":
      return "Refused by Lära: that provider is not allowed.";
    case "aborted":
      return "Stopped.";
    default:
      return "It did not finish.";
  }
}

const sameText = (a: string): boolean => a.replace(/\s+/gu, "") === CHECK_TEXT;

/**
 * Reads the test picture through the model and says how each call went. calls is filled by the chain's watcher
 * (uttag's observed) while it runs; the check reads it when the reading is done. Never throws.
 */
export async function runReaderCheck(input: { model: ReaderModel; calls: readonly CheckCall[]; signal?: AbortSignal; reasoning?: "off" | "on" }): Promise<CheckResult> {
  let read: Awaited<ReturnType<typeof readRegion>>;
  try {
    read = await readRegion({ model: input.model, want: "text", base64: base64(checkPicture().png), ...(input.signal ? { signal: input.signal } : {}), ...(input.reasoning !== undefined ? { reasoning: input.reasoning } : {}) });
  } catch (e) {
    read = { ok: false, error: readFailureWords(e) };
  }
  const steps = input.calls.map((c) => ({ ...c, words: stepWords(c) }));
  const costs = steps.map((s) => s.costUsd);
  const costUsd = costs.every((c): c is number => typeof c === "number") ? costs.reduce((a, b) => a + b, 0) : undefined;
  const cost = costUsd !== undefined ? { costUsd } : {};
  if (!read.ok) return { ok: false, words: read.error, steps, ...cost };
  const text = read.reading.result.kind === "text" ? (read.reading.result.text ?? "") : (read.reading.result.latex ?? read.reading.result.text ?? "");
  return sameText(text)
    ? { ok: true, words: "The reader read the test picture right: " + CHECK_TEXT + ".", steps, ...cost }
    : { ok: false, words: "The reader answered, but not with " + CHECK_TEXT + ". Your settings work; this model may read badly.", steps, ...cost };
}
