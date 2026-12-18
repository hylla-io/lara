/** The tree's JSON form: versioned, validated on the way in. */
import { ACCENTS, ALIGN_ENVS, BINOMS, FONTS, FRACS, MATRIX_ENVS, STACKS } from "./symbols.ts";
import type { DoubtMark, MathNode, RowNode } from "./tree.ts";

export const KVOT_FORMAT = "kvot-math" as const;
export const KVOT_JSON_VERSION = 1 as const;

export interface MathJson {
  readonly format: typeof KVOT_FORMAT;
  readonly version: typeof KVOT_JSON_VERSION;
  readonly tree: MathNode;
}

export type FromJsonResult =
  | { readonly ok: true; readonly tree: MathNode }
  | { readonly ok: false; readonly message: string; readonly path: string };

/** Wrap a tree as versioned JSON data (a deep copy; doubt marks and ids kept). */
export function toJson(tree: MathNode): MathJson {
  return { format: KVOT_FORMAT, version: KVOT_JSON_VERSION, tree: JSON.parse(JSON.stringify(tree)) as MathNode };
}

/** Read versioned JSON data, or a JSON string, back into a tree. */
export function fromJson(input: unknown): FromJsonResult {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      return { ok: false, message: "not valid JSON", path: "$" };
    }
  }
  try {
    if (!isObject(value)) throw new Invalid("expected an object", "$");
    if (value["format"] !== KVOT_FORMAT) throw new Invalid("expected format " + KVOT_FORMAT, "$.format");
    if (value["version"] !== KVOT_JSON_VERSION) throw new Invalid("unsupported version " + String(value["version"]), "$.version");
    checkNode(value["tree"], "$.tree");
    return { ok: true, tree: JSON.parse(JSON.stringify(value["tree"])) as MathNode };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, message: e.message, path: e.path };
    throw e;
  }
}

class Invalid extends Error {
  constructor(message: string, readonly path: string) {
    super(message);
  }
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function str(o: Obj, key: string, path: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new Invalid("expected a string", path + "." + key);
  return v;
}

function isTrue(o: Obj, key: string, path: string): void {
  if (o[key] !== true) throw new Invalid("expected true", path + "." + key);
}

function optNode(o: Obj, key: string, path: string): void {
  if (key in o) checkNode(o[key], path + "." + key);
}

function oneOf(o: Obj, key: string, allowed: ReadonlySet<string>, path: string): void {
  if (!allowed.has(str(o, key, path))) throw new Invalid("unknown " + key, path + "." + key);
}

function checkMark(v: unknown, path: string): asserts v is DoubtMark {
  if (!isObject(v)) throw new Invalid("expected a doubt mark", path);
  const d = v["doubt"];
  if (typeof d !== "number" || !(d >= 0 && d <= 1)) throw new Invalid("doubt must be a number from 0 to 1", path + ".doubt");
  const alts = v["alternatives"];
  if (alts !== undefined && !(Array.isArray(alts) && alts.every((a) => typeof a === "string"))) {
    throw new Invalid("alternatives must be strings", path + ".alternatives");
  }
}

function checkRow(v: unknown, path: string): asserts v is RowNode {
  checkNode(v, path);
  if ((v as unknown as Obj)["kind"] !== "row") throw new Invalid("expected a row", path);
}

function checkGrid(v: unknown, path: string): void {
  if (!Array.isArray(v)) throw new Invalid("expected rows", path);
  v.forEach((r, i) => {
    if (!Array.isArray(r)) throw new Invalid("expected cells", path + "[" + i + "]");
    r.forEach((c, j) => checkRow(c, path + "[" + i + "][" + j + "]"));
  });
}

function checkNode(v: unknown, path: string): asserts v is MathNode {
  if (!isObject(v)) throw new Invalid("expected a node", path);
  if ("id" in v) str(v, "id", path);
  if ("mark" in v) checkMark(v["mark"], path + ".mark");
  const kind = v["kind"];
  switch (kind) {
    case "row": {
      const items = v["items"];
      if (!Array.isArray(items)) throw new Invalid("expected items", path + ".items");
      items.forEach((it, i) => checkNode(it, path + ".items[" + i + "]"));
      return;
    }
    case "number": str(v, "value", path); return;
    case "ident": case "symbol": str(v, "name", path); return;
    case "func":
      str(v, "name", path);
      if ("custom" in v) isTrue(v, "custom", path);
      if ("limits" in v) isTrue(v, "limits", path);
      return;
    case "op":
      str(v, "op", path);
      oneOf(v, "cls", new Set(["bin", "rel", "punct", "postfix"]), path);
      if ("role" in v) oneOf(v, "role", new Set(["set", "given", "divides", "at"]), path);
      return;
    case "group": checkRow(v["body"], path + ".body"); return;
    case "scripts":
      checkNode(v["base"], path + ".base");
      optNode(v, "sub", path);
      optNode(v, "sup", path);
      if ("primes" in v && !(Number.isInteger(v["primes"]) && (v["primes"] as number) > 0)) {
        throw new Invalid("primes must be a positive integer", path + ".primes");
      }
      return;
    case "frac":
      oneOf(v, "style", FRACS, path);
      checkNode(v["num"], path + ".num");
      checkNode(v["den"], path + ".den");
      return;
    case "sqrt": checkNode(v["body"], path + ".body"); optNode(v, "index", path); return;
    case "bigop": str(v, "name", path); optNode(v, "lower", path); optNode(v, "upper", path); return;
    case "fenced":
      str(v, "left", path);
      str(v, "right", path);
      if (typeof v["sized"] !== "boolean") throw new Invalid("expected a boolean", path + ".sized");
      if ("explicit" in v) oneOf(v, "explicit", new Set(["left", "right", "both"]), path);
      checkRow(v["body"], path + ".body");
      return;
    case "text": str(v, "text", path); if ("command" in v) str(v, "command", path); return;
    case "matrix": {
      oneOf(v, "env", MATRIX_ENVS, path);
      if ("columns" in v) str(v, "columns", path);
      checkGrid(v["rows"], path + ".rows");
      const h = v["hlines"];
      if (h !== undefined && !(Array.isArray(h) && h.every((k) => Number.isInteger(k) && k >= 0))) {
        throw new Invalid("hlines must be row indices", path + ".hlines");
      }
      return;
    }
    case "align":
      oneOf(v, "env", ALIGN_ENVS, path);
      if ("columns" in v) str(v, "columns", path);
      checkGrid(v["rows"], path + ".rows");
      return;
    case "accent":
      if (!(str(v, "name", path) in ACCENTS)) throw new Invalid("unknown accent", path + ".name");
      checkNode(v["body"], path + ".body");
      return;
    case "stack":
      if (!(str(v, "command", path) in STACKS)) throw new Invalid("unknown stack command", path + ".command");
      checkNode(v["base"], path + ".base");
      optNode(v, "over", path);
      optNode(v, "under", path);
      return;
    case "binom":
      oneOf(v, "style", BINOMS, path);
      checkNode(v["top"], path + ".top");
      checkNode(v["bottom"], path + ".bottom");
      return;
    case "color":
      oneOf(v, "command", new Set(["color", "textcolor"]), path);
      str(v, "color", path);
      checkRow(v["body"], path + ".body");
      return;
    case "tag": str(v, "text", path); if ("starred" in v) isTrue(v, "starred", path); return;
    case "space": str(v, "command", path); return;
    case "styled": oneOf(v, "font", FONTS, path); checkNode(v["body"], path + ".body"); return;
    case "error":
      str(v, "message", path);
      str(v, "source", path);
      if (typeof v["start"] !== "number" || typeof v["end"] !== "number") throw new Invalid("expected offsets", path);
      return;
    default:
      throw new Invalid("unknown kind " + String(kind), path + ".kind");
  }
}
