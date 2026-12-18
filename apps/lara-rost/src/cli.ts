/**
 * For agents:
 *   bun apps/lara-rost/src/cli.ts narrate --scene <json file> --voice <id> --out <folder> [--data <folder>] [--speed <n>] [--cap <usd>]
 *   bun apps/lara-rost/src/cli.ts narrate-demo --voice <id> --out <folder> --data <folder> [--speed <n>] [--cap <usd>]
 *   bun apps/lara-rost/src/cli.ts voices [--data <folder>]
 * narrate prints the narration (clips and marks) as JSON and writes it to <out>/narration.json.
 * narrate-demo writes paj's two demo scenes, one folder each, and <out>/demo.json, for a page server to serve.
 * The cache and ledger live under <data>/rost; for narrate without --data, under <out>/.rost.
 * Every folder written is refused when it sits inside a git work tree that does not ignore it.
 * The spending cap is per day (default $1), counted from the ledger, so it holds across runs.
 */
import { sentencesOf } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { join } from "node:path";
import { numberFlag, parseFlags, requireFlag } from "./args.ts";
import { narrateScenes } from "./demo.ts";
import { bunFetch, bunRunner, processEnv, systemClock } from "./edges.ts";
import { createVoiceEngine } from "./engine.ts";
import { narrate, sentencesFromScene } from "./narrate.ts";
import { rostDir } from "./serve.ts";
import { refuseTrackedPath } from "./tracked.ts";

const USAGE =
  "usage: cli.ts narrate --scene <json> --voice <id> --out <folder> [--data <folder>] [--speed <n>] [--cap <usd>]" +
  " | cli.ts narrate-demo --voice <id> --out <folder> --data <folder> [--speed <n>] [--cap <usd>]" +
  " | cli.ts voices [--data <folder>]";

async function engineFor(dir: string, capUsd: number | undefined) {
  return createVoiceEngine({
    run: bunRunner,
    fetch: bunFetch,
    env: processEnv,
    clock: systemClock,
    dir,
    runId: `cli-${systemClock().toISOString()}-${crypto.randomUUID().slice(0, 8)}`,
    onLedgerFault: (error) => console.error(error.message),
    ...(capUsd === undefined ? {} : { capUsd }),
  });
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "narrate") {
    const flags = parseFlags(rest, ["scene", "voice", "out", "data", "speed", "cap"]);
    const out = requireFlag(flags, "out");
    const data = flags.get("data");
    const dir = data === undefined ? join(out, ".rost") : rostDir(data);
    await refuseTrackedPath(out, "out", bunRunner);
    await refuseTrackedPath(dir, "data", bunRunner);
    const engine = await engineFor(dir, numberFlag(flags, "cap", 0, 100));
    const sentences = sentencesFromScene(await Bun.file(requireFlag(flags, "scene")).json());
    const speed = numberFlag(flags, "speed", 0.5, 2);
    const narration = await narrate({
      sentences,
      voice: requireFlag(flags, "voice"),
      speak: (id, text, options) => engine.speak(id, text, options),
      outDir: out,
      join: engine.join,
      ...(speed === undefined ? {} : { speed }),
    });
    console.log(JSON.stringify(narration, null, 2));
    return;
  }
  if (command === "narrate-demo") {
    const flags = parseFlags(rest, ["voice", "out", "data", "speed", "cap"]);
    const out = requireFlag(flags, "out");
    const dir = rostDir(requireFlag(flags, "data"));
    await refuseTrackedPath(out, "out", bunRunner);
    await refuseTrackedPath(dir, "data", bunRunner);
    const engine = await engineFor(dir, numberFlag(flags, "cap", 0, 100));
    const speed = numberFlag(flags, "speed", 0.5, 2);
    const index = await narrateScenes({
      scenes: demoScenes.map((s) => ({ title: s.title, sentences: sentencesOf(s.narration) })),
      voice: requireFlag(flags, "voice"),
      speak: (id, text, options) => engine.speak(id, text, options),
      join: engine.join,
      outDir: out,
      ...(speed === undefined ? {} : { speed }),
    });
    console.log(JSON.stringify(index.scenes.map((s) => ({ title: s.title, dir: s.dir, seconds: s.narration.seconds })), null, 2));
    console.log(`spent today: $${engine.cap.spentUsd().toFixed(4)} of $${engine.cap.capUsd.toFixed(2)}`);
    return;
  }
  if (command === "voices") {
    const flags = parseFlags(rest, ["data"]);
    const data = flags.get("data");
    const engine = await engineFor(data === undefined ? join(Bun.env.TMPDIR ?? "/tmp", "lara-rost") : rostDir(data), undefined);
    const groups = await engine.catalog();
    console.log(JSON.stringify(groups.map((g) => ({ ...g, voices: g.voices.map((v) => v.id) })), null, 2));
    return;
  }
  throw new Error(USAGE);
}

if (import.meta.main) {
  main(Bun.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
