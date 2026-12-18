import { expect, test } from "bun:test";
import { paper } from "./palette.ts";
import { createPen } from "./pen.ts";
import type { Shape } from "./shapes.ts";
import { shapeToNode } from "./svg-node.ts";
import { mapper } from "./vec.ts";

const text = (opacity: number, fontStyle?: "normal"): Shape => ({
  kind: "text", key: "t" + opacity, role: "math", at: [1, 2], text: "2", tex: null, color: "#000", opacity, size: 20, anchor: "middle",
  ...(fontStyle ? { fontStyle } : {}),
});

test("pen.add takes ready shape records as they are and drops hidden ones", () => {
  const pen = createPen({ map: mapper({ origin: [0, 0], scale: 1 }), palette: paper });
  pen.add([text(1), text(0)]);
  pen.dot([0, 0]);
  expect(pen.shapes().map((s) => s.key)).toEqual(["t1", "dot1"]);
});

test("text is italic unless its record says normal", () => {
  expect(shapeToNode(text(1)).attrs["font-style"]).toBe("italic");
  expect(shapeToNode(text(1, "normal")).attrs["font-style"]).toBe("normal");
  expect(shapeToNode(text(1)).attrs["class"]).toBe("paj-math");
});
