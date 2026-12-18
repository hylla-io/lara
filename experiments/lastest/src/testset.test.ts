import { describe, expect, test } from "bun:test";
import { memoryFiles, truthOf } from "./testing.ts";
import { checkTruth, loadTestSet, TestSetError } from "./testset.ts";

const png = new Uint8Array([137, 80, 78, 71]);
const good = truthOf("own-page-01", [
  { kind: "text", text: "Solve for x" },
  { kind: "math", latex: "x^2 = 4" },
]);

async function problemsOf(files: Record<string, string | Uint8Array>): Promise<readonly string[]> {
  try {
    await loadTestSet({ folder: "/set", files: memoryFiles({ "/set": files }) });
  } catch (error) {
    if (error instanceof TestSetError) return error.problems;
    throw error;
  }
  return [];
}

describe("loadTestSet", () => {
  test("loads an image with its truth", async () => {
    const items = await loadTestSet({
      folder: "/set",
      files: memoryFiles({ "/set": { "own-page-01.png": png, "own-page-01.truth.json": JSON.stringify(good), ".DS_Store": "x" } }),
    });
    expect(items).toHaveLength(1);
    expect(items[0]!.image.mediaType).toBe("image/png");
    expect(items[0]!.truth.lines).toHaveLength(2);
  });

  test("refuses an image with no truth", async () => {
    expect(await problemsOf({ "a.png": png })).toEqual(["a.png: has no truth file a.truth.json"]);
  });

  test("refuses a truth with no image", async () => {
    expect(await problemsOf({ "a.truth.json": JSON.stringify(truthOf("a", [{ kind: "text", text: "x" }])) })).toEqual([
      "a.truth.json: has no image",
    ]);
  });

  test("refuses a public item with an unknown licence", async () => {
    const t = { ...truthOf("pub-1", [{ kind: "text", text: "x" }], "public"), licence: "all-rights-reserved" };
    const problems = await problemsOf({ "pub-1.jpg": png, "pub-1.truth.json": JSON.stringify(t) });
    expect(problems).toEqual(['pub-1.truth.json: licence "all-rights-reserved" is not known for a public item']);
  });

  test("refuses an id that differs from the file name", async () => {
    const problems = await problemsOf({ "b.png": png, "b.truth.json": JSON.stringify(good) });
    expect(problems[0]).toContain('id must equal the file name, "b"');
  });

  test("a problem never quotes the truth", async () => {
    const secret = truthOf("c", [{ kind: "text", text: "the secret answer" }, { kind: "math" }]);
    const problems = await problemsOf({ "c.png": png, "c.truth.json": JSON.stringify(secret) });
    expect(problems.join(" ")).not.toContain("secret");
  });
});

describe("checkTruth", () => {
  test("names each wrong field", () => {
    expect(checkTruth({ id: "x", source: "own-page", licence: "own", lines: [{ kind: "math", text: "a" }], extra: 1 }, { name: "x" })).toEqual([
      'x: unknown field "extra"',
      "x: lines[0]: a math line needs latex",
      "x: lines[0]: a math line has no text",
    ]);
    expect(checkTruth({ id: "x", source: "own-page", licence: "own", lines: [{ kind: "math", latex: "a", label: "2." }, { kind: "text", text: "b", label: " " }] }, { name: "x" })).toEqual([
      "x: lines[1]: a label is text",
    ]);
    expect(checkTruth({ id: "x", source: "own-sheet", licence: "CC0-1.0", lines: [] }, { name: "x" })).toEqual([
      'x: an own item has licence "own"',
      "x: lines must be a non-empty list",
    ]);
  });
});
