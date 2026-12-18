/**
 * The ink tools, their stroke style, and what an Apple Pencil tap asks for.
 */
import type { Tool } from "linje";

export type InkTool = "pen" | "pencil" | "eraser";
export const INK_TOOLS: readonly InkTool[] = ["pen", "pencil", "eraser"];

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
    case "pencil":
      return { tool: "pencil", color: INK_COLOR, baseWidth: 3 };
    case "eraser":
      return { tool: "eraser", color: INK_COLOR, baseWidth: 16 };
  }
}

export function choose(choice: ToolChoice, tool: InkTool): ToolChoice {
  return tool === choice.current ? choice : { current: tool, previous: choice.current };
}

/** The tool after a Pencil tap whose preferred action is `preferred`; unknown actions change nothing. */
export function afterPencilTap(choice: ToolChoice, preferred: string): ToolChoice {
  if (preferred === "switch-eraser") {
    return choose(choice, choice.current === "eraser" ? choice.previous : "eraser");
  }
  if (preferred === "switch-previous") return choose(choice, choice.previous);
  return choice;
}
