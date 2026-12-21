#!/usr/bin/env bun
/**
 * The browser suite: headless WebKit at iPad and phone sizes, light and dark, once with reduced motion, against
 * lara-server on free loopback ports with temporary data folders. Exits 1 on any failure.
 *
 *   bun src/run.ts [--workers <n>] [--only <file|unit>[,…]] [--shard <i>/<n>] [--shots <folder>] [--timings [<file>]] [--serial] [--profile]
 *
 * The suite is a list of units (UNITS below). Each unit is one step file, or one independent part of one, and starts
 * every server it needs itself, fresh: no unit sees what another left. By default the parent runs the units in worker
 * processes, --workers at a time (min(6, cores / 2)), the longest first by timings.json; each worker is one bun process
 * with its own browser, its own servers on ports the OS gives, and its own temporary folder, and it ends when the
 * parent does. The parent prints each worker's lines with the unit's name in front, then each unit's time, the
 * failures, and last the one line "X passed, Y failed".
 *
 *   --only     the units named (a unit's name, or a step file with or without .ts; a file means all of its units)
 *   --shard    the i-th of n parts of the units, balanced by timings.json (for splitting the suite across machines)
 *   --shots    keep the screenshots in this folder; without it no screenshot is taken
 *   --timings  write each unit's time as JSON to tests/browser/timings.json, or each unit's and step's to a file named
 *   --serial   the old way: one process, one browser, one server shared by every unit, in list order
 *   --profile  after each unit, the time its steps spent in fixed waits, network-idle waits, page loads and screenshots
 *
 * A new step file: add one line to UNITS. It runs in a worker of its own, so it must start from nothing on the server
 * it is given (or start its own).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, webkit } from "playwright";
import { type Outcome, Suite } from "./harness.ts";
import { type Args, byTime, parseArgs, selectUnits, shards, type Unit, type UnitContext } from "./shards.ts";
import { tempDir } from "./test-tmp.ts";
import { pajHandSteps, notebookCoreSteps } from "./core-steps.ts";
import { handPagesSteps } from "./hand-pages.ts";
import { handTrainSteps } from "./hand-train.ts";
import { handMoreSteps } from "./hand-more.ts";
import { canvasCardSteps } from "./canvas-cards.ts";
import { canvasLiveSteps } from "./canvas-live.ts";
import { notebookMenuSteps } from "./notebook-menu.ts";
import { bigCourseSteps } from "./big-course.ts";
import { courseSteps } from "./course.ts";
import { creditSteps } from "./credit.ts";
import { bookProblemSteps } from "./book-problems.ts";
import { bookFigureSteps } from "./book-figures.ts";
import { plainAndSearchSteps } from "./plain-and-search.ts";
import { meaningSteps } from "./meaning.ts";
import { startServer, type TestServer } from "./server.ts";
import { shellSteps } from "./shell.ts";
import { voicesSteps } from "./voices.ts";
import { explainerVoiceSteps } from "./explainer-voice.ts";
import { explainerVoiceMakeSteps } from "./explainer-voice-make.ts";
import { appletSeamSteps } from "./applet-seam.ts";
import { explainerSteps } from "./explainers.ts";
import { appletLogSteps } from "./applet-log.ts";
import { fixesSteps } from "./fixes.ts";
import { liveCheckSteps } from "./livecheck.ts";
import { explainSceneSteps } from "./explain-scenes.ts";
import { deviceModelSteps } from "./device-models.ts";
import { problemSetSteps } from "./problem-sets.ts";
import { funTopicSteps } from "./fun-topics.ts";
import { noteAgentSteps } from "./note-agent.ts";
import { pageAgentSteps } from "./page-agent.ts";
import { firstUseSteps } from "./first-use.ts";
import { touchTapSteps } from "./touch-taps.ts";
import { zephiumPairSteps } from "./zephium-pair.ts";
import { modelsSteps } from "./models.ts";
import { modelRaceSteps } from "./models-races.ts";
import { staleReadSteps } from "./stale-reads.ts";
import { a11yLog, a11ySteps, proofLeanSteps, syncConflictSteps } from "./sync-and-a11y.ts";
import { brandSteps } from "./brand.ts";
import { speechSteps } from "./speech.ts";
import { projectSteps } from "./projects.ts";
import { librarySteps } from "./library.ts";
import { feelSteps } from "./notebook-feel.ts";
import { toolSteps } from "./notebook-tools.ts";
import { roFixesSteps } from "./ro-fixes.ts";
import { readerRoomSteps } from "./reader-room.ts";
import { pagesSafetySteps } from "./pages-safety.ts";
import { purgeSteps } from "./purge.ts";
import { sectionObjectSteps } from "./section-objects.ts";
import { textSizeSteps } from "./text-size.ts";
import { notebookCriticSteps } from "./notebook-critic.ts";
import { tapSteps } from "./taps.ts";
import { everyControlSteps, HAND, LIBRARY, NOTEBOOK, SETTINGS } from "./every-control.ts";
import { settingsLookSteps } from "./settings-look.ts";
import { courseDesignSteps } from "./course-design.ts";

const unit = (name: string, run: (c: UnitContext) => Promise<void>): Unit => ({ name, file: name.split(":")[0]!, run });

/** Every unit, in the order --serial runs them. */
export const UNITS: readonly Unit[] = [
  // The notebook, ink, more of the canvas, the keyboard, the looks in dark and on the phone, reduced motion: one chain on p1.
  unit("core-steps:notebook", async (c) => notebookCoreSteps(c.suite, c.browser, await c.base(), c.shots)),
  // The demo with and without motion, and "My hand".
  unit("core-steps:paj-hand", async (c) => pajHandSteps(c.suite, c.browser, await c.base(), c.shots)),
  // The voice pages (lara-rost, its own server with fake speakers), phone and iPad.
  unit("voices", (c) => voicesSteps(c.suite, c.browser, c.shots)),
  // The app shell and the Settings page, iPad and phone.
  unit("shell", async (c) => shellSteps(c.suite, c.browser, await c.base(), c.shots)),
  // The notebook's menu, sheet and card on the shell, every control pressed, iPad and phone.
  unit("notebook-menu", async (c) => notebookMenuSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Converted sections' cards and the ink under them: no overlap, a result fitted in place, the same ink after a reload.
  unit("canvas-cards", async (c) => canvasCardSteps(c.suite, c.browser, await c.base(), c.shots)),
  // What the live check found: stacked lines and their check, marks beside lines, cards by their sections, arrows, Lean's words, portals.
  unit("canvas-live", async (c) => canvasLiveSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Plain words on Settings and the convert sheet, and the panel's search with Back and Meaning, light and dark.
  unit("plain-and-search", async (c) => plainAndSearchSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Search by meaning on its own lara-server with a fake embedder.
  unit("meaning", (c) => meaningSteps(c.suite, c.browser, c.shots)),
  // The course and the tutor, on their own server with a course folder the steps fill.
  unit("course", (c) => courseSteps(c.suite, c.browser, c.shots)),
  // The credit of a book's text on every page that shows it, on its own server: iPad and phone, light and dark.
  unit("credit", (c) => creditSteps(c.suite, c.browser, c.shots)),
  // The books' problems posed from their items: listed, checked, hinted and flagged as a learner meets them; iPad and phone, light and dark.
  unit("book-problems", (c) => bookProblemSteps(c.suite, c.browser, c.shots)),
  // The books' figures on a problem: inline, enlarged in a dialog, a light plate in dark mode, the note when not here; iPad and phone, light and dark.
  unit("book-figures", (c) => bookFigureSteps(c.suite, c.browser, c.shots)),
  // A big course on its own server: a small home, a long track as closed units, a map that fits.
  unit("big-course", (c) => bigCourseSteps(c.suite, c.browser, c.shots)),
  // My hand and Explainers on the shell, iPad and phone: every control pressed.
  unit("hand-pages", async (c) => handPagesSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Training behaves like the notebook's page: pan, zoom, undo, the eraser, wrapped lines, the tips.
  unit("hand-train", async (c) => handTrainSteps(c.suite, c.browser, await c.base(), c.shots)),
  // My hand past the walk: keep writing, your own text, Write them, the photo, the pen's sliders, and pads that turn.
  unit("hand-more", async (c) => handMoreSteps(c.suite, c.browser, await c.base(), c.shots)),
  // The voice of Explainers on its own lara-server with fake speakers, iPad and phone.
  unit("explainer-voice", (c) => explainerVoiceSteps(c.suite, c.browser, c.shots)),
  // The voice of the explainers the tutor makes.
  unit("explainer-voice-make", (c) => explainerVoiceMakeSteps(c.suite, c.browser, c.shots)),
  // Explainers the tutor makes and the tutor at a place, on their own lara-server with a fake tutor model.
  unit("explainers", (c) => explainerSteps(c.suite, c.browser, c.shots)),
  // The page inside Zephium, with a fake appletHost: calls through request, and the needs-the-Mac line.
  unit("applet-seam", async (c) => appletSeamSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Inside Zephium the host's log is the source of truth.
  unit("applet-log", async (c) => appletLogSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Device models: inside Zephium with the Mac off, reading, the tutor and Settings through a connection.
  unit("device-models", async (c) => deviceModelSteps(c.suite, c.browser, await c.base(), c.shots)),
  // What the owner saw live, on its own server.
  unit("fixes", (c) => fixesSteps(c.suite, c.browser, c.shots)),
  // What a real-model check found, on its own server (needs the repository's data/explainers).
  unit("livecheck", (c) => liveCheckSteps(c.suite, c.browser, c.shots)),
  // Weak points found in pictures (needs the repository's data/explainers).
  unit("explain-scenes", (c) => explainSceneSteps(c.suite, c.browser, c.shots)),
  // Problem sets on their own server.
  unit("problem-sets", (c) => problemSetSteps(c.suite, c.browser, c.shots)),
  // The fun tracks by topic.
  unit("fun-topics", (c) => funTopicSteps(c.suite, c.browser, c.shots)),
  // The notebook's agent on its own server with a fake tutor and embedder.
  unit("note-agent", (c) => noteAgentSteps(c.suite, c.browser, c.shots)),
  // The agent on the page, on its own server with a fake agent model, and with none.
  unit("page-agent", (c) => pageAgentSteps(c.suite, c.browser, c.shots)),
  unit("first-use", (c) => firstUseSteps(c.suite, c.browser, c.shots)),
  // Touch as met on a real iPad, fresh storage.
  unit("touch-taps", (c) => touchTapSteps(c.suite, c.browser, c.shots)),
  // Settings › Zephium on its own server with an https name.
  unit("zephium-pair", (c) => zephiumPairSteps(c.suite, c.browser, c.shots)),
  unit("models", (c) => modelsSteps(c.suite, c.browser, c.shots)),
  // Settings › Models pressed again before the Mac has answered, on its own server.
  unit("models-races", (c) => modelRaceSteps(c.suite, c.browser)),
  // An answer asked for before a change and arriving after it takes nothing away: the notebook, the Library, Settings, the agent and the tutor.
  unit("stale-reads", (c) => staleReadSteps(c.suite, c.browser)),
  // Two devices: a conflict kept and chosen; why a section looks as it does; a device's explainers sent once the Mac is back.
  unit("sync-and-a11y:sync", async (c) => syncConflictSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Proof practice: Check with Lean beside the claim, on its own server.
  unit("sync-and-a11y:proof", (c) => proofLeanSteps(c.suite, c.browser, c.shots)),
  // The accessibility pass on the last two days' screens, light and dark, measured.
  unit("sync-and-a11y:a11y", async (c) => {
    await a11ySteps(c.suite, c.browser, await c.base(), c.shots);
    for (const line of a11yLog) console.log("measured " + line);
  }),
  // Lära's icon: favicon, touch icon and web app manifest on every page, and the voice pages' mark.
  unit("brand", async (c) => brandSteps(c.suite, c.browser, await c.base())),
  // Speech to text on its own server with a fake microphone and a fake OpenRouter.
  unit("speech", (c) => speechSteps(c.suite, c.browser, c.shots)),
  // Projects in the notebook's menu, and the Explainers list by project.
  unit("projects", async (c) => projectSteps(c.suite, c.browser, await c.base(), c.shots)),
  // The Library, the home Lära opens on.
  unit("library", async (c) => librarySteps(c.suite, c.browser, await c.base(), c.shots)),
  // The notebook writes like training, turns, and takes temporary guides, each part on its own server.
  ...["perf", "lift", "pen", "turn", "guides", "caps"].map((part) => unit("notebook-feel:" + part, (c) => feelSteps(c.suite, c.browser, c.shots, part))),
  // The notebook's tools as met on the iPad, each part on its own server.
  ...["paper", "rhythm", "delete", "pill"].map((part) => unit("notebook-tools:" + part, (c) => toolSteps(c.suite, c.browser, c.shots, part))),
  // The host renamed to ro, and the iPad's rough spots.
  unit("ro-fixes", async (c) => roFixesSteps(c.suite, c.browser, await c.base(), c.shots)),
  // Every tutorial played on the real pages, and the Help page that lists them.
  unit("tutorials:play-a", async (c) => (await import("./tutorials.ts")).tutorialSteps(c.suite, c.browser, c.shots, null, "play-a")),
  unit("tutorials:play-b", async (c) => (await import("./tutorials.ts")).tutorialSteps(c.suite, c.browser, c.shots, null, "play-b")),
  unit("tutorials:help", async (c) => (await import("./tutorials.ts")).tutorialSteps(c.suite, c.browser, c.shots, null, "help")),
  // The reader out of room, on its own server with a fake OpenRouter.
  unit("reader-room", (c) => readerRoomSteps(c.suite, c.browser, c.shots)),
  // Deleting pages safely, on its own server.
  unit("pages-safety", (c) => pagesSafetySteps(c.suite, c.browser, c.shots)),
  // Delete for good from Recently deleted (a note and a project), by pointer and by keyboard, and inside ro; on its own server.
  unit("purge", (c) => purgeSteps(c.suite, c.browser, c.shots)),
  // A converted section is one object, and only what is meant to show is drawn.
  unit("section-objects", (c) => sectionObjectSteps(c.suite, c.browser, c.shots)),
  // Text big enough to read on the iPad: the notebook, the Library, Settings and My hand.
  unit("text-size", (c) => textSizeSteps(c.suite, c.browser, c.shots)),
  // The notebook as a demanding designer saw it: one switch and one primary on a card, solid sheets, no repeats, on its own server.
  unit("notebook-critic", (c) => notebookCriticSteps(c.suite, c.browser, c.shots)),
  // Taps counted for converting, My ink, dictating and Pen and fingers; the old pen width folded once.
  unit("taps", (c) => tapSteps(c.suite, c.browser, c.shots)),
  // Every control pressed from a fresh state, on each surface: a control that changes nothing fails.
  unit("every-control:notebook", (c) => everyControlSteps(c.suite, c.browser, NOTEBOOK, "notebook")),
  unit("every-control:library", (c) => everyControlSteps(c.suite, c.browser, LIBRARY, "library")),
  unit("every-control:settings", (c) => everyControlSteps(c.suite, c.browser, SETTINGS, "settings")),
  unit("every-control:hand", (c) => everyControlSteps(c.suite, c.browser, HAND, "hand")),
  // Settings as a person meets it: start high, one label style, no raw ids, one primary, 44 px, contrast; Test's one line.
  unit("settings-look", (c) => settingsLookSteps(c.suite, c.browser, c.shots)),
  // The design rules measured on the course, the tutor, Explainers and Help, light and dark.
  unit("course-design", (c) => courseDesignSteps(c.suite, c.browser, c.shots)),
];

const TIMINGS = join(import.meta.dir, "..", "timings.json");

/** What one unit reported. */
interface UnitResult {
  readonly unit: string;
  readonly ms: number;
  readonly outcomes: readonly Outcome[];
}

async function knownTimes(): Promise<Record<string, number>> {
  try {
    return (JSON.parse(await readFile(TIMINGS, "utf8")) as { units: Record<string, number> }).units;
  } catch {
    return {};
  }
}

/**
 * Without --shots no screenshot is wanted: a screenshot saved into the throwaway folder is skipped. A screenshot taken
 * for its pixels (no path, or a path elsewhere) still runs.
 */
async function skipShotsInto(browser: Browser, dir: string): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const protos = [Object.getPrototypeOf(page), Object.getPrototypeOf(page.locator("body"))] as { screenshot: (o?: { path?: string }) => Promise<Buffer> }[];
  await ctx.close();
  for (const proto of protos) {
    const real = proto.screenshot;
    proto.screenshot = function (this: unknown, options?: { path?: string }) {
      if (options?.path !== undefined && resolve(options.path).startsWith(dir + "/")) return Promise.resolve(Buffer.alloc(0));
      return real.call(this, options);
    };
  }
}

/** Time spent in the page's waits, by kind: what --profile prints. */
const spent = new Map<string, { n: number; ms: number }>();

/** Counts the time each page spends in fixed waits, network-idle waits, loads and screenshots. */
async function profileInto(browser: Browser): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const proto = Object.getPrototypeOf(page) as Record<string, (...a: unknown[]) => Promise<unknown>>;
  await ctx.close();
  const timed = (name: string, kind: (args: unknown[]) => string | null): void => {
    const real = proto[name]!;
    proto[name] = async function (this: unknown, ...args: unknown[]) {
      const k = kind(args);
      if (k === null) return real.apply(this, args);
      const t0 = performance.now();
      try {
        return await real.apply(this, args);
      } finally {
        const s = spent.get(k) ?? { n: 0, ms: 0 };
        s.n += 1;
        s.ms += performance.now() - t0;
        spent.set(k, s);
      }
    };
  };
  const idle = (o: unknown): boolean => (o as { waitUntil?: string } | undefined)?.waitUntil === "networkidle";
  timed("waitForTimeout", () => "waitForTimeout");
  timed("waitForLoadState", (a) => (a[0] === "networkidle" ? "networkidle" : "waitForLoadState"));
  timed("goto", (a) => (idle(a[1]) ? "goto networkidle" : "goto"));
  timed("reload", (a) => (idle(a[0]) ? "reload networkidle" : "reload"));
  timed("screenshot", () => "screenshot");
}

/** Runs units in this process on one browser; each unit gets a fresh server unless one is shared. */
async function runHere(units: readonly Unit[], shots: string, wantShots: boolean, shared: boolean, profile = false): Promise<UnitResult[]> {
  const browser = await webkit.launch({ headless: true });
  if (!wantShots) await skipShotsInto(browser, shots);
  if (profile) await profileInto(browser);
  let sharedServer: TestServer | null = null;
  const results: UnitResult[] = [];
  try {
    for (const u of units) {
      const suite = new Suite();
      let own: TestServer | null = null;
      const t0 = performance.now();
      const base = async (): Promise<string> => {
        if (shared) {
          sharedServer ??= await startServer();
          return sharedServer.base;
        }
        own ??= await startServer();
        return own.base;
      };
      try {
        await u.run({ suite, browser, shots, base });
      } catch (e) {
        await suite.step(u.name + ": the unit ran to its end", async () => {
          throw e;
        });
      } finally {
        if (own !== null) await (own as TestServer).stop();
      }
      results.push({ unit: u.name, ms: Math.round(performance.now() - t0), outcomes: suite.outcomes });
      if (profile) {
        console.log("profile " + u.name + ": " + [...spent].map(([k, s]) => k + " " + s.n + "x " + (s.ms / 1000).toFixed(1) + " s").join(", "));
        spent.clear();
      }
    }
  } finally {
    await browser.close();
    if (sharedServer !== null) await (sharedServer as TestServer).stop();
  }
  return results;
}

/** A worker: one unit, its result written as JSON. It ends when its parent closes its stdin. */
async function worker(args: Args): Promise<number> {
  const u = UNITS.find((x) => x.name === args.unit);
  if (u === undefined) throw new Error("--unit: no unit is called " + args.unit);
  void (async () => {
    for await (const _ of Bun.stdin.stream()) {
      // Nothing is sent; the loop ends when the parent goes.
    }
    process.exit(130);
  })();
  const shots = args.shots ?? (await tempDir("lara-browser-shots-"));
  const [result] = await runHere([u], shots, args.shots !== null, false, args.profile);
  await writeFile(args.result!, JSON.stringify(result));
  return 0;
}

interface Running {
  readonly unit: Unit;
  readonly child: ReturnType<typeof Bun.spawn>;
}

/** Runs the units in up to n workers, longest first, and gathers their results. */
async function pool(units: readonly Unit[], n: number, args: Args, shots: string, known: Record<string, number>): Promise<UnitResult[]> {
  const queue = byTime(units, known);
  const tmp = await tempDir("lara-browser-run-");
  const width = Math.max(...units.map((u) => u.name.length));
  const live = new Set<Running>();
  const stopAll = (): void => {
    for (const r of live) r.child.kill("SIGTERM");
  };
  process.on("SIGINT", () => {
    stopAll();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    stopAll();
    process.exit(143);
  });
  const results: UnitResult[] = [];
  const one = async (u: Unit): Promise<void> => {
    const resultFile = join(tmp, u.name.replace(/[^a-z0-9-]/g, "_") + ".json");
    const own = join(tmp, u.name.replace(/[^a-z0-9-]/g, "_"));
    await mkdir(own, { recursive: true });
    const cmd = ["bun", join(import.meta.dir, "run.ts"), "--unit", u.name, "--result", resultFile];
    if (args.shots !== null) cmd.push("--shots", shots);
    if (args.profile) cmd.push("--profile");
    const t0 = performance.now();
    const child = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: own } });
    const me = { unit: u, child };
    live.add(me);
    const tag = "[" + u.name.padEnd(width) + "] ";
    const pump = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
      const decoder = new TextDecoder();
      let rest = "";
      for await (const chunk of stream) {
        rest += decoder.decode(chunk, { stream: true });
        const lines = rest.split("\n");
        rest = lines.pop()!;
        for (const l of lines) console.log(tag + l);
      }
      if (rest !== "") console.log(tag + rest);
    };
    await Promise.all([pump(child.stdout as ReadableStream<Uint8Array>), pump(child.stderr as ReadableStream<Uint8Array>), child.exited]);
    live.delete(me);
    const ms = Math.round(performance.now() - t0);
    try {
      results.push(JSON.parse(await readFile(resultFile, "utf8")) as UnitResult);
    } catch {
      results.push({ unit: u.name, ms, outcomes: [{ name: u.name + ": the worker reported its steps", error: "the worker ended (exit " + child.exitCode + ") without a result" }] });
    }
  };
  const next = async (): Promise<void> => {
    for (let u = queue.shift(); u !== undefined; u = queue.shift()) await one(u);
  };
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, next));
  return results;
}

function report(results: readonly UnitResult[], wallMs: number, workers: number): number {
  const order = new Map(UNITS.map((u, i) => [u.name, i]));
  const sorted = [...results].sort((p, q) => q.ms - p.ms);
  const width = Math.max(4, ...results.map((r) => r.unit.length));
  console.log("");
  console.log("units (" + workers + " worker" + (workers === 1 ? "" : "s") + ", " + (wallMs / 1000).toFixed(1) + " s wall):");
  console.log("  " + "unit".padEnd(width) + "    time  steps  failed");
  for (const r of sorted) {
    const failed = r.outcomes.filter((o) => o.error !== undefined).length;
    console.log("  " + r.unit.padEnd(width) + (r.ms / 1000).toFixed(1).padStart(7) + " s" + String(r.outcomes.length).padStart(6) + String(failed).padStart(8));
  }
  const failures = [...results]
    .sort((p, q) => (order.get(p.unit) ?? 0) - (order.get(q.unit) ?? 0))
    .flatMap((r) => r.outcomes.filter((o) => o.error !== undefined).map((o) => ({ unit: r.unit, o })));
  if (failures.length > 0) {
    console.log("failures:");
    for (const { unit: u, o } of failures) console.log("  [" + u + "] " + o.name + "\n     " + o.error!.split("\n").join("\n     "));
  }
  return failures.length;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2), availableParallelism(), TIMINGS);
  if (args.unit !== null) return worker(args);
  const known = await knownTimes();
  let units = selectUnits(UNITS, args.only);
  if (args.shard !== null) units = shards(units, args.shard.n, known)[args.shard.i - 1]!;
  // Without --shots no screenshot is saved, so the folder the steps are given is a throwaway one.
  const shots = args.shots ?? (await tempDir("lara-browser-shots-"));
  await mkdir(shots, { recursive: true });
  const t0 = performance.now();
  const results = args.serial ? await runHere(units, shots, args.shots !== null, true, args.profile) : await pool(units, args.workers, args, shots, known);
  const wall = Math.round(performance.now() - t0);
  const failed = report(results, wall, args.serial ? 1 : args.workers);
  if (args.timings !== null) {
    const json = {
      note: "Written by bun src/run.ts --timings" + (args.serial ? " --serial" : " --workers " + args.workers) + "; the parent orders and shards units by these times.",
      // Into timings.json a part of the suite (--only, --shard) only updates its own units' times.
      units: Object.fromEntries(Object.entries({ ...(args.timings === TIMINGS ? known : {}), ...Object.fromEntries(results.map((r) => [r.unit, r.ms])) }).sort(([p], [q]) => p.localeCompare(q))),
      // Each step's time too, for a file of one's own; the checked-in timings.json keeps the units only.
      ...(args.timings === TIMINGS ? {} : { steps: Object.fromEntries([...results].sort((p, q) => p.unit.localeCompare(q.unit)).map((r) => [r.unit, r.outcomes.map((o) => [o.name, o.ms ?? 0])])) }),
    };
    await writeFile(args.timings, JSON.stringify(json, null, 2) + "\n");
    console.log("timings: " + args.timings);
  }
  if (args.shots !== null) console.log("screenshots: " + shots);
  const total = results.reduce((s, r) => s + r.outcomes.length, 0);
  console.log(total - failed + " passed, " + failed + " failed");
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main());
