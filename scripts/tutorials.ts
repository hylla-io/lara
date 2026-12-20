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
import { posterIndex, VIEWPORTS } from "../tutorials/format.ts";
import { indexVtt, parseManifest, type ChapterEntry, type TutorialManifest } from "../tutorials/manifest.ts";
import { cachedNarrator, type CachedNarrator, fakeNarrator, type Joined, narrateAll } from "../tutorials/narration.ts";
import { CACHE_DIR, MEDIA_DIR, ROOT } from "../tutorials/paths.ts";
import { playTutorial } from "../tutorials/play.ts";
import type { Browser, Page } from "../tutorials/pw.ts";
import { charactersSent, expectedUsd, keyIsSet, keyVariableOf, OWNER_VOICE, rostNarrator } from "../tutorials/rost-voice.ts";
import { captionCues, chapterTitle, clock, sentencesOf, toVtt } from "../tutorials/timing.ts";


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
  const all = TUTORIALS.filter((l) => l.tutorial.rebuilding !== true).flatMap((l) => l.tutorial.steps.flatMap((s) => sentencesOf(s.say)));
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

/** H.264 at a low frame rate: a screen of a UI changes little, so this is small and plays on every iPad. */
async function toMp4(ffmpeg: string, from: string, to: string, trimMs: number, narration: readonly { file: string; atMs: number }[]): Promise<boolean> {
  const args = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-ss", (trimMs / 1000).toFixed(3), "-i", from];
  for (const n of narration) args.push("-i", n.file);
  if (narration.length > 0) {
    const parts = narration.map((n, i) => "[" + (i + 1) + ":a]adelay=" + Math.max(0, Math.round(n.atMs)) + ":all=1[a" + i + "]");
    const mix = narration.map((_, i) => "[a" + i + "]").join("") + "amix=inputs=" + narration.length + ":normalize=0:dropout_transition=0[aout]";
    args.push("-filter_complex", [...parts, mix].join(";"), "-map", "0:v", "-map", "[aout]", "-c:a", "aac", "-b:a", "64k", "-ac", "1");
  } else args.push("-an");
  args.push("-r", "12", "-c:v", "libx264", "-preset", "slow", "-crf", "31", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-movflags", "+faststart", to);
  return (await run(args)) === 0;
}

async function record(browser: Browser, l: Listed, narrator: CachedNarrator, flags: Flags): Promise<TutorialManifest> {
  const t = l.tutorial;
  const work = join(flags.out, "." + t.id + ".making");
  await rm(work, { recursive: true, force: true });
  await mkdir(join(work, "video"), { recursive: true });
  // The narration first: each step's length is known before the step is played.
  const steps: { joined: Joined; file: string }[] = [];
  for (const [i, step] of t.steps.entries()) {
    const clips = [];
    for (const s of sentencesOf(step.say)) clips.push(await narrator.speak(s));
    const joined = await narrator.join(clips);
    const file = "say-" + String(i + 1).padStart(2, "0") + "." + joined.ext;
    await writeFile(join(work, file), joined.audio);
    steps.push({ joined, file });
  }
  const stills: string[] = [];
  const played = await playTutorial(browser, t, {
    paced: true,
    videoDir: join(work, "video"),
    narrationMs: steps.map((s) => s.joined.ms),
    afterStep: async (i: number, page: Page) => {
      const name = "still-" + String(i + 1).padStart(2, "0") + ".jpg";
      await page.screenshot({ path: join(work, name), type: "jpeg", quality: 62 });
      stills.push(name);
    },
  });
  if (played.videoPath === null) throw new Error(t.id + ": no video was recorded");
  await copyFile(join(work, stills[posterIndex(t)]!), join(work, "poster.jpg"));
  // With ffmpeg: H.264, cut to just before the first step, the real narration inside it. Without: Playwright's WebM as it is.
  const ffmpeg = flags.ffmpeg ? ffmpegPath() : null;
  let trimMs = 0;
  let video: TutorialManifest["video"];
  const withVoice = narrator.voice !== "fake";
  if (ffmpeg !== null) {
    trimMs = Math.max(0, (played.spans[0]?.startMs ?? 0) - 400);
    const narration = withVoice ? played.spans.map((s, i) => ({ file: join(work, steps[i]!.file), atMs: s.startMs - trimMs })) : [];
    const ok = await toMp4(ffmpeg, played.videoPath, join(work, "video.mp4"), trimMs, narration);
    if (!ok) throw new Error(t.id + ": ffmpeg failed; run with --no-ffmpeg to keep the WebM");
    video = { src: "video.mp4", type: "video/mp4", bytes: (await stat(join(work, "video.mp4"))).size, withNarration: withVoice };
  } else {
    await rename(played.videoPath, join(work, "video.webm"));
    video = { src: "video.webm", type: "video/webm", bytes: (await stat(join(work, "video.webm"))).size, withNarration: false };
  }
  await rm(join(work, "video"), { recursive: true, force: true });
  const spans = played.spans.map((s) => ({ startMs: s.startMs - trimMs, endMs: s.endMs - trimMs }));
  const chapters: ChapterEntry[] = t.steps.map((s, i) => ({ title: chapterTitle(s.say), say: s.say, startMs: spans[i]!.startMs, endMs: spans[i]!.endMs, still: stills[i]!, audio: steps[i]!.file, audioMs: steps[i]!.joined.ms }));
  const cues = captionCues(t.steps.map((s, i) => ({ say: s.say, startMs: spans[i]!.startMs, endMs: spans[i]!.endMs, sentenceMs: steps[i]!.joined.partMs })));
  await writeFile(join(work, "captions.vtt"), toVtt(cues));
  const { width, height } = VIEWPORTS[t.device];
  const manifest = parseManifest({
    v: 1, id: t.id, number: l.number, title: t.title, summary: t.summary, device: t.device, width, height,
    hash: await hashOf(l), voice: narrator.voice, durationMs: (spans.at(-1)?.endMs ?? 0) + 700, video, poster: "poster.jpg", captions: "captions.vtt", chapters,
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
  const inner = flags.voice === null ? fakeNarrator() : await rostNarrator(flags.voice, join(CACHE_DIR, "rost"), flags.cap);
  const narrator = cachedNarrator(inner, join(CACHE_DIR, "clips"));
  // The key is read from the environment only when a sentence has to be made; a fully cached run needs none.
  if (flags.voice !== null) {
    const sentences = chosen.flatMap((l) => l.tutorial.steps.flatMap((s) => sentencesOf(s.say)));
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
