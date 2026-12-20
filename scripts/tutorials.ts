#!/usr/bin/env bun
/**
 * Makes the tutorials that ship with Lära, from tutorials/*.ts: each one is played on the real pages in headless WebKit
 * (the browser suite's Playwright) on a fixture server with fake models, recorded, and paced to its narration.
 *
 *   bun run tutorials                       every tutorial, silent fake narration, into apps/lara-sida/site/help/media
 *   bun run tutorials --only first-page     some of them (ids, comma separated)
 *   bun run tutorials --voice openrouter:hexgrad/kokoro-82m:af_heart [--cap 0.25]
 *                                           real narration from lara-rost (a paid call per new sentence, within the cap)
 *   bun run tutorials --voice <id> --narrate-only
 *                                           only makes (or takes from the cache) the narration; no browser, no media. Needs the key
 *                                           when a sentence is new. A later run with --voice needs no key once every sentence is cached.
 *   bun run tutorials --cost [--voice <id>] what the real narration would send and cost now; nothing is called
 *   bun run tutorials --text                only the Help page's text catalog (no browser)
 *   bun run tutorials --out <folder>        somewhere else (git's rule is left as it is)
 *   bun run tutorials --commit              media kept in git: the media folder's .gitignore lets them in
 *   bun run tutorials --no-ffmpeg           keep Playwright's WebM as it is, even when ffmpeg is on this Mac
 *
 * Per tutorial it writes <out>/<id>/: video (webm, or mp4 through ffmpeg), poster.jpg, still-NN.jpg, say-NN.<audio>,
 * captions.vtt and manifest.json; and <out>/index.vtt, the Help page's index. Narration clips are cached by sentence
 * in tutorials/.cache, so a sentence that did not change is never made, or paid for, again.
 * On the developer's Mac a recording is a heavy run (a headless browser): send it through heavy-run.
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hashOf, TUTORIALS, type Listed } from "../tutorials/all.ts";
import { CATALOG_PATH, catalogText } from "../tutorials/catalog.ts";
import { posterIndex, sayOf, VIEWPORTS } from "../tutorials/format.ts";
import { indexVtt, parseManifest, type ChapterEntry, type TutorialManifest } from "../tutorials/manifest.ts";
import { cachedLength, cachedNarrator, type CachedNarrator, type Clip, fakeNarrator, memoryEdges, narrateAll, placeWavs } from "../tutorials/narration.ts";
import { CACHE_DIR, MEDIA_DIR, ROOT } from "../tutorials/paths.ts";
import { type Played, playTutorial } from "../tutorials/play.ts";
import type { Browser, Page } from "../tutorials/pw.ts";
import { charactersSent, expectedUsd, keyIsSet, keyVariableOf, OWNER_VOICE, rostNarrator } from "../tutorials/rost-voice.ts";
import { type BeatRun, beatStartsFromMarks, captionCues, chapterTitle, clock, quietStretches, type Span, syncColourOf, toVtt, videoEndMs } from "../tutorials/timing.ts";

/** Every beat's sentence, in order over the whole tutorial. */
const allSays = (t: Listed["tutorial"]): string[] => t.steps.flatMap((s) => s.beats.map((b) => b.say));


/** lara-sida's .gitignore: it holds the one rule that keeps the media out of git, or, after --commit, lets them in. */
export const GITIGNORE = join(ROOT, "apps", "lara-sida", ".gitignore");
export const IGNORED = "# The tutorials' media, made by bun run tutorials (scripts/tutorials.ts); not kept in git.\n# bun run tutorials --commit rewrites this file to keep them.\nsite/help/media/\n";
export const COMMITTED = "# The tutorials' media are kept in git: made by bun run tutorials --commit.\n# bun run tutorials (without --commit) rewrites this file to leave them out again.\n";

interface Flags {
  readonly only: readonly string[] | null;
  readonly out: string;
  readonly voice: string | null;
  readonly cap: number;
  readonly cost: boolean;
  readonly narrateOnly: boolean;
  readonly text: boolean;
  readonly commit: boolean;
  readonly ffmpeg: boolean;
}

export function parseFlags(argv: readonly string[]): Flags {
  const value = (name: string): string | null => {
    const i = argv.indexOf(name);
    if (i < 0) return null;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(name + " needs a value");
    return v;
  };
  const known = ["--only", "--out", "--voice", "--cap", "--cost", "--narrate-only", "--text", "--commit", "--no-ffmpeg"];
  for (const a of argv) if (a.startsWith("--") && !known.includes(a)) throw new Error("unknown option " + a);
  const cap = Number(value("--cap") ?? "0.25");
  if (!(cap > 0 && cap <= 5)) throw new Error("--cap is dollars a day, above 0 and at most 5");
  return {
    only: value("--only")?.split(",").map((s) => s.trim()).filter((s) => s !== "") ?? null,
    out: value("--out") ?? MEDIA_DIR,
    voice: value("--voice"),
    cap,
    cost: argv.includes("--cost"),
    narrateOnly: argv.includes("--narrate-only"),
    text: argv.includes("--text"),
    commit: argv.includes("--commit"),
    ffmpeg: !argv.includes("--no-ffmpeg"),
  };
}

const say = (line: string) => console.log(line);

async function writeCatalog(): Promise<void> {
  await writeFile(CATALOG_PATH, await catalogText(TUTORIALS));
  say("catalog: " + CATALOG_PATH);
}

/** What the real narration would send now: every sentence not yet in the cache for that voice. */
async function cost(voice: string): Promise<void> {
  const narrator = cachedNarrator({ voice, speak: async () => { throw new Error("no call in --cost"); }, join: async () => { throw new Error("no call in --cost"); } }, join(CACHE_DIR, "clips"));
  const all = TUTORIALS.filter((l) => l.tutorial.rebuilding !== true).flatMap((l) => l.tutorial.steps.flatMap((s) => s.beats.map((b) => b.say)));
  const unique = [...new Set(all.map((s) => s.trim()))];
  const missing: string[] = [];
  for (const s of unique) if (!(await narrator.has(s))) missing.push(s);
  const usd = expectedUsd(missing, voice);
  say("voice: " + voice);
  say("sentences: " + unique.length + " in all, " + missing.length + " not made yet");
  say("characters sent: " + charactersSent(missing) + " (of " + charactersSent(unique) + " in all)");
  say("expected cost: " + (usd === null ? "unknown for this voice" : "$" + usd.toFixed(4)) + " (lara-rost's price table)");
}

function ffmpegPath(): string | null {
  return Bun.which("ffmpeg");
}

async function run(argv: readonly string[]): Promise<number> {
  const cmd = Bun.spawn(argv as string[], { stdout: "pipe", stderr: "pipe" });
  const err = await new Response(cmd.stderr).text();
  const code = await cmd.exited;
  if (code !== 0) console.error(err.trim());
  return code;
}

/** The sync mark's corner (kit.ts): read for the beats' times, then painted out of the made video. */
const MARK = { x: 3, y: 3, size: 6, cover: "delogo=x=1:y=1:w=12:h=12" };

/**
 * The sync mark in every frame of the recording, with the frame's time: its corner, averaged to one pixel, as raw RGB,
 * and each frame's time from showinfo. Null when ffmpeg cannot read it.
 */
async function syncFrames(ffmpeg: string, video: string): Promise<{ t: number; colour: 0 | 1 | null }[] | null> {
  const cmd = Bun.spawn([ffmpeg, "-hide_banner", "-i", video, "-vf", "crop=" + MARK.size + ":" + MARK.size + ":" + MARK.x + ":" + MARK.y + ",scale=1:1:flags=area,showinfo", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { stdout: "pipe", stderr: "pipe" });
  const [raw, err] = await Promise.all([new Response(cmd.stdout).arrayBuffer(), new Response(cmd.stderr).text()]);
  if ((await cmd.exited) !== 0) return null;
  const px = new Uint8Array(raw);
  const times = [...err.matchAll(/pts_time:\s*([0-9.]+)/g)].map((m) => Number(m[1]));
  if (times.length * 3 !== px.length) return null;
  return times.map((t, i) => ({ t, colour: syncColourOf(px[i * 3]!, px[i * 3 + 1]!, px[i * 3 + 2]!) }));
}

/**
 * H.264 at a low frame rate: a screen of a UI changes little, so this is small and plays on every iPad. The video is cut
 * to durationMs, and the narration padded with quiet to the same length, so sound and picture end together.
 */
async function toMp4(ffmpeg: string, from: string, to: string, trimMs: number, durationMs: number, narration: readonly { file: string; atMs: number }[]): Promise<boolean> {
  const args = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-ss", (trimMs / 1000).toFixed(3), "-i", from];
  for (const n of narration) args.push("-i", n.file);
  const video = "[0:v]" + MARK.cover + "[vout]";
  if (narration.length > 0) {
    const parts = narration.map((n, i) => "[" + (i + 1) + ":a]adelay=" + Math.max(0, Math.round(n.atMs)) + ":all=1[a" + i + "]");
    const mix = narration.map((_, i) => "[a" + i + "]").join("") + "amix=inputs=" + narration.length + ":normalize=0:dropout_transition=0,apad=whole_dur=" + (durationMs / 1000).toFixed(3) + "[aout]";
    args.push("-filter_complex", [video, ...parts, mix].join(";"), "-map", "[vout]", "-map", "[aout]", "-c:a", "aac", "-b:a", "64k", "-ac", "1");
  } else args.push("-filter_complex", video, "-map", "[vout]", "-an");
  args.push("-t", (durationMs / 1000).toFixed(3), "-r", "12", "-c:v", "libx264", "-preset", "slow", "-crf", "31", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-movflags", "+faststart", to);
  return (await run(args)) === 0;
}

/**
 * A step's narration as one file: each sentence's clip at its beat's start, quiet between, as the video shows it.
 * WAV is placed here; any other format through ffmpeg.
 */
async function stepAudio(ffmpeg: string | null, work: string, name: string, parts: readonly { clip: Clip; atMs: number }[]): Promise<{ file: string; ms: number }> {
  if (parts.every((p) => p.clip.ext === "wav")) {
    const placed = placeWavs(parts.map((p) => ({ audio: p.clip.audio, atMs: p.atMs })));
    await writeFile(join(work, name + ".wav"), placed.audio);
    return { file: name + ".wav", ms: placed.ms };
  }
  if (ffmpeg === null) throw new Error("a voiced recording needs ffmpeg to place each sentence at its beat");
  const ext = parts[0]!.clip.ext;
  const inputs: string[] = [];
  for (const [k, p] of parts.entries()) {
    const f = join(work, "." + name + "-" + k + "." + p.clip.ext);
    await writeFile(f, p.clip.audio);
    inputs.push("-i", f);
  }
  const delays = parts.map((p, k) => "[" + k + ":a]adelay=" + Math.max(0, Math.round(p.atMs)) + ":all=1[a" + k + "]");
  const mix = parts.map((_, k) => "[a" + k + "]").join("") + "amix=inputs=" + parts.length + ":normalize=0:dropout_transition=0[aout]";
  const out = join(work, name + "." + ext);
  const ok = (await run([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", ...inputs, "-filter_complex", [...delays, mix].join(";"), "-map", "[aout]", "-ac", "1", out])) === 0;
  for (let k = 0; k < parts.length; k++) await rm(join(work, "." + name + "-" + k + "." + parts[k]!.clip.ext), { force: true });
  if (!ok) throw new Error("ffmpeg could not place the narration of " + name);
  const last = parts.at(-1)!;
  return { file: name + "." + ext, ms: Math.round(last.atMs + last.clip.ms) };
}

/** Each beat's start, caption end and end, and each step's span, on the video's own time where its sync mark says so. */
async function videoTimes(ffmpeg: string | null, played: Played): Promise<{ fromVideo: boolean; spans: Span[]; beats: BeatRun[][] }> {
  const flat = played.beats.flat();
  const frames = ffmpeg === null || played.videoPath === null ? null : await syncFrames(ffmpeg, played.videoPath);
  const starts = frames === null ? null : beatStartsFromMarks(frames, flat.length);
  if (starts === null) return { fromVideo: false, spans: [...played.spans], beats: played.beats.map((b) => [...b]) };
  const at = starts.map((s) => Math.round(s * 1000));
  let k = 0;
  const beats = played.beats.map((runs) =>
    runs.map((r) => {
      const i = k++;
      const start = at[i]!;
      const end = i + 1 < at.length ? at[i + 1]! : start + (r.endMs - r.startMs);
      return { startMs: start, cueEndMs: Math.min(end, start + (r.cueEndMs - r.startMs)), endMs: end };
    }),
  );
  return { fromVideo: true, spans: beats.map((b) => ({ startMs: b[0]!.startMs, endMs: b.at(-1)!.endMs })), beats };
}

async function record(browser: Browser, l: Listed, narrator: CachedNarrator, flags: Flags): Promise<TutorialManifest> {
  const t = l.tutorial;
  const work = join(flags.out, "." + t.id + ".making");
  await rm(work, { recursive: true, force: true });
  await mkdir(join(work, "video"), { recursive: true });
  // The narration first: each sentence's length is known before its beat is played.
  const clips: Clip[][] = [];
  for (const step of t.steps) {
    const said: Clip[] = [];
    for (const b of step.beats) said.push(await narrator.speak(b.say));
    clips.push(said);
  }
  const stills: string[] = [];
  const played = await playTutorial(browser, t, {
    paced: true,
    videoDir: join(work, "video"),
    sentenceMs: clips.map((c) => c.map((x) => x.ms)),
    afterStep: async (i: number, page: Page) => {
      const name = "still-" + String(i + 1).padStart(2, "0") + ".jpg";
      await page.screenshot({ path: join(work, name), type: "jpeg", quality: 62 });
      stills.push(name);
    },
  });
  if (played.videoPath === null) throw new Error(t.id + ": no video was recorded");
  await copyFile(join(work, stills[posterIndex(t)]!), join(work, "poster.jpg"));
  const ffmpeg = flags.ffmpeg ? ffmpegPath() : null;
  // The video's own times for each beat, from its sync mark: the browser's recording can drop frames (a new page
  // loading), so the clock's times drift from the picture. Without ffmpeg, or with a mark not found, the clock's.
  const timed = await videoTimes(ffmpeg, played);
  if (!timed.fromVideo) say("note " + t.id + ": the sync mark was not found in every beat; captions follow the clock");
  const timeline = { spans: timed.spans, beats: timed.beats };
  // Where the video ends: a little after the last word; and the quiet stretches a person would wait through.
  const spoken = timeline.beats.flatMap((runs, i) => runs.map((r, j) => ({ startMs: r.startMs, audioMs: clips[i]![j]!.ms, cueEndMs: r.cueEndMs })));
  const endMs = videoEndMs(spoken);
  for (const q of quietStretches(spoken, endMs)) {
    const at = Math.max(0, (timeline.spans[0]?.startMs ?? 0) - 400);
    say("note " + t.id + ": " + (q.ms / 1000).toFixed(1) + " s with nothing said from " + ((q.fromMs - at) / 1000).toFixed(1) + " s, after \"" + chapterTitle(allSays(t)[q.after] ?? "") + "\"");
  }
  // Each step's narration, its sentences where their beats started.
  const audio: { file: string; ms: number }[] = [];
  for (const [i, runs] of timeline.beats.entries()) {
    const from = timeline.spans[i]!.startMs;
    audio.push(await stepAudio(ffmpeg, work, "say-" + String(i + 1).padStart(2, "0"), runs.map((r, j) => ({ clip: clips[i]![j]!, atMs: r.startMs - from }))));
  }
  // With ffmpeg: H.264, cut to just before the first step, the real narration inside it. Without: Playwright's WebM as it is.
  let trimMs = 0;
  let video: TutorialManifest["video"];
  const withVoice = narrator.voice !== "fake";
  if (ffmpeg !== null) {
    trimMs = Math.max(0, (timeline.spans[0]?.startMs ?? 0) - 400);
    const narration = withVoice ? timeline.spans.map((sp, i) => ({ file: join(work, audio[i]!.file), atMs: sp.startMs - trimMs })) : [];
    const ok = await toMp4(ffmpeg, played.videoPath, join(work, "video.mp4"), trimMs, endMs - trimMs, narration);
    if (!ok) throw new Error(t.id + ": ffmpeg failed; run with --no-ffmpeg to keep the WebM");
    video = { src: "video.mp4", type: "video/mp4", bytes: (await stat(join(work, "video.mp4"))).size, withNarration: withVoice };
  } else {
    await rename(played.videoPath, join(work, "video.webm"));
    video = { src: "video.webm", type: "video/webm", bytes: (await stat(join(work, "video.webm"))).size, withNarration: false };
  }
  await rm(join(work, "video"), { recursive: true, force: true });
  // A chapter ends where the video does, at the latest.
  const spans = timeline.spans.map((sp) => ({ startMs: sp.startMs - trimMs, endMs: Math.min(sp.endMs, ffmpeg !== null ? endMs : Infinity) - trimMs }));
  const chapters: ChapterEntry[] = t.steps.map((st, i) => ({ title: chapterTitle(sayOf(st)), say: sayOf(st), startMs: spans[i]!.startMs, endMs: spans[i]!.endMs, still: stills[i]!, audio: audio[i]!.file, audioMs: audio[i]!.ms }));
  const cues = captionCues(t.steps.flatMap((st, i) => st.beats.map((b, j) => ({ say: b.say, startMs: timeline.beats[i]![j]!.startMs - trimMs, cueEndMs: timeline.beats[i]![j]!.cueEndMs - trimMs }))));
  await writeFile(join(work, "captions.vtt"), toVtt(cues));
  const { width, height } = VIEWPORTS[t.device];
  const manifest = parseManifest({
    v: 1, id: t.id, number: l.number, title: t.title, summary: t.summary, device: t.device, width, height,
    hash: await hashOf(l), voice: narrator.voice, durationMs: ffmpeg !== null ? endMs - trimMs : (spans.at(-1)?.endMs ?? 0) + 700, video, poster: "poster.jpg", captions: "captions.vtt", chapters,
  });
  await writeFile(join(work, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const dest = join(flags.out, t.id);
  await rm(dest, { recursive: true, force: true });
  await rename(work, dest);
  return manifest;
}

/** Every manifest in the folder, read back; a folder that does not read is left out with a line. */
async function readManifests(out: string): Promise<TutorialManifest[]> {
  const found: TutorialManifest[] = [];
  let names: string[] = [];
  try {
    names = await readdir(out);
  } catch {
    return [];
  }
  for (const n of names) {
    if (n.startsWith(".")) continue;
    try {
      found.push(parseManifest(JSON.parse(await readFile(join(out, n, "manifest.json"), "utf8"))));
    } catch {
      // Not a tutorial's folder.
    }
  }
  return found;
}

async function folderBytes(dir: string): Promise<number> {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) n += e.isDirectory() ? await folderBytes(join(dir, e.name)) : (await stat(join(dir, e.name))).size;
  return n;
}

export async function main(argv: readonly string[]): Promise<number> {
  const flags = parseFlags(argv);
  if (flags.text) {
    await writeCatalog();
    return 0;
  }
  if (flags.cost) {
    await cost(flags.voice ?? OWNER_VOICE);
    return 0;
  }
  const chosen = TUTORIALS.filter((l) => l.tutorial.rebuilding !== true && (flags.only === null || flags.only.includes(l.tutorial.id)));
  if (flags.only !== null) for (const id of flags.only) if (!TUTORIALS.some((l) => l.tutorial.id === id)) throw new Error("no tutorial " + id);
  if (flags.narrateOnly && flags.voice === null) throw new Error("--narrate-only needs --voice");
  // Silent: each sentence as long as the owner's voice said it, where its clip is cached, so the pacing is the voiced one's.
  const clipsDir = join(CACHE_DIR, "clips");
  const inner = flags.voice === null ? fakeNarrator(undefined, cachedLength(clipsDir, OWNER_VOICE)) : await rostNarrator(flags.voice, join(CACHE_DIR, "rost"), flags.cap);
  const narrator = flags.voice === null ? cachedNarrator(inner, clipsDir, memoryEdges()) : cachedNarrator(inner, clipsDir);
  // The key is read from the environment only when a sentence has to be made; a fully cached run needs none.
  if (flags.voice !== null) {
    const sentences = chosen.flatMap((l) => l.tutorial.steps.flatMap((s) => s.beats.map((b) => b.say)));
    const variable = keyVariableOf(flags.voice);
    await narrateAll(narrator, sentences, { variable, set: keyIsSet(variable) });
    if (flags.narrateOnly) {
      const c = narrator.counts();
      say("narration: " + c.made + " sentences made, " + c.hits + " from the cache, voice " + narrator.voice);
      return 0;
    }
  }
  await mkdir(flags.out, { recursive: true });
  if (flags.out === MEDIA_DIR) await writeFile(GITIGNORE, flags.commit ? COMMITTED : IGNORED);
  const playwright = join(ROOT, "tests", "browser", "node_modules", "playwright", "index.mjs");
  const { webkit } = (await import(playwright)) as { webkit: { launch(o: { headless: boolean }): Promise<Browser> } };
  const browser = await webkit.launch({ headless: true });
  let failed = 0;
  try {
    for (const l of chosen) {
      const t0 = Date.now();
      try {
        const m = await record(browser, l, narrator, flags);
        say("made " + l.number + " " + m.id + ": " + clock(m.durationMs) + ", video " + (m.video!.bytes / 1e6).toFixed(2) + " MB, all " + ((await folderBytes(join(flags.out, m.id))) / 1e6).toFixed(2) + " MB (" + ((Date.now() - t0) / 1000).toFixed(0) + " s)");
      } catch (e) {
        failed++;
        say("FAIL " + l.number + " " + l.tutorial.id + ": " + (e instanceof Error ? e.message : String(e)));
      }
    }
  } finally {
    await browser.close();
  }
  const manifests = await readManifests(flags.out);
  await writeFile(join(flags.out, "index.vtt"), indexVtt(manifests));
  await writeCatalog();
  const c = narrator.counts();
  say("narration: " + c.made + " sentences made, " + c.hits + " from the cache, voice " + narrator.voice);
  say("media: " + manifests.length + " tutorials, " + ((await folderBytes(flags.out)) / 1e6).toFixed(2) + " MB in " + flags.out);
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) {
  main(Bun.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(2);
    },
  );
}
