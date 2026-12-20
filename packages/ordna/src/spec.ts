/**
 * A tiny table language for JSON values, so one table gives the strict reader, the JSON Schema
 * for structured output, the TypeScript type, and generated examples for tests. Nothing else
 * describes the vocabulary, so the three cannot drift.
 *
 * An optional field may be left out or given as null (structured output in strict mode has every
 * field required and says "optional" as "may be null"); the reader drops a null optional field.
 */

export interface StrSpec {
  readonly t: "str";
  readonly min?: number;
  readonly max: number;
  /** A JavaScript regular expression source, also valid in JSON Schema (no flags, no look-behind). */
  readonly pattern?: string;
  /** A value that fits, for generated examples: needed when there is a pattern. */
  readonly example?: string;
  readonly desc?: string;
}
export interface NumSpec {
  readonly t: "num";
  readonly min: number;
  readonly max: number;
  readonly int?: boolean;
  readonly desc?: string;
}
export interface BoolSpec {
  readonly t: "bool";
  readonly desc?: string;
}
export interface EnumSpec {
  readonly t: "enum";
  readonly values: readonly string[];
  readonly desc?: string;
}
export interface ConstSpec {
  readonly t: "const";
  readonly value: string;
  readonly desc?: string;
}
export interface ArrSpec {
  readonly t: "arr";
  readonly of: Spec;
  readonly min?: number;
  readonly max: number;
  readonly desc?: string;
}
export interface ObjSpec {
  readonly t: "obj";
  readonly props: { readonly [key: string]: Spec };
  /** Keys that may be left out or null. */
  readonly optional?: readonly string[];
  readonly desc?: string;
}
/** One of several shapes. With key, each shape is an object whose const field key names it. */
export interface AnySpec {
  readonly t: "any";
  readonly of: readonly Spec[];
  readonly key?: string;
  readonly desc?: string;
}
export type Spec = StrSpec | NumSpec | BoolSpec | EnumSpec | ConstSpec | ArrSpec | ObjSpec | AnySpec;

/** The TypeScript type a table describes. */
export type Infer<S> = S extends { readonly t: "str" }
  ? string
  : S extends { readonly t: "num" }
    ? number
    : S extends { readonly t: "bool" }
      ? boolean
      : S extends { readonly t: "enum"; readonly values: readonly (infer E)[] }
        ? E
        : S extends { readonly t: "const"; readonly value: infer V }
          ? V
          : S extends { readonly t: "arr"; readonly of: infer O }
            ? readonly Infer<O>[]
            : S extends { readonly t: "obj"; readonly props: infer P; readonly optional: readonly (infer K)[] }
              ? Flat<{ readonly [k in Exclude<keyof P, K>]: Infer<P[k]> } & { readonly [k in K & keyof P]?: Infer<P[k]> }>
              : S extends { readonly t: "obj"; readonly props: infer P }
                ? { readonly [k in keyof P]: Infer<P[k]> }
                : S extends { readonly t: "any"; readonly of: readonly (infer O)[] }
                  ? Infer<O>
                  : never;
type Flat<T> = { [k in keyof T]: T[k] };

/** A refusal: where (a path such as actions[2].rect.w) and why, in plain words. */
export interface Problem {
  readonly path: string;
  readonly reason: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const at = (path: string, key: string): string => (path === "" ? key : path + "." + key);

function typeWords(s: Spec): string {
  switch (s.t) {
    case "str":
      return "text";
    case "num":
      return s.int === true ? "a whole number" : "a number";
    case "bool":
      return "true or false";
    case "enum":
      return "one of " + s.values.map((v) => JSON.stringify(v)).join(", ");
    case "const":
      return JSON.stringify(s.value);
    case "arr":
      return "a list";
    case "obj":
      return "an object";
    case "any":
      return s.of.map(typeWords).join(" or ");
  }
}

/**
 * Reads a value by its table. Problems are pushed to out; the result is the value with null
 * optional fields dropped (undefined when the value does not fit).
 */
export function read(spec: Spec, v: unknown, path: string, out: Problem[]): unknown {
  const here = path === "" ? "the reply" : path;
  switch (spec.t) {
    case "str": {
      if (typeof v !== "string") return void out.push({ path: here, reason: "must be text" });
      const min = spec.min ?? 0;
      if (v.length < min || v.length > spec.max) return void out.push({ path: here, reason: "must be " + min + " to " + spec.max + " characters long, not " + v.length });
      if (spec.pattern !== undefined && !new RegExp(spec.pattern).test(v)) return void out.push({ path: here, reason: "does not have the right form" + (spec.desc !== undefined ? " (" + spec.desc + ")" : "") + ": " + JSON.stringify(v.slice(0, 80)) });
      return v;
    }
    case "num": {
      if (typeof v !== "number" || !Number.isFinite(v)) return void out.push({ path: here, reason: "must be " + typeWords(spec) });
      if (spec.int === true && !Number.isInteger(v)) return void out.push({ path: here, reason: "must be a whole number" });
      if (v < spec.min || v > spec.max) return void out.push({ path: here, reason: "must be from " + spec.min + " to " + spec.max + ", not " + v });
      return v;
    }
    case "bool":
      if (typeof v !== "boolean") return void out.push({ path: here, reason: "must be true or false" });
      return v;
    case "enum":
      if (typeof v !== "string" || !spec.values.includes(v)) return void out.push({ path: here, reason: "must be " + typeWords(spec) });
      return v;
    case "const":
      if (v !== spec.value) return void out.push({ path: here, reason: "must be " + JSON.stringify(spec.value) });
      return v;
    case "arr": {
      if (!Array.isArray(v)) return void out.push({ path: here, reason: "must be a list" });
      const min = spec.min ?? 0;
      if (v.length < min || v.length > spec.max) return void out.push({ path: here, reason: "must hold " + min + " to " + spec.max + " items, not " + v.length });
      const before = out.length;
      const items = v.map((item, i) => read(spec.of, item, path + "[" + i + "]", out));
      return out.length === before ? items : undefined;
    }
    case "obj": {
      if (!isObject(v)) return void out.push({ path: here, reason: "must be an object" });
      const optional = spec.optional ?? [];
      const before = out.length;
      for (const k of Object.keys(v)) if (!(k in spec.props)) out.push({ path: at(path, k), reason: "is not a field here; the fields are " + Object.keys(spec.props).join(", ") });
      const res: Record<string, unknown> = {};
      for (const [k, sub] of Object.entries(spec.props)) {
        const value = v[k];
        if (value === undefined || value === null) {
          if (!optional.includes(k)) out.push({ path: at(path, k), reason: "is missing" });
          continue;
        }
        res[k] = read(sub, value, at(path, k), out);
      }
      return out.length === before ? res : undefined;
    }
    case "any": {
      if (spec.key !== undefined) {
        const key = spec.key;
        const names = spec.of.map((s) => constOf(s, key));
        if (!isObject(v) || typeof v[key] !== "string" || !names.includes(v[key] as string)) {
          return void out.push({ path: at(path, key), reason: "must be one of " + names.map((n) => JSON.stringify(n)).join(", ") });
        }
        return read(spec.of[names.indexOf(v[key] as string)]!, v, path, out);
      }
      for (const s of spec.of) {
        const tried: Problem[] = [];
        const value = read(s, v, path, tried);
        if (tried.length === 0) return value;
      }
      // Only one shape could have been meant when the value is of its type: say what is wrong with it; else say what fits.
      const sameType = spec.of.filter((s) => roughType(s) === roughValueType(v));
      if (sameType.length === 1) read(sameType[0]!, v, path, out);
      else out.push({ path: here, reason: "must be " + typeWords(spec) });
      return undefined;
    }
  }
}

function roughType(s: Spec): string {
  return s.t === "str" || s.t === "enum" || s.t === "const" ? "string" : s.t === "num" ? "number" : s.t === "bool" ? "boolean" : s.t === "arr" ? "array" : s.t === "obj" ? "object" : "any";
}
function roughValueType(v: unknown): string {
  return Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
}

/** The const value of field key in an object table. */
export function constOf(s: Spec, key: string): string {
  if (s.t !== "obj") throw new Error("a keyed union holds objects");
  const k = s.props[key];
  if (k === undefined || k.t !== "const") throw new Error("a keyed union's objects each have a const " + key);
  return k.value;
}

/**
 * The JSON Schema of a table, in the form strict structured output takes: every field listed in
 * required, an optional one as "it or null", no other fields.
 */
export function toJsonSchema(spec: Spec): Record<string, unknown> {
  const desc = spec.desc !== undefined ? { description: spec.desc } : {};
  switch (spec.t) {
    case "str":
      return { type: "string", ...(spec.min !== undefined ? { minLength: spec.min } : {}), maxLength: spec.max, ...(spec.pattern !== undefined ? { pattern: spec.pattern } : {}), ...desc };
    case "num":
      return { type: spec.int === true ? "integer" : "number", minimum: spec.min, maximum: spec.max, ...desc };
    case "bool":
      return { type: "boolean", ...desc };
    case "enum":
      return { type: "string", enum: [...spec.values], ...desc };
    case "const":
      return { type: "string", enum: [spec.value], ...desc };
    case "arr":
      return { type: "array", items: toJsonSchema(spec.of), ...(spec.min !== undefined ? { minItems: spec.min } : {}), maxItems: spec.max, ...desc };
    case "obj": {
      const optional = spec.optional ?? [];
      const properties: Record<string, unknown> = {};
      for (const [k, sub] of Object.entries(spec.props)) {
        const s = toJsonSchema(sub);
        properties[k] = optional.includes(k) ? { anyOf: [s, { type: "null" }] } : s;
      }
      return { type: "object", properties, required: Object.keys(spec.props), additionalProperties: false, ...desc };
    }
    case "any":
      return { anyOf: spec.of.map(toJsonSchema), ...desc };
  }
}

// ---- examples, for tests ------------------------------------------------------------------------

/**
 * A value that fits the table. pick chooses among shapes of a union and between the smallest
 * ("min", optional fields null) and the fullest ("max", optional fields given) form.
 */
export function example(spec: Spec, form: "min" | "max" = "min", pick = 0): unknown {
  switch (spec.t) {
    case "str":
      if (spec.example !== undefined) return spec.example;
      if (spec.pattern !== undefined) throw new Error("a text with a pattern needs an example");
      return "a".repeat(Math.max(spec.min ?? 0, form === "min" ? 1 : Math.min(spec.max, 12)));
    case "num": {
      const v = Math.min(Math.max(spec.int === true ? 1 : 1.5, spec.min), spec.max);
      return v;
    }
    case "bool":
      return form === "max";
    case "enum":
      return spec.values[form === "max" ? spec.values.length - 1 : 0];
    case "const":
      return spec.value;
    case "arr": {
      const n = Math.max(spec.min ?? 0, form === "min" ? (spec.min ?? 0) : Math.min(spec.max, Math.max(spec.min ?? 0, 2)));
      return Array.from({ length: n }, (_, i) => example(spec.of, form, pick + i));
    }
    case "obj": {
      const optional = spec.optional ?? [];
      const res: Record<string, unknown> = {};
      // The min form gives an optional field as null, as strict structured output writes it.
      for (const [k, sub] of Object.entries(spec.props)) res[k] = form === "max" || !optional.includes(k) ? example(sub, form, pick) : null;
      return res;
    }
    case "any":
      return example(spec.of[pick % spec.of.length]!, form, 0);
  }
}

/** One wrong value made from an example, and where it was made wrong. */
export interface Mutation {
  readonly path: string;
  readonly what: string;
  readonly value: unknown;
}

function wrongType(s: Spec): unknown {
  switch (s.t) {
    case "str":
    case "enum":
    case "const":
      return 7;
    case "num":
      return "7";
    case "bool":
      return "yes";
    case "arr":
      return {};
    case "obj":
      return [];
    case "any":
      return true;
  }
}

/** Wrong values derived from an example of spec, each wrong in exactly one place. */
export function mutations(spec: Spec, value: unknown, path = ""): Mutation[] {
  const out: Mutation[] = [{ path, what: "wrong type", value: wrongType(spec) }];
  // An optional field given as null has nothing inside to make wrong.
  if (value === null) return out;
  switch (spec.t) {
    case "str":
      out.push({ path, what: "too long", value: "a".repeat(spec.max + 1) });
      if ((spec.min ?? 0) > 0) out.push({ path, what: "too short", value: "" });
      if (spec.pattern !== undefined) out.push({ path, what: "wrong form", value: "!".repeat(Math.max(1, spec.min ?? 1)) });
      break;
    case "num":
      if (spec.min > -Number.MAX_VALUE) out.push({ path, what: "below min", value: spec.min - 1 });
      out.push({ path, what: "above max", value: spec.max + 1 });
      if (spec.int === true) out.push({ path, what: "not whole", value: spec.min + 0.5 });
      break;
    case "enum":
    case "const":
      out.push({ path, what: "not allowed", value: "no-such-value" });
      break;
    case "arr": {
      const items = value as unknown[];
      const filler = items[0] ?? example(spec.of);
      out.push({ path, what: "too many", value: Array.from({ length: spec.max + 1 }, () => filler) });
      if ((spec.min ?? 0) > 0) out.push({ path, what: "too few", value: items.slice(0, (spec.min ?? 0) - 1) });
      items.forEach((item, i) => {
        for (const m of mutations(spec.of, item, path + "[" + i + "]")) {
          const copy = [...items];
          copy[i] = m.value;
          out.push({ path: m.path, what: m.what, value: copy });
        }
      });
      break;
    }
    case "obj": {
      const obj = value as Record<string, unknown>;
      const optional = spec.optional ?? [];
      out.push({ path, what: "extra field", value: { ...obj, zz_extra: 1 } });
      for (const [k, sub] of Object.entries(spec.props)) {
        if (!optional.includes(k)) {
          const { [k]: _gone, ...rest } = obj;
          out.push({ path: at(path, k), what: "missing", value: rest });
        }
        if (!(k in obj)) continue;
        for (const m of mutations(sub, obj[k], at(path, k))) out.push({ path: m.path, what: m.what, value: { ...obj, [k]: m.value } });
      }
      break;
    }
    case "any": {
      if (spec.key !== undefined) {
        const obj = value as Record<string, unknown>;
        const chosen = spec.of.find((s) => constOf(s, spec.key!) === obj[spec.key!])!;
        for (const m of mutations(chosen, value, path)) if (m.what !== "wrong type") out.push(m);
      } else {
        const chosen = spec.of.find((s) => read(s, value, "", []) !== undefined)!;
        // Only mutations no other shape accepts are wrong for the union.
        for (const m of mutations(chosen, value, path)) if (m.what !== "wrong type" && spec.of.every((s) => s === chosen || read(s, m.value, "", []) === undefined)) out.push(m);
      }
      break;
    }
    case "bool":
      break;
  }
  return out;
}
