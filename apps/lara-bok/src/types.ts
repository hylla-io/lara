import type { Graph, PageRange, Source } from "karta";

/** A book to read: its text, plain or Markdown, and its source record. */
export interface Book {
  source: Source;
  text: string;
}

/** Where a window sits in the book. `start` and `end` are character offsets into the book's text. */
export interface WindowSpan {
  chapter?: string;
  section?: string;
  start: number;
  end: number;
  pages?: PageRange;
}

/** One piece of the book sent to the model at a time. */
export interface Window {
  index: number;
  text: string;
  span: WindowSpan;
}

/** Why the graph holds a link: the sentence from the window that justifies it, and where. */
export interface Justification {
  from: string;
  to: string;
  kind: string;
  sentence: string;
  window: number;
}

/** A window whose answer was refused twice; it added nothing. */
export interface RefusedWindow {
  window: number;
  faults: string[];
}

/** What a run has made so far. Saved after every window, so a stopped run can go on. */
export interface JobState {
  version: 1;
  /** A hash of the book, its source and the run's options: a state is used only with the same inputs. */
  key: string;
  windowsDone: number;
  graph: Graph;
  justifications: Justification[];
  refused: RefusedWindow[];
  usage: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    /** Calls possibly paid whose answer was lost in a stop; counted at their estimate. */
    lostCalls?: number;
    lostEstimateUsd?: number;
  };
}
