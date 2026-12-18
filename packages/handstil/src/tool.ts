/** From how the person holds the pen or pencil to linje's width model. */
import { HandError, type Hand, TOOL_PRESETS, type ToolProfile } from "./form.ts";
import { defaultProfiles, type Tool, type WidthProfile } from "./linje.ts";

export interface ResolvedTool {
  readonly tool: Tool;
  /** Stroke width at neutral pressure, in output units. */
  readonly baseWidth: number;
  readonly profile: WidthProfile;
  readonly color: string;
  /** Radians, for every sample. */
  readonly altitude: number;
  readonly azimuth: number;
  /** Multiplies each glyph pressure: 1 at neutral hand pressure. */
  readonly pressureGain: number;
}

/** The tool a reference names: the hand's own tools first, then the presets. */
export function findTool(options: { hand: Hand; tool?: string | ToolProfile }): ToolProfile {
  const ref = options.tool ?? options.hand.settings.tool;
  if (typeof ref !== "string") return ref;
  const found = options.hand.tools?.[ref] ?? TOOL_PRESETS[ref];
  if (!found) throw new HandError({ path: "settings.tool", problem: `no tool named "${ref.slice(0, 64)}"` });
  return found;
}

/**
 * Turns a tool profile into linje terms at a size. A dry pen gets thinner, fainter and grainier;
 * a blunt lead gets wider and widens more when tilted; a flat hand angle widens a pencil.
 */
export function resolveTool(options: { profile: ToolProfile; size: number }): ResolvedTool {
  const { profile, size } = options;
  const common = {
    color: profile.color,
    altitude: (profile.handAngle * Math.PI) / 180,
    azimuth: (profile.azimuth * Math.PI) / 180,
    pressureGain: 0.3 + 1.4 * profile.pressure,
  };
  if (profile.kind === "pen") {
    const dry = 1 - profile.inkLevel;
    const base = defaultProfiles.pen;
    return {
      ...common,
      tool: "pen",
      baseWidth: profile.width * size * (1 - 0.4 * dry),
      profile: {
        ...base,
        tiltWidening: 0.3,
        grain: base.grain + 0.35 * dry,
        grainFrequency: 0.9,
        pressureLightening: 0.6 * dry,
      },
    };
  }
  const blunt = 1 - profile.leadSharpness;
  const base = defaultProfiles.pencil;
  return {
    ...common,
    tool: "pencil",
    baseWidth: profile.width * size * (0.7 + 1.3 * blunt),
    profile: { ...base, tiltWidening: base.tiltWidening * (0.4 + 0.6 * blunt) },
  };
}
