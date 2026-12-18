/** The readers under test, as data. Keys and providers live in what the caller passes in. */
import type { Block, Usage } from "blicka";
import type { Model } from "uttag";
import type { PageImage } from "./testset.ts";

/** What a direct reader returns: blicka's block form, so one scorer serves all. */
export interface DirectReading {
  readonly blocks: readonly Block[];
  readonly usage: Usage;
  readonly model: string;
}

/** A reader that is not a language model, such as Mathpix. It gets the image and nothing else. */
export type DirectRead = (input: { readonly image: PageImage; readonly signal?: AbortSignal }) => Promise<DirectReading>;

interface ContestantBase {
  /** Lower-case letters, digits and hyphens; it names the contestant in results and the report. */
  readonly name: string;
  /** A cost guess for one page, checked against the cap before each call. */
  readonly estimateUsdPerPage: number;
}

/** A language model read through blicka. The factory builds the model, so keys stay with the caller. */
export interface BlickaContestant extends ContestantBase {
  readonly kind: "blicka";
  readonly makeModel: () => Model;
}

export interface DirectContestant extends ContestantBase {
  readonly kind: "direct";
  readonly read: DirectRead;
  /** Direct readers take no style sheet, so they run in the plain condition only. */
}

export type Contestant = BlickaContestant | DirectContestant;

export const CONTESTANT_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** Problems with a list of contestants; empty when it is good. */
export function checkContestants(contestants: readonly Contestant[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  if (contestants.length === 0) problems.push("no contestants");
  for (const c of contestants) {
    if (!CONTESTANT_NAME.test(c.name)) problems.push(`contestant "${c.name}": the name must be lower-case letters, digits and hyphens`);
    if (seen.has(c.name)) problems.push(`contestant "${c.name}" is named twice`);
    seen.add(c.name);
    if (!(Number.isFinite(c.estimateUsdPerPage) && c.estimateUsdPerPage > 0)) {
      problems.push(`contestant "${c.name}": estimateUsdPerPage must be above 0`);
    }
  }
  return problems;
}
