/**
 * Plain-data checks for explainer input. Makers and the JSON spec share them, so a typed caller and an agent
 * writing JSON meet the same rules and the same messages.
 */

/** One thing wrong with the input, and where: a path such as "scenes[1].data.fn". */
export interface ExplainIssue {
  readonly path: string;
  readonly message: string;
}

/** Thrown by a maker given data it cannot draw; issues says what and where. */
export class ExplainError extends Error {
  readonly issues: readonly ExplainIssue[];
  constructor(issues: readonly ExplainIssue[]) {
    super(issues.map((i) => (i.path === "" ? i.message : i.path + ": " + i.message)).join("; "));
    this.name = "ExplainError";
    this.issues = issues;
  }
}

/** Throws one issue at path. */
export function fail(path: string, message: string): never {
  throw new ExplainError([{ path, message }]);
}

/** The shape of acceptable data, as data, so it can be listed for an agent too. */
export type Schema =
  | { readonly t: "num"; readonly min?: number; readonly max?: number; readonly int?: boolean }
  | { readonly t: "str"; readonly max: number; readonly min?: number }
  | { readonly t: "bool" }
  | { readonly t: "enum"; readonly of: readonly string[] }
  | { readonly t: "arr"; readonly of: Schema; readonly min?: number; readonly max: number }
  | { readonly t: "tuple"; readonly of: readonly Schema[] }
  | { readonly t: "obj"; readonly fields: Readonly<Record<string, Schema>>; readonly optional?: readonly string[] }
  | { readonly t: "nullable"; readonly of: Schema };

/** The largest magnitude a number in explainer data may have; larger numbers only break a picture. */
export const MAX_NUMBER = 1e6;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/** C0 and C1 control characters and the two Unicode line separators. */
const CONTROL = /[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}]/u;
/** Unicode format characters (general category Cf): bidirectional overrides and isolates, zero-width marks, the BOM. */
const FORMAT = /\p{Cf}/u;

/**
 * Why a string is refused, or null. Control characters never belong in a label or a sentence, and a doubled
 * backslash is almost always JSON escaped twice: refusing both was decided when authoring forms were tested.
 */
export function badString(s: string): string | null {
  if (CONTROL.test(s)) return "control characters are not allowed";
  const f = FORMAT.exec(s);
  if (f !== null) return "invisible format and direction characters are not allowed (U+" + f[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0") + ")";
  if (s.includes("\\\\")) return "a doubled backslash is not allowed; write one backslash, as in \\frac";
  return null;
}

const describe = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "a list" : typeof v);
const join = (path: string, key: string): string => (path === "" ? key : path + "." + key);

/** Every issue of value against schema, at path. */
export function issuesOf(schema: Schema, value: unknown, path: string): ExplainIssue[] {
  const at = (message: string): ExplainIssue[] => [{ path, message }];
  switch (schema.t) {
    case "num": {
      if (typeof value !== "number" || !Number.isFinite(value)) return at("must be a finite number, not " + describe(value));
      if (Math.abs(value) > MAX_NUMBER) return at("must be at most " + MAX_NUMBER + " in size");
      if (schema.int === true && !Number.isInteger(value)) return at("must be a whole number");
      if (schema.min !== undefined && value < schema.min) return at("must be at least " + schema.min);
      if (schema.max !== undefined && value > schema.max) return at("must be at most " + schema.max);
      return [];
    }
    case "str": {
      if (typeof value !== "string") return at("must be text, not " + describe(value));
      if (value.length > schema.max) return at("is " + value.length + " characters long; at most " + schema.max);
      if (value.trim().length < (schema.min ?? 0)) return at("must not be empty");
      const bad = badString(value);
      return bad === null ? [] : at(bad);
    }
    case "bool":
      return typeof value === "boolean" ? [] : at("must be true or false");
    case "enum":
      return typeof value === "string" && schema.of.includes(value) ? [] : at("must be one of " + schema.of.map((s) => JSON.stringify(s)).join(", "));
    case "nullable":
      return value === null ? [] : issuesOf(schema.of, value, path);
    case "arr": {
      if (!Array.isArray(value)) return at("must be a list, not " + describe(value));
      if (value.length > schema.max) return at("has " + value.length + " entries; at most " + schema.max);
      if (value.length < (schema.min ?? 0)) return at("needs at least " + (schema.min ?? 0) + " entries");
      return value.flatMap((v: unknown, i) => issuesOf(schema.of, v, path + "[" + i + "]"));
    }
    case "tuple": {
      if (!Array.isArray(value) || value.length !== schema.of.length) return at("must be a list of " + schema.of.length);
      return schema.of.flatMap((s, i) => issuesOf(s, value[i], path + "[" + i + "]"));
    }
    case "obj": {
      if (!isRecord(value)) return at("must be an object, not " + describe(value));
      const known = Object.keys(schema.fields);
      const out: ExplainIssue[] = [];
      for (const k of Object.keys(value)) {
        if (!known.includes(k)) out.push({ path: join(path, k), message: "unknown field; known: " + known.join(", ") });
      }
      for (const [k, s] of Object.entries(schema.fields)) {
        const v = value[k];
        if (v === undefined) {
          if (!(schema.optional ?? []).includes(k)) out.push({ path: join(path, k), message: "is missing" });
        } else out.push(...issuesOf(s, v, join(path, k)));
      }
      return out;
    }
  }
}

/** The value as T when it fits the schema; else throws every issue. */
export function checked<T>(schema: Schema, value: unknown, path = "data"): T {
  const issues = issuesOf(schema, value, path);
  if (issues.length > 0) throw new ExplainError(issues);
  return value as T;
}

/** Shorthands for writing schemas. */
export const S = {
  num: (min?: number, max?: number): Schema => ({ t: "num", ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) }),
  int: (min: number, max: number): Schema => ({ t: "num", int: true, min, max }),
  str: (max: number): Schema => ({ t: "str", max, min: 1 }),
  bool: { t: "bool" } as Schema,
  oneOf: (...of: string[]): Schema => ({ t: "enum", of }),
  list: (of: Schema, max: number, min = 0): Schema => ({ t: "arr", of, max, min }),
  pair: (of: Schema = { t: "num" }): Schema => ({ t: "tuple", of: [of, of] }),
  maybeNull: (of: Schema): Schema => ({ t: "nullable", of }),
  obj: (fields: Record<string, Schema>, optional: readonly string[] = []): Schema => ({ t: "obj", fields, optional }),
} as const;

/** Throws when a range [lo, hi] is not increasing. */
export function ordered(r: readonly [number, number], path: string): void {
  if (!(r[1] > r[0])) fail(path, "must go from smaller to larger, as [-3, 3]");
}
