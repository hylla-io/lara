/** Hand-written fakes for the slow edges. */
import { readFile, stat, writeFile } from "node:fs/promises";
import type { Clock, FetchLike, RunResult, Runner } from "../edges.ts";

export const SAY_LISTING = [
  "Albert              en_US    # Hello! My name is Albert.",
  "Alva                sv_SE    # Hej! Jag heter Alva.",
  "Allison (Enhanced)  en_US    # Hello! My name is Allison.",
  "Eddy (English (UK)) en_GB    # Hello! My name is Eddy.",
  "Samantha            en_US    # Hello! My name is Samantha.",
  "",
].join("\n");

export interface SeenCall {
  readonly argv: readonly string[];
  /** For say: the text file's content and mode as they were when say ran. */
  readonly text?: string;
  readonly mode?: number;
}

/** Acts like say, afconvert and afinfo on files, without running them. */
export function fakeMacRunner(options: { seconds?: number; fail?: string } = {}): Runner & { calls: SeenCall[] } {
  const calls: SeenCall[] = [];
  const ok = (stdout = ""): RunResult => ({ exitCode: 0, stdout, stderr: "" });
  const run = async (argv: readonly string[]): Promise<RunResult> => {
    const program = argv[0] ?? "";
    if (options.fail !== undefined && program.endsWith(options.fail)) {
      calls.push({ argv });
      return { exitCode: 1, stdout: "", stderr: "it broke" };
    }
    if (program.endsWith("say") && argv[1] === "-v" && argv[2] === "?") {
      calls.push({ argv });
      return ok(SAY_LISTING);
    }
    if (program.endsWith("say")) {
      const textPath = argv[argv.indexOf("-f") + 1] ?? "";
      const out = argv[argv.indexOf("-o") + 1] ?? "";
      const text = await readFile(textPath, "utf8");
      const mode = (await stat(textPath)).mode & 0o777;
      calls.push({ argv, text, mode });
      await writeFile(out, "AIFF:" + text);
      return ok();
    }
    calls.push({ argv });
    if (program.endsWith("afconvert")) {
      const from = argv.at(-2) ?? "";
      const to = argv.at(-1) ?? "";
      await writeFile(to, "CONVERTED:" + (await readFile(from, "utf8")));
      return ok();
    }
    if (program.endsWith("afinfo")) return ok(`File: x\nestimated duration: ${options.seconds ?? 1.5} sec\n`);
    return { exitCode: 127, stdout: "", stderr: "unknown program" };
  };
  return Object.assign(run, { calls });
}

export interface SeenRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

export function fakeFetch(respond: () => Response): FetchLike & { requests: SeenRequest[] } {
  const requests: SeenRequest[] = [];
  const f: FetchLike = async (url, init) => {
    requests.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    return respond();
  };
  return Object.assign(f, { requests });
}

export const audioResponse = (type = "audio/mpeg") => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": type } });

export const fixedClock: Clock = () => new Date("2026-12-18T12:00:00.000Z");

export const envWith =
  (values: Record<string, string>) =>
  (name: string): string | undefined =>
    values[name];
