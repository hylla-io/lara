/**
 * The Mac's own voices through the say program. Free, and nothing leaves the Mac.
 * The text goes in a private file (-f), never on the command line, where other users could read it.
 */
import { join } from "node:path";
import { mustSucceed, readBytes, withScratch, writePrivate, type Runner } from "./edges.ts";
import type { Probe } from "./probe.ts";
import { checkFormat, MEDIA_TYPES, type Speaker } from "./types.ts";

export interface MacVoice {
  readonly name: string;
  /** Such as "en_US". */
  readonly locale: string;
  readonly sample: string;
}

/** Parses the lines of "say -v ?": a name (which may hold spaces and brackets), a locale, "#", a sample. */
export function parseSayVoices(listing: string): MacVoice[] {
  const voices: MacVoice[] = [];
  const seen = new Set<string>();
  for (const line of listing.split("\n")) {
    const m = /^(.+?)\s+([a-z]{2,3}_[A-Za-z0-9]{2,4})\s+#\s?(.*)$/.exec(line.trimEnd());
    if (m === null || m[1] === undefined || m[2] === undefined) continue;
    // say can list one voice twice (two installed copies); a voice id must name one row.
    if (seen.has(m[1].trim())) continue;
    seen.add(m[1].trim());
    voices.push({ name: m[1].trim(), locale: m[2], sample: (m[3] ?? "").trim() });
  }
  return voices;
}

export async function listMacVoices(run: Runner): Promise<MacVoice[]> {
  const result = await run(["/usr/bin/say", "-v", "?"]);
  mustSucceed(result, "say -v ?");
  return parseSayVoices(result.stdout);
}

/** say's -r is words per minute; this is a typical voice's normal pace, scaled by speed. */
export const SAY_BASE_WPM = 180;

export interface SaySpeakerOptions {
  readonly run: Runner;
  readonly probe: Probe;
}

export function createSaySpeaker(options: SaySpeakerOptions): Speaker {
  const speaker: Speaker = {
    id: "mac",
    formats: ["m4a", "wav"],
    async speak(request) {
      checkFormat(speaker, request.format);
      if (request.text.trim() === "") throw new Error("lara-rost: nothing to say");
      return withScratch(async (dir) => {
        const textPath = join(dir, "text.txt");
        const rawPath = join(dir, "raw.aiff");
        const outPath = join(dir, `out.${request.format}`);
        await writePrivate(textPath, request.text);
        const argv = ["/usr/bin/say", "-v", request.voice];
        const speed = request.speed ?? 1;
        if (speed !== 1) argv.push("-r", String(Math.round(SAY_BASE_WPM * speed)));
        argv.push("-o", rawPath, "-f", textPath);
        mustSucceed(await options.run(argv), "say");
        // AAC in an m4a container plays in every current browser; wav is plain 16-bit PCM.
        const convert =
          request.format === "m4a"
            ? ["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", rawPath, outPath]
            : ["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", rawPath, outPath];
        mustSucceed(await options.run(convert), "afconvert");
        const seconds = await options.probe(outPath);
        return { audio: await readBytes(outPath), mediaType: MEDIA_TYPES[request.format], seconds };
      });
    },
  };
  return speaker;
}
