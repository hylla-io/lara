import { describe, expect, test } from "bun:test";
import { figureName, figureOpenLabel, figurePath, FIGURES_CREDIT, holdsFigure } from "./course-data.ts";
import { isLocalRoute } from "./applet-api.ts";

const SRC = "/api/course/figure/openstax-calc1/0123456789abcdef/CNX_Calc_Figure_01_01_007.jpg";

describe("a book's figure on a page", () => {
  test("its picture is loaded only from the course's figure route", () => {
    expect(figurePath(SRC)).toBe(SRC);
    for (const bad of [null, undefined, "", "https://example.org/x.png", "/api/course/figure/a/0123456789abcdef/../x.png", "/api/course/figure/a/zz/x.png", "/api/blob/x", "/api/course/figure/a/0123456789abcdef/x.svg", "//host/api/course/figure/a/0123456789abcdef/x.png"])
      expect(figurePath(bad)).toBeNull();
  });
  test("its name, and the words of the button that opens it large", () => {
    expect([figureName({ number: "3" }), figureName({}), figureName({ number: " " })]).toEqual(["Figure 3", "Figure", "Figure"]);
    expect(figureOpenLabel({ alt: "A rising line.", number: "1.2" })).toBe("Enlarge figure 1.2: A rising line.");
    expect(figureOpenLabel({ alt: "" })).toBe("Enlarge figure");
    expect(FIGURES_CREDIT).toBe("Figures from the book.");
  });
  test("a statement with a figure block already holds its figure: no second note", () => {
    expect(holdsFigure([{ kind: "text", text: "Use the graph." }, { kind: "figure", src: null, alt: "x" }])).toBe(true);
    expect(holdsFigure([{ kind: "text", text: "Use Figure 2." }])).toBe(false);
  });
  test("inside the applet a figure needs the Mac: the page's local server never answers it, and the copy never holds it", () => {
    expect(isLocalRoute("GET", SRC)).toBe(false);
  });
});
