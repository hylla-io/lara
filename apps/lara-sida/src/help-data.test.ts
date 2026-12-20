import { describe, expect, test } from "bun:test";
import { captionAt, chapterAt, clockText, helpHash, helpRoute, lengthWords, narrationAt, NOT_MADE, parseHelpIndex, speedLabel } from "./help-data.ts";

const ch = (i: number, startMs: number, endMs: number, audioMs: number) => ({ title: "Step " + i, startMs, endMs, still: "/help/media/a/still-0" + i + ".jpg", audio: "/help/media/a/say-0" + i + ".wav", audioMs });
const entry = { id: "a", durationMs: 9000, length: "0:09", voice: "fake", poster: "/help/media/a/poster.jpg", captions: "/help/media/a/captions.vtt", video: { src: "/help/media/a/video.mp4", type: "video/mp4", withNarration: false }, chapters: [ch(1, 1000, 4000, 2500), ch(2, 4000, 8000, 3000)] };

describe("the index", () => {
  test("reads the tutorials it holds", () => {
    const got = parseHelpIndex(JSON.stringify({ v: 1, tutorials: [entry] }));
    expect(got?.get("a")?.chapters.length).toBe(2);
    expect(got?.get("a")?.video?.type).toBe("video/mp4");
  });
  test("leaves out a tutorial that points outside the media folder", () => {
    const bad = { ...entry, id: "b", poster: "https://example.com/x.jpg" };
    const up = { ...entry, id: "c", chapters: [{ ...ch(1, 0, 1, 1), audio: "/help/media/../../api/x.wav" }] };
    const got = parseHelpIndex(JSON.stringify({ v: 1, tutorials: [entry, bad, up] }));
    expect([...(got?.keys() ?? [])]).toEqual(["a"]);
  });
  test("is not an index when it is not version 1 JSON", () => {
    expect(parseHelpIndex("WEBVTT")).toBeNull();
    expect(parseHelpIndex(JSON.stringify({ v: 2, tutorials: [] }))).toBeNull();
  });
});

describe("where a time falls", () => {
  test("the chapter: the last one started, the first before any", () => {
    expect(chapterAt(entry.chapters, 0)).toBe(0);
    expect(chapterAt(entry.chapters, 3999)).toBe(0);
    expect(chapterAt(entry.chapters, 4000)).toBe(1);
    expect(chapterAt(entry.chapters, 99999)).toBe(1);
  });
  test("the narration: its clip and offset while it lasts, nothing in the quiet after", () => {
    expect(narrationAt(entry.chapters, 500)).toBeNull();
    expect(narrationAt(entry.chapters, 1200)).toEqual({ chapter: 0, src: "/help/media/a/say-01.wav", offsetMs: 200 });
    expect(narrationAt(entry.chapters, 3600)).toBeNull();
    expect(narrationAt(entry.chapters, 6500)).toEqual({ chapter: 1, src: "/help/media/a/say-02.wav", offsetMs: 2500 });
  });
  test("the caption: the cue that covers it, or nothing", () => {
    const cues = [{ startMs: 0, endMs: 1000, text: "One." }, { startMs: 1000, endMs: 2000, text: "Two." }];
    expect(captionAt(cues, 999)).toBe("One.");
    expect(captionAt(cues, 1000)).toBe("Two.");
    expect(captionAt(cues, 2000)).toBe("");
  });
});

describe("words and addresses", () => {
  test("a clock and its words", () => {
    expect(clockText(65_400)).toBe("1:05");
    expect(clockText(-5)).toBe("0:00");
    expect(lengthWords(65_000)).toBe("1 minute 5 seconds");
    expect(lengthWords(120_000)).toBe("2 minutes");
    expect(lengthWords(1000)).toBe("1 second");
  });
  test("routes go there and back", () => {
    for (const r of [{ view: "list" }, { view: "watch", id: "first-page" }, { view: "read", id: "first-page" }] as const) expect(helpRoute(helpHash(r) || "#")).toEqual(r);
    expect(helpRoute("#t=../x")).toEqual({ view: "list" });
  });
  test("plain words", () => {
    expect(NOT_MADE).toContain("bun run tutorials");
    expect(speedLabel(1.25)).toBe("1.25×");
  });
});
