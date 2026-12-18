import { mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { readGraph } from "karta";
import type { JobState } from "./types.ts";

/** Where a job's state lives. Tests pass memoryStore. */
export interface StateStore {
  /** The text at path, or null when there is none. */
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
}

/** Files on disk. A write goes to a temporary file first and is renamed over, so a stop never leaves half a state. */
export const fileStore: StateStore = {
  async read(path) {
    const f = Bun.file(path);
    return (await f.exists()) ? f.text() : null;
  },
  async write(path, text) {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    await Bun.write(tmp, text);
    await rename(tmp, path);
  },
};

export function memoryStore(): StateStore & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async read(path) {
      return files.get(path) ?? null;
    },
    async write(path, text) {
      files.set(path, text);
    },
  };
}

/** The saved state, or null when there is none. Throws when it is not a state this version can read. */
export async function loadState(store: StateStore, path: string): Promise<JobState | null> {
  const text = await store.read(path);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("lara-bok: the job state file is not JSON");
  }
  const v = value as Partial<JobState> | null;
  if (v === null || typeof v !== "object" || v.version !== 1 || typeof v.key !== "string" || typeof v.windowsDone !== "number")
    throw new Error("lara-bok: the job state file is not a lara-bok state of version 1");
  const graph = readGraph(v.graph);
  if (!graph.ok) throw new Error(`lara-bok: the graph in the job state is broken: ${graph.faults[0]?.message ?? ""}`);
  return value as JobState;
}

export async function saveState(store: StateStore, path: string, state: JobState): Promise<void> {
  await store.write(path, `${JSON.stringify(state, null, 2)}\n`);
}
