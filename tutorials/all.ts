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
import { sayOf, type Tutorial } from "./format.ts";
import insideRo from "./inside-ro.ts";
import library from "./library.ts";
import paperAndPages from "./paper-and-pages.ts";
import sections from "./sections.ts";
import settings from "./settings.ts";
import speech from "./speech.ts";
import storage from "./storage.ts";
import { contentHash } from "./timing.ts";
import toolPanel from "./tool-panel.ts";
import trainYourHand from "./train-your-hand.ts";
import undoAndFingers from "./undo-and-fingers.ts";
import yourHand from "./your-hand.ts";

export interface Listed {
  readonly number: number;
  readonly file: string;
  readonly tutorial: Tutorial;
}

/** A path from the first minute to depth: the page, then its tools, then organising, then help from models, then the rest. */
const FILES: readonly (readonly [string, Tutorial])[] = [
  ["first-page.ts", firstPage],
  ["tool-panel.ts", toolPanel],
  ["undo-and-fingers.ts", undoAndFingers],
  ["library.ts", library],
  ["paper-and-pages.ts", paperAndPages],
  ["sections.ts", sections],
  ["agent-on-page.ts", agentOnPage],
  ["ask-and-explain.ts", askAndExplain],
  ["speech.ts", speech],
  ["explainers.ts", explainers],
  ["course.ts", course],
  ["train-your-hand.ts", trainYourHand],
  ["your-hand.ts", yourHand],
  ["settings.ts", settings],
  ["storage.ts", storage],
  ["inside-ro.ts", insideRo],
];

export const TUTORIALS: readonly Listed[] = FILES.map(([file, tutorial], i) => ({ number: i + 1, file, tutorial }));

export const TUTORIALS_DIR = import.meta.dir;

/** The hash of a tutorial as its file stands now. */
export async function hashOf(l: Listed): Promise<string> {
  const text = await Bun.file(join(TUTORIALS_DIR, l.file)).text();
  return contentHash(text, l.tutorial.steps.map(sayOf));
}
