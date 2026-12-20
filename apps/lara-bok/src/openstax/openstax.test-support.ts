import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { convertBook, type BookStyle } from "./cnxml.ts";

export const FIXTURES = join(import.meta.dir, "..", "..", "fixtures", "openstax");

/** A fixture book converted. */
export function fixtureBook(name: "algebra" | "calculus", style: BookStyle) {
  const dir = join(FIXTURES, name);
  return convertBook({
    collection: readFileSync(join(dir, "collections", name + ".collection.xml"), "utf8"),
    module: (id) => {
      const p = join(dir, "modules", id, "index.cnxml");
      return existsSync(p) ? readFileSync(p, "utf8") : null;
    },
    style,
    preamble: ["Fixture"],
  });
}
