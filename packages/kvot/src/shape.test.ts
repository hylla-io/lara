import { describe, expect, test } from "bun:test";
import { withDoubt } from "./doubt.ts";
import { equalShape } from "./shape.ts";
import { must } from "./testing.ts";

describe("equalShape", () => {
  const same: [string, string][] = [
    ["{x}^2", "x^2"],
    ["x^{2}", "x^2"],
    ["x\\,y", "xy"],
    ["a \\quad + b", "a+b"],
    ["{a+b}", "a+b"],
    ["{{x}}", "x"],
    ["\\frac{a}{b}", "\\frac a b"],
    ["\\leq", "\\le"],
  ];
  for (const [a, b] of same) test(a + " has the shape of " + b, () => expect(equalShape(must(a), must(b))).toBe(true));

  const different: [string, string][] = [
    ["x+y", "x-y"],
    ["x^2", "x_2"],
    ["\\frac{a}{b}", "\\tfrac{a}{b}"],
    ["(a)", "\\left(a\\right)"],
    ["a b", "ab c"],
    ["\\sqrt{x}", "\\sqrt[2]{x}"],
  ];
  for (const [a, b] of different) test(a + " differs from " + b, () => expect(equalShape(must(a), must(b))).toBe(false));

  test("doubt marks and ids do not count", () => {
    const a = must("x + 1");
    const b = must("  x+1");
    const x = b.items[0];
    if (!x) throw new Error("no x");
    expect(equalShape(a, { ...b, id: "other", items: [withDoubt(x, { doubt: 0.9 }), ...b.items.slice(1)] })).toBe(true);
  });
});
