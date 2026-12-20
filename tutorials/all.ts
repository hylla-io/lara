/**
 * Every tutorial, in the order the Help list shows them. Each entry names its file, so its hash (script and
 * narration) can be read from the file itself.
 */
import { join } from "node:path";
import agentOnPage from "./agent-on-page.ts";
import askAndExplain from "./ask-and-explain.ts";
import course from "./course.ts";
import explainers from "./explainers.ts";
import firstPage from "./first-page.ts";
import guidesAndPen from "./guides-and-pen.ts";
import type { Tutorial } from "./format.ts";
import insideRo from "./inside-ro.ts";
import paperAndPages from "./paper-and-pages.ts";
import projects from "./projects.ts";
import settings from "./settings.ts";
import speech from "./speech.ts";
import { contentHash } from "./timing.ts";
import trainYourHand from "./train-your-hand.ts";
import undoAndFingers from "./undo-and-fingers.ts";

export interface Listed {
  readonly number: number;
  readonly file: string;
  readonly tutorial: Tutorial;
}

const FILES: readonly (readonly [string, Tutorial])[] = [
  ["first-page.ts", firstPage],
  ["undo-and-fingers.ts", undoAndFingers],
  ["paper-and-pages.ts", paperAndPages],
  ["guides-and-pen.ts", guidesAndPen],
  ["projects.ts", projects],
  ["agent-on-page.ts", agentOnPage],
  ["ask-and-explain.ts", askAndExplain],
  ["speech.ts", speech],
  ["explainers.ts", explainers],
  ["course.ts", course],
  ["settings.ts", settings],
  ["inside-ro.ts", insideRo],
  ["train-your-hand.ts", trainYourHand],
];

export const TUTORIALS: readonly Listed[] = FILES.map(([file, tutorial], i) => ({ number: i + 1, file, tutorial }));

export const TUTORIALS_DIR = import.meta.dir;

/** The hash of a tutorial as its file stands now. */
export async function hashOf(l: Listed): Promise<string> {
  const text = await Bun.file(join(TUTORIALS_DIR, l.file)).text();
  return contentHash(text, l.tutorial.steps.map((s) => s.say));
}
