/**
 * A small JSON Schema checker, written apart from spec.ts, for the test that the schema and the
 * reader agree: it knows only the keywords toJsonSchema writes, and refuses any other.
 */
const KNOWN = new Set(["type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "minLength", "maxLength", "pattern", "minimum", "maximum", "enum", "anyOf", "description"]);

export function schemaAccepts(schema: Record<string, unknown>, v: unknown): boolean {
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error("unknown keyword " + k);
  if (schema.anyOf !== undefined) return (schema.anyOf as Record<string, unknown>[]).some((s) => schemaAccepts(s, v));
  const type = schema.type as string | undefined;
  if (schema.enum !== undefined && !(schema.enum as unknown[]).includes(v)) return false;
  switch (type) {
    case "null":
      return v === null;
    case "boolean":
      return typeof v === "boolean";
    case "string": {
      if (typeof v !== "string") return false;
      if (typeof schema.minLength === "number" && v.length < schema.minLength) return false;
      if (typeof schema.maxLength === "number" && v.length > schema.maxLength) return false;
      if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(v)) return false;
      return true;
    }
    case "number":
    case "integer": {
      if (typeof v !== "number" || !Number.isFinite(v)) return false;
      if (type === "integer" && !Number.isInteger(v)) return false;
      if (typeof schema.minimum === "number" && v < schema.minimum) return false;
      if (typeof schema.maximum === "number" && v > schema.maximum) return false;
      return true;
    }
    case "array": {
      if (!Array.isArray(v)) return false;
      if (typeof schema.minItems === "number" && v.length < schema.minItems) return false;
      if (typeof schema.maxItems === "number" && v.length > schema.maxItems) return false;
      return v.every((x) => schemaAccepts(schema.items as Record<string, unknown>, x));
    }
    case "object": {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
      const o = v as Record<string, unknown>;
      const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
      for (const k of (schema.required ?? []) as string[]) if (!(k in o)) return false;
      for (const [k, x] of Object.entries(o)) {
        const sub = props[k];
        if (sub === undefined) {
          if (schema.additionalProperties === false) return false;
          continue;
        }
        if (!schemaAccepts(sub, x)) return false;
      }
      return true;
    }
    default:
      throw new Error("a schema without a type");
  }
}
