/**
 * The tutorial format. One file a tutorial: tutorials/<id>.ts exports a Tutorial made with tutorial(). Each step
 * carries its narration as data (say) and its actions (do) on the real page, through a Kit that makes them visible in
 * a recording. The same steps run in the browser suite with no recording and no pacing, so a change to a screen that
 * breaks a tutorial fails the suite.
 */
import type { Page } from "./pw.ts";
import type { Kit } from "./kit.ts";
import type { WorldNeeds } from "./world.ts";
import { sentencesOf } from "./timing.ts";

export type Device = "ipad" | "phone";

export const VIEWPORTS: Readonly<Record<Device, { readonly width: number; readonly height: number }>> = {
  ipad: { width: 1180, height: 820 },
  phone: { width: 390, height: 844 },
};

export interface Step {
  /** The narration: short sentences, one idea each, common words. Spoken and shown as captions. */
  readonly say: string;
  /** What happens on screen while it is said. Must end with the screen in the state the narration describes. */
  readonly do: (page: Page, kit: Kit) => Promise<void>;
  /** Milliseconds to hold after the narration ends, to let a result be seen. */
  readonly hold?: number;
}

export interface Tutorial {
  readonly id: string;
  readonly title: string;
  /** One line for the list. */
  readonly summary: string;
  readonly device: Device;
  /** A tutorial whose screen is being rebuilt has no steps yet; the list says so. */
  readonly rebuilding?: boolean;
  /** What the fixture server must hold. */
  readonly world?: WorldNeeds;
  /** Run before the recording's first chapter: seed data, open the first page. Not narrated. */
  readonly setup?: (page: Page, kit: Kit) => Promise<void>;
  /** Where the Help page's "Try it" leads: the real place the tutorial shows, a path in Lära, and what it opens, in a few words. */
  readonly tryIt?: { readonly href: string; readonly label: string };
  /** Which step's last screen is the poster, from 1; the middle step by default. */
  readonly poster?: number;
  readonly steps: readonly Step[];
}

const ID = /^[a-z0-9][a-z0-9-]{1,40}$/;

/** Checks a tutorial as it is defined, so a bad one fails at load, in the tests, before any browser runs. */
export function tutorial(t: Tutorial): Tutorial {
  if (!ID.test(t.id)) throw new Error("tutorials: the id " + JSON.stringify(t.id) + " is not plain lower-case words with hyphens");
  if (t.title.trim() === "" || t.summary.trim() === "") throw new Error("tutorials: " + t.id + " needs a title and a summary");
  if (t.rebuilding !== true && t.steps.length === 0) throw new Error("tutorials: " + t.id + " has no steps");
  t.steps.forEach((s, i) => {
    if (sentencesOf(s.say).length === 0) throw new Error("tutorials: " + t.id + " step " + (i + 1) + " says nothing");
    if (s.say.includes("$")) throw new Error("tutorials: " + t.id + " step " + (i + 1) + " has a dollar sign; say the words a voice says");
  });
  if (t.tryIt !== undefined && (!/^\/[a-z0-9./?=#&-]*$/.test(t.tryIt.href) || t.tryIt.label.trim() === "")) throw new Error("tutorials: " + t.id + " Try it needs a path in Lära and words");
  if (t.poster !== undefined && (t.poster < 1 || t.poster > t.steps.length)) throw new Error("tutorials: " + t.id + " poster is not one of its steps");
  return t;
}

/** The step whose last screen is the poster, from 0. */
export function posterIndex(t: Tutorial): number {
  return t.poster !== undefined ? t.poster - 1 : Math.floor((t.steps.length - 1) / 2);
}
