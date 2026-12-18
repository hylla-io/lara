/**
 * The test set on disk: for each item an image and a truth file beside it, named by the
 * item id: "<id>.png" (or .jpg, .jpeg, .webp, .gif) and "<id>.truth.json".
 */

export const SOURCES = ["own-sheet", "own-page", "public"] as const;
export type Source = (typeof SOURCES)[number];

/** Licences a public item may carry: each allows copying the image for a private test. */
export const PUBLIC_LICENCES: readonly string[] = ["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "public-domain"];

/** The licence of the developer's own pages. */
export const OWN_LICENCE = "own";

export interface TruthLine {
  readonly kind: "text" | "math";
  /** For a text line: the words as written. */
  readonly text?: string;
  /** For a math line: LaTeX, without $ or display delimiters. */
  readonly latex?: string;
  /** The list number written before the line ("2."); it may instead start the text or latex. */
  readonly label?: string;
}

export interface TruthFile {
  readonly id: string;
  readonly source: Source;
  readonly licence: string;
  readonly lines: readonly TruthLine[];
  readonly notes?: string;
}

export interface PageImage {
  /** For example "image/png". */
  readonly mediaType: string;
  readonly data: Uint8Array;
}

export interface TestItem {
  readonly id: string;
  readonly image: PageImage;
  readonly truth: TruthFile;
}

/** File access for the loader; tests pass a fake. */
export interface SetFiles {
  /** The names (not paths) of the files in a folder. */
  list(folder: string): Promise<readonly string[]>;
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
}

/** A set that cannot be run. Each problem names a file and a field, never truth content. */
export class TestSetError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`lastest: the test set has ${problems.length} problem(s): ${problems.slice(0, 5).join("; ")}`);
    this.name = "TestSetError";
    this.problems = problems;
  }
}

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export const TRUTH_SUFFIX = ".truth.json";
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks a parsed truth file; returns the problems, empty when it is good. */
export function checkTruth(value: unknown, options: { name: string; publicLicences?: readonly string[] }): string[] {
  const where = options.name;
  if (!isRecord(value)) return [`${where}: not a JSON object`];
  const problems: string[] = [];
  const known = new Set(["id", "source", "licence", "lines", "notes"]);
  for (const key of Object.keys(value)) if (!known.has(key)) problems.push(`${where}: unknown field "${key}"`);
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) problems.push(`${where}: id must be lower-case letters, digits and hyphens`);
  if (typeof value.source !== "string" || !(SOURCES as readonly string[]).includes(value.source)) {
    problems.push(`${where}: source must be one of ${SOURCES.join(", ")}`);
  }
  if (typeof value.licence !== "string" || value.licence === "") {
    problems.push(`${where}: licence is missing`);
  } else if (value.source === "public") {
    const allowed = options.publicLicences ?? PUBLIC_LICENCES;
    if (!allowed.includes(value.licence)) problems.push(`${where}: licence "${value.licence}" is not known for a public item`);
  } else if (value.licence !== OWN_LICENCE) {
    problems.push(`${where}: an own item has licence "${OWN_LICENCE}"`);
  }
  if (value.notes !== undefined && typeof value.notes !== "string") problems.push(`${where}: notes must be text`);
  if (!Array.isArray(value.lines) || value.lines.length === 0) {
    problems.push(`${where}: lines must be a non-empty list`);
  } else {
    value.lines.forEach((line: unknown, i: number) => {
      const at = `${where}: lines[${i}]`;
      if (!isRecord(line)) {
        problems.push(`${at}: not an object`);
        return;
      }
      for (const key of Object.keys(line)) if (!["kind", "text", "latex", "label"].includes(key)) problems.push(`${at}: unknown field "${key}"`);
      if (line.label !== undefined && (typeof line.label !== "string" || line.label.trim() === "")) problems.push(`${at}: a label is text`);
      if (line.kind === "text") {
        if (typeof line.text !== "string" || line.text.trim() === "") problems.push(`${at}: a text line needs text`);
        if (line.latex !== undefined) problems.push(`${at}: a text line has no latex`);
      } else if (line.kind === "math") {
        if (typeof line.latex !== "string" || line.latex.trim() === "") problems.push(`${at}: a math line needs latex`);
        if (line.text !== undefined) problems.push(`${at}: a math line has no text`);
      } else {
        problems.push(`${at}: kind must be "text" or "math"`);
      }
    });
  }
  return problems;
}

function joinPath(folder: string, name: string): string {
  return folder.endsWith("/") ? folder + name : `${folder}/${name}`;
}

/**
 * Loads and checks the set. Refuses the whole set when any item is wrong: an image with no
 * truth, a truth with no image, a malformed truth, an id that differs from its file name, or a
 * public item with an unknown licence. Items come back sorted by id.
 */
export async function loadTestSet(options: { folder: string; files: SetFiles; publicLicences?: readonly string[] }): Promise<TestItem[]> {
  const names = await options.files.list(options.folder);
  const images = new Map<string, { name: string; mediaType: string }>();
  const truths = new Set<string>();
  const problems: string[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    if (name.endsWith(TRUTH_SUFFIX)) {
      truths.add(name.slice(0, -TRUTH_SUFFIX.length));
      continue;
    }
    const dot = name.lastIndexOf(".");
    const mediaType = dot > 0 ? IMAGE_TYPES[name.slice(dot + 1).toLowerCase()] : undefined;
    if (mediaType === undefined) continue;
    const id = name.slice(0, dot);
    if (images.has(id)) problems.push(`${name}: a second image for item "${id}"`);
    else images.set(id, { name, mediaType });
  }
  for (const id of truths) if (!images.has(id)) problems.push(`${id}${TRUTH_SUFFIX}: has no image`);
  for (const [id, image] of images) if (!truths.has(id)) problems.push(`${image.name}: has no truth file ${id}${TRUTH_SUFFIX}`);

  const items: TestItem[] = [];
  for (const [id, image] of [...images].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!truths.has(id)) continue;
    const truthName = `${id}${TRUTH_SUFFIX}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await options.files.readText(joinPath(options.folder, truthName)));
    } catch {
      problems.push(`${truthName}: not readable JSON`);
      continue;
    }
    const found = checkTruth(parsed, {
      name: truthName,
      ...(options.publicLicences ? { publicLicences: options.publicLicences } : {}),
    });
    if (found.length === 0 && (parsed as TruthFile).id !== id) found.push(`${truthName}: id must equal the file name, "${id}"`);
    if (found.length > 0) {
      problems.push(...found);
      continue;
    }
    const data = await options.files.readBytes(joinPath(options.folder, image.name));
    if (data.length === 0) {
      problems.push(`${image.name}: empty image`);
      continue;
    }
    items.push({ id, image: { mediaType: image.mediaType, data }, truth: parsed as TruthFile });
  }
  if (items.length === 0 && problems.length === 0) problems.push(`${options.folder}: holds no items`);
  if (problems.length > 0) throw new TestSetError(problems);
  return items;
}
