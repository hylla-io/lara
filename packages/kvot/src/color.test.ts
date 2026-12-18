import { describe, expect, test } from "bun:test";
import { cssColor } from "./color.ts";

describe("cssColor", () => {
  test("a base name, a hex colour, and mixes with white or another colour", () => {
    expect(cssColor("red")).toBe("#ff0000");
    expect(cssColor("#A0B0C0")).toBe("#a0b0c0");
    expect(cssColor("blue!50")).toBe("#8080ff");
    expect(cssColor("red!50!blue")).toBe("#800080");
  });
  test("an unknown name or a bad percentage gives no colour", () => {
    expect(cssColor("mauve")).toBeUndefined();
    expect(cssColor("red!150")).toBeUndefined();
  });
});
