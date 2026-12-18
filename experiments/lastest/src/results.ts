/** Results as JSON lines: one line per reading, appended at once, so a stopped run resumes. */
import type { Block } from "blicka";

export const CONDITIONS = ["plain", "style"] as const;
/** "plain": read with no style sheet. "style": read with the style sheet given. */
export type Condition = (typeof CONDITIONS)[number];

export interface ResultLine {
  readonly v: 1;
  /** condition, contestant and item id: one reading. */
  readonly key: string;
  readonly condition: Condition;
  readonly contestant: string;
  readonly itemId: string;
  /** The name the item had in the ledger; never sent to a contestant. */
  readonly opaqueId: string;
  /** When the call started, in milliseconds from the run's clock. */
  readonly at: number;
  readonly ms: number;
  /**
   * "lost": possibly paid, result lost. An earlier run announced or paid a call for this
   * reading and stopped before writing its line. costUsd then holds what may have been paid.
   */
  readonly outcome: "ok" | "failed" | "lost";
  readonly blocks?: readonly Block[];
  readonly model?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Reported cost, or the estimate for calls whose cost was not reported. */
  readonly costUsd: number;
  readonly costKnown: boolean;
  /** The kind of failure only, such as "ModelError:provider-error". */
  readonly error?: string;
}

export function resultKey(options: { condition: Condition; contestant: string; itemId: string }): string {
  return `${options.condition}|${options.contestant}|${options.itemId}`;
}

/** The newest line of each key: a reading tried again after it was lost replaces the lost line. */
export function latestResults(lines: readonly ResultLine[]): Map<string, ResultLine> {
  const out = new Map<string, ResultLine>();
  for (const l of lines) out.set(l.key, l);
  return out;
}

export interface ResultStore {
  lines(): Promise<readonly ResultLine[]>;
  append(line: ResultLine): Promise<void>;
}

export function memoryResults(initial: readonly ResultLine[] = []): ResultStore & { readonly all: ResultLine[] } {
  const all = [...initial];
  return {
    all,
    async lines() {
      return [...all];
    },
    async append(line) {
      all.push(line);
    },
  };
}

/** File access for jsonlResults; tests pass a fake. */
export interface ResultFile {
  append(path: string, text: string): Promise<void>;
  /** The text, or null when there is no file yet. */
  read(path: string): Promise<string | null>;
}

/**
 * Parses the results text. A line that is not JSON, such as one cut by a stop mid-write, is
 * left out and its number returned: its task runs again only if the ledger shows it unpaid,
 * and otherwise is written as lost.
 */
export function parseResults(text: string): { readonly lines: ResultLine[]; readonly broken: number[] } {
  const lines: ResultLine[] = [];
  const broken: number[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    try {
      lines.push(JSON.parse(line) as ResultLine);
    } catch {
      broken.push(i + 1);
    }
  });
  return { lines, broken };
}

export function jsonlResults(options: { path: string; file?: ResultFile }): ResultStore {
  const file = options.file ?? bunResultFile;
  return {
    async lines() {
      const text = await file.read(options.path);
      return text === null ? [] : parseResults(text).lines;
    },
    async append(line) {
      const text = await file.read(options.path);
      // A line cut by an earlier stop is closed off first, so the new line stays whole.
      const prefix = text !== null && text !== "" && !text.endsWith("\n") ? "\n" : "";
      await file.append(options.path, `${prefix}${JSON.stringify(line)}\n`);
    },
  };
}

export const bunResultFile: ResultFile = {
  async append(path, text) {
    const { appendFile, mkdir } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await appendFile(path, text, { encoding: "utf8", mode: 0o600 });
  },
  async read(path) {
    const f = Bun.file(path);
    return (await f.exists()) ? f.text() : null;
  },
};
