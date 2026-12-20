import { describe, expect, test } from "bun:test";
import { captureErrorOf, mediaRecorderCapture, pickMediaType, type BlobLike, type MediaDeps, type RecorderLike, type StreamLike } from "./capture.ts";

/** A hand-written MediaRecorder: start, data in pieces, stop. */
class FakeRecorder implements RecorderLike {
  state = "inactive";
  ondataavailable: ((event: { readonly data: BlobLike }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  started: number | undefined;
  constructor(
    readonly mimeType: string,
    private readonly pieces: readonly number[][],
  ) {}
  start(timesliceMs?: number): void {
    this.state = "recording";
    this.started = timesliceMs;
  }
  stop(): void {
    this.state = "inactive";
    for (const p of this.pieces) {
      const bytes = Uint8Array.from(p);
      this.ondataavailable?.({ data: { size: bytes.length, type: this.mimeType, arrayBuffer: async () => bytes.buffer } });
    }
    this.onstop?.();
  }
}

function fakeDeps(over: Partial<MediaDeps> & { supported?: string[]; pieces?: number[][]; failWith?: unknown } = {}) {
  let clock = 1000;
  const stopped: string[] = [];
  const recorders: FakeRecorder[] = [];
  const stream: StreamLike = { getTracks: () => [{ stop: () => stopped.push("track") }] };
  const supported = over.supported ?? ["audio/mp4"];
  const deps: MediaDeps = {
    getUserMedia: async () => {
      if (over.failWith !== undefined) throw over.failWith;
      return stream;
    },
    isTypeSupported: (t) => supported.includes(t),
    createRecorder: (_s, options) => {
      const r = new FakeRecorder(options.mimeType ?? "audio/webm", over.pieces ?? [[1, 2], [3]]);
      recorders.push(r);
      return r;
    },
    now: () => clock,
    meter: () => ({ level: () => 0.25, close: () => stopped.push("meter") }),
    ...over,
  };
  return { deps, stopped, recorders, advance: (ms: number) => (clock += ms) };
}

describe("pickMediaType", () => {
  test("Safari's audio/mp4 first, then WebM and Ogg; null when none", () => {
    expect(pickMediaType((t) => t === "audio/mp4" || t === "audio/webm")).toBe("audio/mp4");
    expect(pickMediaType((t) => t.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(pickMediaType(() => false)).toBeNull();
    expect(
      pickMediaType(() => {
        throw new Error("no");
      }),
    ).toBeNull();
  });
});

describe("mediaRecorderCapture with a fake recorder", () => {
  test("records, samples, and gives the bytes, type and seconds; the microphone is let go", async () => {
    const f = fakeDeps();
    const cap = mediaRecorderCapture(f.deps);
    expect(await cap.start()).toEqual({ ok: true });
    expect(f.recorders[0]?.started).toBe(1000);
    f.advance(2500);
    expect(cap.sample()).toEqual({ elapsedMs: 2500, level: 0.25 });
    const r = await cap.stop();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect([...r.clip.bytes]).toEqual([1, 2, 3]);
      expect(r.clip.mediaType).toBe("audio/mp4");
      expect(r.clip.seconds).toBe(2.5);
    }
    expect(f.stopped).toEqual(["meter", "track"]);
  });

  test("no getUserMedia: not available, in plain words", async () => {
    const f = fakeDeps();
    const { getUserMedia: _g, ...rest } = f.deps;
    const r = await mediaRecorderCapture(rest).start();
    expect(r).toEqual({ ok: false, error: { kind: "not-available", words: "Lära cannot record audio here. Use the microphone key on the keyboard (Apple dictation)." } });
  });

  test("refused and missing microphones", async () => {
    const denied = await mediaRecorderCapture(fakeDeps({ failWith: { name: "NotAllowedError" } }).deps).start();
    expect(denied.ok === false && denied.error.kind).toBe("permission-denied");
    const none = await mediaRecorderCapture(fakeDeps({ failWith: { name: "NotFoundError" } }).deps).start();
    expect(none.ok === false && none.error.kind).toBe("no-microphone");
    expect(captureErrorOf(new Error("x")).kind).toBe("capture-failed");
  });

  test("nothing recorded", async () => {
    const f = fakeDeps({ pieces: [] });
    const cap = mediaRecorderCapture(f.deps);
    await cap.start();
    expect(await cap.stop()).toEqual({ ok: false, error: { kind: "capture-failed", words: "Nothing was recorded." } });
  });

  test("a format no listener takes", async () => {
    const f = fakeDeps({ supported: [], createRecorder: () => new FakeRecorder("audio/x-strange", [[1]]) });
    const cap = mediaRecorderCapture(f.deps);
    await cap.start();
    const r = await cap.stop();
    expect(r.ok === false && r.error.words).toBe("This browser records in a format no listener takes.");
  });

  test("cancel throws the recording away and lets the microphone go", async () => {
    const f = fakeDeps();
    const cap = mediaRecorderCapture(f.deps);
    await cap.start();
    cap.cancel();
    expect(f.stopped).toEqual(["meter", "track"]);
    expect(await cap.stop()).toEqual({ ok: false, error: { kind: "capture-failed", words: "Nothing was being recorded." } });
  });

  test("an error while recording", async () => {
    const f = fakeDeps();
    const cap = mediaRecorderCapture(f.deps);
    await cap.start();
    f.recorders[0]?.onerror?.({});
    const r = await cap.stop();
    expect(r.ok === false && r.error.kind).toBe("capture-failed");
  });
});
