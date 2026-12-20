/**
 * The Help page's catalog, written as a TypeScript module into lara-sida (src/help-catalog.ts) so the page has every
 * tutorial's title, line and steps as text with no fetch, even before any video is made. Made from the scripts by
 * bun run tutorials (and bun run tutorials --text); a test fails when it differs from what the scripts make.
 */
import { join } from "node:path";
import { hashOf, type Listed } from "./all.ts";
import { sayOf, type Step } from "./format.ts";
import { BEAT_GAP_MS, chapterTitle, estimateMs, STEP_GAP_MS } from "./timing.ts";

/** About how long a tutorial plays, from its narration at the owner's pace: the list shows it before any video is made. */
export function estimatedMs(steps: readonly Step[]): number {
  return steps.reduce((ms, s) => ms + s.beats.reduce((n, b) => n + estimateMs(b.say) + BEAT_GAP_MS + (b.hold ?? 0), 0) - BEAT_GAP_MS + STEP_GAP_MS, 0);
}

export const CATALOG_PATH = join(import.meta.dir, "..", "apps", "lara-sida", "src", "help-catalog.ts");

export async function catalogText(list: readonly Listed[]): Promise<string> {
  const rows = await Promise.all(
    list.map(async (l) => ({
      id: l.tutorial.id,
      number: l.number,
      title: l.tutorial.title,
      summary: l.tutorial.summary,
      device: l.tutorial.device,
      rebuilding: l.tutorial.rebuilding === true,
      hash: await hashOf(l),
      estimateMs: estimatedMs(l.tutorial.steps),
      tryIt: l.tutorial.tryIt ?? null,
      steps: l.tutorial.steps.map((s) => ({ title: chapterTitle(sayOf(s)), say: sayOf(s) })),
    })),
  );
  return [
    "/**",
    " * The tutorials that ship with Lära, as text: made by bun run tutorials from tutorials/*.ts. Do not edit by hand;",
    " * change the script and run bun run tutorials --text (or bun run tutorials, which also makes the videos).",
    " */",
    "",
    "export interface HelpStep {",
    "  readonly title: string;",
    "  readonly say: string;",
    "}",
    "",
    "export interface HelpTutorial {",
    "  readonly id: string;",
    "  readonly number: number;",
    "  readonly title: string;",
    "  readonly summary: string;",
    '  readonly device: "ipad" | "phone";',
    "  readonly rebuilding: boolean;",
    "  /** The script's hash: media made from another hash are out of date. */",
    "  readonly hash: string;",
    "  /** About how long it plays, from its narration, before a video is made. */",
    "  readonly estimateMs: number;",
    "  /** Where its Try it leads: the real place it shows. */",
    "  readonly tryIt: { readonly href: string; readonly label: string } | null;",
    "  readonly steps: readonly HelpStep[];",
    "}",
    "",
    "export const HELP_TUTORIALS: readonly HelpTutorial[] = " + JSON.stringify(rows, null, 2) + ";",
    "",
  ].join("\n");
}
