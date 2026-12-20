/**
 * The ink tools, their stroke style, and what an Apple Pencil tap asks for.
 */
import type { Tool } from "linje";
import type { PalmRule } from "linje/pen";

/** The tools. A pencil is the pen's tip (pen-profile.ts), never a tool of its own: one control for one thing. */
export type InkTool = "pen" | "eraser" | "select";
export const INK_TOOLS: readonly InkTool[] = ["pen", "eraser", "select"];

export interface ToolChoice {
  readonly current: InkTool;
  /** The tool used before the current one, for "switch-previous". */
  readonly previous: InkTool;
}

/** Ink follows the page's ink colour, so strokes stay readable in the dark theme. */
export const INK_COLOR = "currentColor";

export function styleFor(tool: InkTool): { tool: Tool; color: string; baseWidth: number } {
  switch (tool) {
    case "pen":
      return { tool: "pen", color: INK_COLOR, baseWidth: 2.6 };
    case "eraser":
      return { tool: "eraser", color: INK_COLOR, baseWidth: 16 };
    case "select":
      // The lasso is captured as a thin pen line; the page reads it as a path, never stores it.
      return { tool: "pen", color: INK_COLOR, baseWidth: 1 };
  }
}

export function choose(choice: ToolChoice, tool: InkTool): ToolChoice {
  return tool === choice.current ? choice : { current: tool, previous: choice.current };
}

/**
 * Which inputs draw. The Pencil always does. A finger draws only when the person turns
 * "finger draws" on; off, fingers are free for the undo and redo taps and a palm leaves no mark.
 */
export function palmRuleFor(options: { readonly fingerDraws: boolean }): Partial<PalmRule> {
  return { touch: options.fingerDraws ? "draw" : "ignore" };
}

/** The tool after a Pencil tap whose preferred action is `preferred`; unknown actions change nothing. */
export function afterPencilTap(choice: ToolChoice, preferred: string): ToolChoice {
  if (preferred === "switch-eraser") {
    return choose(choice, choice.current === "eraser" ? choice.previous : "eraser");
  }
  if (preferred === "switch-previous") return choose(choice, choice.previous);
  return choice;
}
