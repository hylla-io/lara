import {
  ANSWER_KINDS, ASSERTER_KINDS, BLOCK_KINDS, BOOK_ITEM_KINDS, CONCEPT_KINDS, EDGE_KINDS, EVIDENCE, FORMAT, FORMAT_VERSION, LICENCES,
  type Fault, type Graph, type Result,
} from "./types.ts";

/** The versioned JSON form: the graph itself, with format "karta" and version 1, two-space indent. */
export function toJson(graph: Graph): string {
  return `${JSON.stringify(graph, null, 2)}\n`;
}

/** Parses JSON text and checks its shape. Does not run checkGraph; call it after. */
export function parseGraph(text: string): Result<Graph> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { ok: false, faults: [{ code: "bad-json", id: "(file)", message: `the text is not JSON: ${why}` }] };
  }
  return readGraph(value);
}

/** Checks that an unknown value has the shape of a Graph of this format version. */
export function readGraph(value: unknown): Result<Graph> {
  const faults: Fault[] = [];
  const v = new Shape(faults);
  if (!isObject(value)) {
    v.fail("(root)", "the root is not an object");
    return { ok: false, faults };
  }
  if (value.format !== FORMAT) v.fail("(root)", `format is ${JSON.stringify(value.format)}, expected "${FORMAT}"`);
  if (value.version !== FORMAT_VERSION)
    v.fail("(root)", `version ${JSON.stringify(value.version)} is not supported; this reader knows version ${FORMAT_VERSION}`);
  if (faults.length > 0) return { ok: false, faults };

  v.list(value, "sources", "(root)", (s, at) => {
    const id = v.id(s, at);
    v.str(s, "title", id);
    v.strList(s, "authors", id);
    v.oneOf(s, "licence", id, LICENCES);
    v.bool(s, "redistributable", id);
    for (const k of ["licenceName", "licenceUrl", "url", "publisher", "changes"]) v.str(s, k, id, true);
  });
  v.list(value, "concepts", "(root)", (c, at) => {
    const id = v.id(c, at);
    for (const k of ["title", "one_line", "short"]) v.str(c, k, id);
    v.strList(c, "aliases", id, true);
    v.oneOf(c, "kind", id, CONCEPT_KINDS);
    v.blocks(c, "deep", id);
    v.list(c, "spans", id, (s, a) => v.span(s, a));
    v.oneOf(c, "evidence", id, EVIDENCE);
    v.bool(c, "redistributable", id, true);
    v.strList(c, "mergedFrom", id, true);
    v.str(c, "label", id, true);
    v.bool(c, "numbered", id, true);
  });
  v.list(value, "edges", "(root)", (e, at) => v.edge(e, at));
  v.list(value, "problems", "(root)", (p, at) => v.problem(p, at));
  v.list(value, "lessons", "(root)", (l, at) => {
    const id = v.id(l, at);
    v.str(l, "title", id);
    v.str(l, "one_line", id);
    v.list(l, "steps", id, (s, a) => {
      const kind = v.oneOf(s, "kind", a, ["concept", "problem", "scene", "text"]);
      if (kind === "text") v.blocks(s, "blocks", a);
      else if (kind !== undefined) v.str(s, kind, a);
    });
  });
  v.list(value, "tours", "(root)", (t, at) => {
    const id = v.id(t, at);
    v.str(t, "title", id);
    v.str(t, "one_line", id);
    v.strList(t, "steps", id);
  });
  v.list(value, "scenes", "(root)", (s, at) => {
    const id = v.id(s, at);
    v.str(s, "title", id);
  });
  v.list(value, "merges", "(root)", (m, at) => {
    const id = v.str(m, "canonical", at) ?? at;
    const sub = readGraph({
      format: FORMAT, version: FORMAT_VERSION, sources: [], edges: m.edges, concepts: m.members,
      problems: m.problems, lessons: m.lessons, tours: m.tours, scenes: [], merges: [],
    });
    if (!sub.ok) for (const f of sub.faults) v.fail(`merge ${id}`, f.message);
    if (!Array.isArray(m.placedAfter) || !m.placedAfter.every((x) => x === null || typeof x === "string"))
      v.fail(`merge ${id}`, `"placedAfter" must be a list of ids or nulls`);
    v.list(m, "pairs", id, (p, a) => {
      v.str(p, "a", a);
      v.str(p, "b", a);
      v.asserter(p, "assertedBy", a);
    });
  });
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: value as unknown as Graph };
}

type Obj = Record<string, unknown>;

function isObject(x: unknown): x is Obj {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

class Shape {
  constructor(private readonly faults: Fault[]) {}

  fail(id: string, message: string): void {
    this.faults.push({ code: "bad-shape", id, message: `${id}: ${message}` });
  }

  id(o: Obj, at: string): string {
    return this.str(o, "id", at) ?? at;
  }

  str(o: Obj, key: string, at: string, optional = false): string | undefined {
    const x = o[key];
    if (x === undefined && optional) return undefined;
    if (typeof x !== "string") {
      this.fail(at, `"${key}" must be a string`);
      return undefined;
    }
    return x;
  }

  num(o: Obj, key: string, at: string, optional = false): void {
    const x = o[key];
    if (x === undefined && optional) return;
    if (typeof x !== "number") this.fail(at, `"${key}" must be a number`);
  }

  bool(o: Obj, key: string, at: string, optional = false): void {
    const x = o[key];
    if (x === undefined && optional) return;
    if (typeof x !== "boolean") this.fail(at, `"${key}" must be true or false`);
  }

  oneOf<T extends string>(o: Obj, key: string, at: string, allowed: readonly T[]): T | undefined {
    const x = o[key];
    if (typeof x === "string" && (allowed as readonly string[]).includes(x)) return x as T;
    this.fail(at, `"${key}" is ${JSON.stringify(x)}; allowed: ${allowed.join(", ")}`);
    return undefined;
  }

  strList(o: Obj, key: string, at: string, optional = false): void {
    const x = o[key];
    if (x === undefined && optional) return;
    if (!Array.isArray(x) || !x.every((s) => typeof s === "string")) this.fail(at, `"${key}" must be a list of strings`);
  }

  list(o: Obj, key: string, at: string, each: (item: Obj, at: string) => void): void {
    const x = o[key];
    if (!Array.isArray(x)) {
      this.fail(at, `"${key}" must be a list`);
      return;
    }
    x.forEach((item, i) => {
      const where = `${at === "(root)" ? "" : `${at} `}${key}[${i}]`;
      if (isObject(item)) each(item, where);
      else this.fail(where, "must be an object");
    });
  }

  span(o: Obj, at: string): void {
    this.str(o, "source", at);
    this.str(o, "chapter", at, true);
    this.str(o, "section", at, true);
    const p = o.pages;
    if (p === undefined) return;
    if (!isObject(p)) this.fail(at, `"pages" must be an object`);
    else {
      this.num(p, "from", at);
      this.num(p, "to", at);
    }
  }

  optSpan(o: Obj, key: string, at: string): void {
    const s = o[key];
    if (s === undefined) return;
    if (isObject(s)) this.span(s, at);
    else this.fail(at, `"${key}" must be a span object`);
  }

  asserters(o: Obj, key: string, at: string): void {
    const xs = o[key];
    if (!Array.isArray(xs) || xs.length === 0) {
      this.fail(at, `"${key}" must be a non-empty list of asserters`);
      return;
    }
    xs.forEach((_, i) => this.asserter(xs as unknown as Obj, String(i), `${at} ${key}[${i}]`));
  }

  asserter(o: Obj, key: string, at: string): void {
    const a = o[key];
    if (!isObject(a)) {
      this.fail(at, `"${key}" must be an object`);
      return;
    }
    this.oneOf(a, "by", at, ASSERTER_KINDS);
    this.str(a, "id", at);
  }

  edge(e: Obj, at: string): void {
    this.str(e, "from", at);
    this.str(e, "to", at);
    this.oneOf(e, "kind", at, EDGE_KINDS);
    this.str(e, "label", at, true);
    this.num(e, "weight", at, true);
    this.asserters(e, "assertedBy", at);
  }

  blocks(o: Obj, key: string, at: string): void {
    this.list(o, key, at, (b, a) => this.block(b, a));
  }

  block(b: Obj, at: string): void {
    const kind = this.oneOf(b, "kind", at, BLOCK_KINDS);
    switch (kind) {
      case "text":
        this.str(b, "text", at);
        break;
      case "list":
        this.strList(b, "items", at);
        break;
      case "steps":
        this.strList(b, "steps", at);
        break;
      case "table":
        this.strList(b, "header", at);
        if (!Array.isArray(b.rows) || !b.rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string")))
          this.fail(at, `"rows" must be a list of lists of strings`);
        break;
      case "math":
        this.str(b, "latex", at);
        this.bool(b, "display", at, true);
        break;
      case "quote":
        this.str(b, "text", at);
        this.str(b, "by", at, true);
        this.optSpan(b, "span", at);
        break;
      case "scene":
        this.str(b, "scene", at);
        this.str(b, "caption", at, true);
        break;
      case "figure":
        this.str(b, "file", at);
        this.str(b, "alt", at);
        this.str(b, "caption", at, true);
        this.str(b, "number", at, true);
        break;
      case undefined:
        break;
    }
  }

  problem(p: Obj, at: string): void {
    const id = this.id(p, at);
    this.blocks(p, "statement", id);
    this.strList(p, "concepts", id);
    this.num(p, "difficulty", id);
    if (!Array.isArray(p.hints)) this.fail(id, `"hints" must be a list`);
    else p.hints.forEach((h, i) => {
      if (Array.isArray(h)) this.blocks({ h }, "h", `${id} hint ${i + 1}`);
      else this.fail(id, `hint ${i + 1} must be a list of blocks`);
    });
    this.blocks(p, "solution", id);
    this.optSpan(p, "span", id);
    this.bool(p, "redistributable", id, true);
    const local = p.local;
    if (local !== undefined) {
      if (!isObject(local)) this.fail(id, `"local" must be an object`);
      else {
        for (const k of ["set", "key", "file"]) this.str(local, k, id);
        this.num(local, "line", id);
        this.str(local, "heading", id, true);
      }
    }
    const item = p.item;
    if (item !== undefined) {
      if (!isObject(item)) this.fail(id, `"item" must be an object`);
      else {
        for (const k of ["ref", "label", "where"]) this.str(item, k, id);
        this.oneOf(item, "kind", id, BOOK_ITEM_KINDS);
        this.bool(item, "added", id, true);
        this.bool(item, "figure", id, true);
        const context = item.context;
        if (context !== undefined) {
          if (!isObject(context)) this.fail(id, `"item.context" must be an object`);
          else for (const k of ["label", "text"]) this.str(context, k, id);
        }
      }
    }
    const a = p.answer;
    if (!isObject(a)) {
      this.fail(id, `"answer" must be an object`);
      return;
    }
    const kind = this.oneOf(a, "kind", id, ANSWER_KINDS);
    const check = a.check;
    if (!isObject(check)) {
      this.fail(id, `"answer.check" must be an object`);
      return;
    }
    switch (kind) {
      case "expr":
        this.str(a, "value", id);
        this.oneOf(check, "method", id, ["symbolic-equal", "numeric-sample"]);
        this.strList(check, "variables", id, true);
        break;
      case "number":
        this.num(a, "value", id);
        this.oneOf(check, "method", id, ["tolerance"]);
        this.num(check, "absolute", id, true);
        this.num(check, "relative", id, true);
        break;
      case "choice":
        this.strList(a, "value", id);
        this.list(a, "options", id, (o, oa) => {
          this.str(o, "id", oa);
          this.blocks(o, "blocks", oa);
        });
        this.oneOf(check, "method", id, ["exact-set"]);
        break;
      case "proof":
      case "free":
        if (kind === "proof") this.blocks(a, "value", id);
        else this.str(a, "value", id);
        this.oneOf(check, "method", id, ["person", "rubric"]);
        this.strList(check, "rubric", id, true);
        break;
      case undefined:
        break;
    }
  }
}
