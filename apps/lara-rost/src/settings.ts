/** The chosen voice, kept in a small JSON file under the data folder. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface VoiceChoice {
  readonly voice: string;
  readonly speed: number;
  readonly chosenAt: string;
  /** Whether a new explainer is made with its voice; absent until the person turns the switch either way. */
  readonly withNewExplainers?: boolean;
}

export async function readChoice(path: string): Promise<VoiceChoice | null> {
  try {
    const value = JSON.parse(await readFile(path, "utf8")) as Partial<VoiceChoice>;
    if (typeof value.voice !== "string" || typeof value.speed !== "number" || typeof value.chosenAt !== "string") return null;
    return { voice: value.voice, speed: value.speed, chosenAt: value.chosenAt, ...(typeof value.withNewExplainers === "boolean" ? { withNewExplainers: value.withNewExplainers } : {}) };
  } catch {
    return null;
  }
}

export async function writeChoice(path: string, choice: VoiceChoice): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  // Written beside and renamed over, so a reader never sees half a file.
  const tmp = `${path}.${crypto.randomUUID()}.part`;
  await writeFile(tmp, JSON.stringify(choice, null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, path);
}
