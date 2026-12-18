/**
 * A scene as files: every frame as an SVG string for a video or a poster, and a storyboard of stills, one at the
 * end of each narration sentence. Both call the scene's own draw, so they match playback.
 */
import { render, sceneDuration, sceneTimeline, sentencesOf, type Scene, type Stage } from "./scene.ts";
import { stageTheme, type Theme } from "./theme.ts";
import { svgDocument } from "./svg-string.ts";

export interface ExportOptions {
  readonly width: number;
  readonly height: number;
  readonly theme?: Theme;
  /** @deprecated The old name of theme. */
  readonly palette?: Theme;
  readonly reducedMotion?: boolean;
  /** Speech rate, which sets the scene's length. */
  readonly rate?: number;
}

export interface RenderFramesOptions extends ExportOptions {
  /** Frames per second; must be above 0. */
  readonly fps: number;
}

/** The progress of each frame: one every 1 / fps seconds from 0, then the final frame at 1. */
export function frameTimes(duration: number, fps: number): number[] {
  if (!(fps > 0) || !Number.isFinite(fps) || !(duration > 0)) return [1];
  const n = Math.ceil(duration * fps - 1e-9);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(i / (duration * fps));
  out.push(1);
  return out;
}

const still = (scene: Scene, p: number, options: ExportOptions, description?: string): string => {
  const stage: Stage = { width: options.width, height: options.height };
  const theme = options.theme ?? options.palette ?? stageTheme;
  const shapes = render(scene, p, { stage, theme, reducedMotion: options.reducedMotion ?? false });
  const text = description ?? scene.description;
  return svgDocument(shapes, {
    width: stage.width,
    height: stage.height,
    background: theme.background,
    title: scene.title,
    ...(text === undefined ? {} : { description: text }),
  });
};

/** Every frame of the scene as a standalone SVG string, in order. */
export function* renderFrames(scene: Scene, options: RenderFramesOptions): Generator<string, void, undefined> {
  const duration = sceneDuration(scene, options.rate === undefined ? {} : { rate: options.rate });
  for (const p of frameTimes(duration, options.fps)) yield still(scene, p, options);
}

export interface StoryboardPanel {
  /** The sentence this panel closes, or -1 for a scene without narration. */
  readonly sentence: number;
  readonly text: string;
  /** The progress the still is drawn at. */
  readonly p: number;
  /** The still, with the sentence as its description. */
  readonly svg: string;
}

/** How far before a sentence's end its still is taken, so it shows that sentence's picture, not the next one's start. */
export const STORYBOARD_LEAD = 1e-6;

/** One still at the end of each narration sentence; a scene without narration gives its final frame. */
export function storyboard(scene: Scene, options: ExportOptions): StoryboardPanel[] {
  const sentences = sentencesOf(scene.narration);
  if (sentences.length === 0) return [{ sentence: -1, text: "", p: 1, svg: still(scene, 1, options) }];
  const timeline = sceneTimeline(scene);
  return sentences.map((text, i) => {
    const [start, end] = timeline.window(i);
    const p = i === sentences.length - 1 ? 1 : Math.max(start, end - STORYBOARD_LEAD);
    return { sentence: i, text, p, svg: still(scene, p, options, text) };
  });
}
