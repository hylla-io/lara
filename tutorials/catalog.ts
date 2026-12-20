/**
 * The Help page's catalog, written as a TypeScript module into lara-sida (src/help-catalog.ts) so the page has every
 * tutorial's title, line and steps as text with no fetch, even before any video is made. Made from the scripts by
 * bun run tutorials (and bun run tutorials --text); a test fails when it differs from what the scripts make.
 */
import { join } from "node:path";
import { hashOf, type Listed } from "./all.ts";
import { chapterTitle } from "./timing.ts";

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
      steps: l.tutorial.steps.map((s) => ({ title: chapterTitle(s.say), say: s.say })),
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
    "  readonly steps: readonly HelpStep[];",
    "}",
    "",
    "export const HELP_TUTORIALS: readonly HelpTutorial[] = " + JSON.stringify(rows, null, 2) + ";",
    "",
  ].join("\n");
}
