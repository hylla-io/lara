/**
 * The voice chooser: bun apps/lara-rost/src/serve.ts --port <n> [--host <address>] --data <folder> [--cap <usd>]
 *   [--allow-host <name>]... [--behind-https]
 * Listens on loopback unless told otherwise. Keeps clips, the ledger and the choice under <data>/rost, which may
 * not sit in a git work tree unless git ignores it. Behind "tailscale serve" (an HTTPS proxy in front of the
 * loopback listener), pass the proxy's name with --allow-host and --behind-https.
 */
import { join, resolve } from "node:path";
import { takeAccessFlags } from "./access.ts";
import { numberFlag, parseFlags, portFlag, requireFlag } from "./args.ts";
import { createChooser } from "./chooser.ts";
import { bunFetch, bunRunner, processEnv, systemClock } from "./edges.ts";
import { createVoiceEngine } from "./engine.ts";
import { refuseTrackedPath } from "./tracked.ts";

export function rostDir(dataDir: string): string {
  return join(resolve(dataDir), "rost");
}

async function main(argv: readonly string[]): Promise<void> {
  const access = takeAccessFlags(argv);
  const flags = parseFlags(access.rest, ["port", "host", "data", "cap"]);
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
    ...(capUsd === undefined ? {} : { capUsd }),
  });
  const handle = createChooser({
    engine,
    host,
    port,
    allowHosts: access.allowHosts,
    behindHttps: access.behindHttps,
    settingsPath: join(dir, "voice.json"),
    clock: systemClock,
  });
  const server = Bun.serve({ hostname: host, port, fetch: handle });
  const cap = `cap $${engine.cap.capUsd.toFixed(2)} a day, $${engine.cap.spentUsd().toFixed(4)} spent today`;
  console.log(`lara-rost chooser on http://${host.includes(":") ? `[${host}]` : host}:${server.port}/ (${cap})`);
  for (const name of access.allowHosts) console.log(`also answering as ${access.behindHttps ? "https" : "http"}://${name}:${server.port}/`);
}

if (import.meta.main) {
  main(Bun.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
