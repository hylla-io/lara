import { describe, expect, test } from "bun:test";
import { afterDelete } from "./page-delete.ts";

const p = (id: string, updated: number) => ({ id, updated, created: updated });
const all = () => true;

describe("afterDelete", () => {
  test("the last page of all: a fresh page, opened", () => {
    expect(afterDelete("a", [p("a", 1)], "a", all)).toEqual({ kind: "fresh", open: true });
  });
  test("the last page of its project, while another project has pages: still a fresh page there", () => {
    const inX = (id: string) => id === "a";
    expect(afterDelete("a", [p("a", 1), p("b", 5)], "a", inX)).toEqual({ kind: "fresh", open: true });
  });
  test("the last page of a project not shown: a fresh one is made, the page shown stays", () => {
    const inX = (id: string) => id === "a";
    expect(afterDelete("a", [p("a", 1), p("b", 5)], "b", inX)).toEqual({ kind: "fresh", open: false });
  });
  test("the page shown, with others in its project: the most recent other opens", () => {
    expect(afterDelete("a", [p("a", 9), p("b", 2), p("c", 7)], "a", all)).toEqual({ kind: "open", id: "c" });
  });
  test("a page not shown, with others left: nothing opens", () => {
    expect(afterDelete("b", [p("a", 9), p("b", 2)], "a", all)).toEqual({ kind: "stay" });
  });
  test("the next page is from the same project, not a more recent one elsewhere", () => {
    const inX = (id: string) => id !== "z";
    expect(afterDelete("a", [p("a", 9), p("b", 2), p("z", 99)], "a", inX)).toEqual({ kind: "open", id: "b" });
  });
});
