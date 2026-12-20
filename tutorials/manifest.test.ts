import { describe, expect, test } from "bun:test";
import { helpEntry, indexVtt, parseManifest, staleLines, type TutorialManifest } from "./manifest.ts";
import { parseVtt } from "./timing.ts";

const H = "a".repeat(64);
const good = {
  v: 1, id: "first-page", number: 1, title: "Your first page", summary: "Write.", device: "ipad", width: 1180, height: 820, hash: H, voice: "fake", durationMs: 9000,
  video: { src: "video.mp4", type: "video/mp4", bytes: 1234, withNarration: false }, poster: "poster.jpg", captions: "captions.vtt",
  chapters: [
    { title: "One", say: "One.", startMs: 500, endMs: 4000, still: "still-01.jpg", audio: "say-01.wav", audioMs: 2000 },
    { title: "Two", say: "Two.", startMs: 4000, endMs: 8000, still: "still-02.jpg", audio: "say-02.wav", audioMs: 2000 },
  ],
};

describe("the manifest", () => {
  test("reads back what the recorder writes", () => {
    const m = parseManifest(JSON.parse(JSON.stringify(good)));
    expect(m.chapters.length).toBe(2);
    expect(m.video?.withNarration).toBe(false);
  });
  test("refuses files outside its folder, overlapping chapters and a bad hash", () => {
    expect(() => parseManifest({ ...good, poster: "../poster.jpg" })).toThrow();
    expect(() => parseManifest({ ...good, video: { ...good.video, src: "/etc/x.mp4" } })).toThrow();
    expect(() => parseManifest({ ...good, chapters: [good.chapters[0], { ...good.chapters[1], startMs: 3000 }] })).toThrow();
    expect(() => parseManifest({ ...good, hash: "x" })).toThrow();
    expect(() => parseManifest({ ...good, v: 2 })).toThrow();
    expect(() => parseManifest({ ...good, video: { ...good.video, type: "video/ogg" } })).toThrow();
  });
});

describe("the staleness check", () => {
  const scripts = [{ number: 1, id: "first-page", title: "Your first page", hash: H }, { number: 5, id: "agent", title: "The agent on the page", hash: "b".repeat(64) }];
  const made = (list: TutorialManifest[]) => new Map(list.map((m) => [m.id, m]));
  test("no media at all is not a fault: they are made at build", () => {
    expect(staleLines(scripts, new Map())).toEqual([]);
  });
  test("a script changed since its media were made is named, with the command", () => {
    const m1 = parseManifest(good);
    const m5 = parseManifest({ ...good, id: "agent", number: 5, hash: "c".repeat(64) });
    expect(staleLines(scripts, made([m1, m5]))).toEqual(["tutorial 5 (The agent on the page) is out of date: run bun run tutorials"]);
  });
  test("a script with no media, and media with no script, are named", () => {
    const m1 = parseManifest(good);
    const old = parseManifest({ ...good, id: "gone" });
    expect(staleLines(scripts, made([m1, old]))).toEqual(["tutorial 5 (The agent on the page) has no media: run bun run tutorials", "media for gone have no script any more: run bun run tutorials"]);
  });
});

describe("the Help page's index", () => {
  test("one metadata cue with every tutorial, paths under the media folder", () => {
    const m = parseManifest(good);
    const cues = parseVtt(indexVtt([m]));
    expect(cues.length).toBe(1);
    const value = JSON.parse(cues[0]!.text) as { v: number; tutorials: ReturnType<typeof helpEntry>[] };
    expect(value.v).toBe(1);
    expect(value.tutorials[0]!.video?.src).toBe("/help/media/first-page/video.mp4");
    expect(value.tutorials[0]!.chapters[1]!.audio).toBe("/help/media/first-page/say-02.wav");
    expect(value.tutorials[0]!.length).toBe("0:09");
  });
  test("a title holding --> cannot end the cue early", () => {
    const m = parseManifest({ ...good, title: "A --> B" });
    const cues = parseVtt(indexVtt([m]));
    expect(cues.length).toBe(1);
    expect(cues[0]!.text.includes("-->")).toBe(false);
  });
});
