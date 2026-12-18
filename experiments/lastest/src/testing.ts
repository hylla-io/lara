/** Hand-written fakes shared by this package's tests. */
import type { SetFiles, TestItem, TruthFile } from "./testset.ts";

/** A folder in memory: file name to text or bytes. */
export function memoryFiles(folders: Record<string, Record<string, string | Uint8Array>>): SetFiles {
  const find = (path: string): string | Uint8Array => {
    const slash = path.lastIndexOf("/");
    const value = folders[path.slice(0, slash)]?.[path.slice(slash + 1)];
    if (value === undefined) throw new Error(`no file ${path}`);
    return value;
  };
  return {
    async list(folder) {
      const names = folders[folder];
      if (!names) throw new Error(`no folder ${folder}`);
      return Object.keys(names);
    },
    async readText(path) {
      const v = find(path);
      return typeof v === "string" ? v : new TextDecoder().decode(v);
    },
    async readBytes(path) {
      const v = find(path);
      return typeof v === "string" ? new TextEncoder().encode(v) : v;
    },
  };
}

export function truthOf(id: string, lines: TruthFile["lines"], source: TruthFile["source"] = "own-page"): TruthFile {
  return { id, source, licence: source === "public" ? "CC0-1.0" : "own", lines };
}

export function itemOf(id: string, lines: TruthFile["lines"]): TestItem {
  return { id, image: { mediaType: "image/png", data: new Uint8Array([137, 80, 78, 71, id.length]) }, truth: truthOf(id, lines) };
}
