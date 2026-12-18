import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { HandError, TOOL_PRESETS, type ToolProfile } from "./form.ts";
import { findTool, resolveTool } from "./tool.ts";

const pencil = TOOL_PRESETS.pencil!;
const pen = TOOL_PRESETS.pen!;

describe("resolveTool", () => {
  test("a blunt lead draws wider than a sharp one", () => {
    const sharp = resolveTool({ profile: { ...pencil, leadSharpness: 1 }, size: 100 });
    const blunt = resolveTool({ profile: { ...pencil, leadSharpness: 0 }, size: 100 });
    expect(blunt.baseWidth).toBeGreaterThan(sharp.baseWidth);
    expect(blunt.profile.tiltWidening).toBeGreaterThan(sharp.profile.tiltWidening);
    expect(sharp.tool).toBe("pencil");
  });
  test("a dry pen is thinner, grainier and fainter", () => {
    const full = resolveTool({ profile: { ...pen, inkLevel: 1 }, size: 100 });
    const dry = resolveTool({ profile: { ...pen, inkLevel: 0.1 }, size: 100 });
    expect(dry.baseWidth).toBeLessThan(full.baseWidth);
    expect(dry.profile.grain).toBeGreaterThan(full.profile.grain);
    expect(dry.profile.pressureLightening).toBeGreaterThan(full.profile.pressureLightening);
  });
  test("hand angle becomes altitude, and width follows size", () => {
    const r = resolveTool({ profile: { ...pen, handAngle: 90 }, size: 10 });
    expect(r.altitude).toBeCloseTo(Math.PI / 2, 9);
    expect(resolveTool({ profile: pen, size: 20 }).baseWidth).toBeCloseTo(2 * r.baseWidth, 9);
  });
});

describe("findTool", () => {
  test("the hand's own tool wins over a preset of the same name", () => {
    const mine: ToolProfile = { ...pen, color: "#f00" };
    expect(findTool({ hand: { ...BUILTIN_HAND, tools: { pen: mine } } })).toBe(mine);
    expect(findTool({ hand: BUILTIN_HAND, tool: "pencil" })).toBe(pencil);
  });
  test("an unknown name is refused", () => {
    expect(() => findTool({ hand: BUILTIN_HAND, tool: "brush" })).toThrow(HandError);
  });
});
