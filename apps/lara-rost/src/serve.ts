/**
 * The voice chooser (/) and the "Make narration" page (/make) with its API (/api/...):
 *   bun apps/lara-rost/src/serve.ts --port <n> [--host <address>] --data <folder> [--cap <usd>]
 *   [--allow-host <name>]... [--behind-https]
 * Listens on loopback unless told otherwise. Keeps clips, the ledger and the choice under <data>/rost, which may
 * not sit in a git work tree unless git ignores it. Behind "tailscale serve" (an HTTPS proxy in front of the
 * loopback listener), pass the proxy's name with --allow-host and --behind-https.
 */
import { sentencesOf } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { join, resolve } from "node:path";
import { takeAccessFlags } from "./access.ts";
import { buildMakeScript, createMakePage } from "./make-page.ts";
import { accessCheck, createNarrationApi } from "./narration-api.ts";
import { numberFlag, parseFlags, portFlag, requireFlag } from "./args.ts";
import { createChooser } from "./chooser.ts";
import { bunFetch, bunRunner, processEnv, systemClock, type Clock } from "./edges.ts";
import { createVoiceEngine, type VoiceEngine } from "./engine.ts";
import type { GetFn } from "./prices.ts";
import { readChoice } from "./settings.ts";
import { refuseTrackedPath } from "./tracked.ts";

export function rostDir(dataDir: string): string {
  return join(resolve(dataDir), "rost");
}

export interface RostHandlerOptions {
  readonly engine: VoiceEngine;
  readonly host: string;
  readonly port: number;
  readonly allowHosts?: readonly string[];
  readonly behindHttps?: boolean;
  /** Holds voice.json and the narrations. */
  readonly dir: string;
  readonly clock: Clock;
  /** The plain GET behind "Refresh prices"; a test gives a fake. */
  readonly get: GetFn;
}

/** The two pages and their API as one request handler: the server below, and the browser tests with fake speakers. */
export async function createRostHandler(options: RostHandlerOptions): Promise<(request: Request) => Promise<Response>> {
  const allowHosts = options.allowHosts ?? [];
  const behindHttps = options.behindHttps ?? false;
  const { engine, host, port, clock } = options;
  const settingsPath = join(options.dir, "voice.json");
  const handle = createChooser({ engine, host, port, allowHosts, behindHttps, settingsPath, clock });
  const check = accessCheck({ host, port, allowHosts, behindHttps });
  const api = createNarrationApi({
    engine,
    dataDir: options.dir,
    check,
    clock,
    scenes: demoScenes.map((s) => ({ title: s.title, sentences: sentencesOf(s.narration) })),
    // The voice chosen on the chooser page, shown first with a "Your voice" mark.
    chosenVoice: async () => (await readChoice(settingsPath))?.voice ?? null,
    get: options.get,
  });
  const page = createMakePage({ check, script: await buildMakeScript() });
  return async (request) => (await api(request)) ?? page(request) ?? handle(request);
}

async function main(argv: readonly string[]): Promise<void> {
  const access = takeAccessFlags(argv);
  // Off unless asked for: voices come through a provider's API, and the Mac's own "say" voices are not offered.
  const macVoices = access.rest.includes("--mac-voices");
  const flags = parseFlags(access.rest.filter((a) => a !== "--mac-voices"), ["port", "host", "data", "cap"]);
  const port = portFlag(flags);
  const host = flags.get("host") ?? "127.0.0.1";
  const dir = rostDir(requireFlag(flags, "data"));
  await refuseTrackedPath(dir, "data", bunRunner);
  const capUsd = numberFlag(flags, "cap", 0, 100);
  const runId = `serve-${systemClock().toISOString()}-${crypto.randomUUID().slice(0, 8)}`;
  const engine = await createVoiceEngine({
    run: bunRunner,
    fetch: bunFetch,
    env: processEnv,
    clock: systemClock,
    dir,
    runId,
    onLedgerFault: (error) => console.error(error.message),
    macVoices,
    ...(capUsd === undefined ? {} : { capUsd }),
  });
  const fetchHandler = await createRostHandler({
    engine,
    host,
    port,
    allowHosts: access.allowHosts,
    behindHttps: access.behindHttps,
    dir,
    clock: systemClock,
    // Used only when a person presses the page's "Refresh prices"; it sends no key.
    get: (url) => fetch(url, { method: "GET" }),
  });
  const server = Bun.serve({ hostname: host, port, fetch: fetchHandler });
  const cap = `cap $${engine.cap.capUsd.toFixed(2)} a day, $${engine.cap.spentUsd().toFixed(4)} spent today`;
  const origin = `http://${host.includes(":") ? `[${host}]` : host}:${server.port}`;
  console.log(`lara-rost chooser on ${origin}/ and Make narration on ${origin}/make (${cap})`);
  for (const name of access.allowHosts) console.log(`also answering as ${access.behindHttps ? "https" : "http"}://${name}:${server.port}/`);
}

if (import.meta.main) {
  main(Bun.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
