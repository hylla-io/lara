/**
 * paj: explainer animations where a scene is a pure function of time.
 * scene.draw(pen, p) with p in 0..1 draws one frame as data; scrubbing, stills
 * and playback all call it.
 */
export * from "./time.ts";
export * from "./vec.ts";
export type * from "./shapes.ts";
export { createPen, DEFAULT_COLUMN, MIN_VISIBLE } from "./pen.ts";
export type {
  ArcStyle,
  DotStyle,
  EquationColumn,
  FillStyle,
  LabelStyle,
  LineStyle,
  Pen,
  PenOptions,
  PathStyle,
  RightAngleStyle,
  StrokeStyle,
  TextStyle,
} from "./pen.ts";
export { arcPathData, MATH_FONT, shapeToNode } from "./svg-node.ts";
export type { SvgNode } from "./svg-node.ts";
export { escapeXml, shapesToSvg, svgDocument } from "./svg-string.ts";
export type { SvgDocumentOptions } from "./svg-string.ts";
export { createSvgDomRenderer, SVG_NS } from "./svg-dom.ts";
export type { SvgDomRenderer, SvgDomRendererOptions } from "./svg-dom.ts";
export * from "./palette.ts";
export {
  countWords,
  DEFAULT_STAGE,
  defaultView,
  narrationTimeline,
  PAD_SECONDS,
  render,
  renderStill,
  sceneDuration,
  sceneTimeline,
  sentenceWords,
  SILENT_SCENE_SECONDS,
  WORDS_PER_SECOND,
} from "./scene.ts";
export type { DurationOptions, DurationRule, RenderOptions, Scene, Stage, Timeline } from "./scene.ts";
export { createSpeechNarrator, hasSpeechSynthesis, silentNarrator } from "./narrator.ts";
export type { Narrator, SpeakRequest, SpeechHandle, SpeechNarrator, SpeechNarratorOptions, SpeechSynthesisLike } from "./narrator.ts";
export { createPlayer } from "./player.ts";
export type { Player, PlayerOptions, PlayerView, SeekOptions } from "./player.ts";
export { keyAction, mountPlayer } from "./mount.ts";
export type { FocusKind, FrameScheduler, KeyAction, MountedPlayer, MountOptions } from "./mount.ts";
export { MIN_TARGET_PX, playerStyles } from "./styles.ts";
export { cameraMapper, frame, lerpCamera, screenZoom, zoomPoint, zoomShape } from "./camera.ts";
export type { Camera, CameraFrameOptions, ScreenZoom } from "./camera.ts";
export { axes, drawFraction, graph, markAlong, plot, pointAlong, tickLabel, ticks } from "./graph.ts";
export type { AxesOptions, Curve, CurvePoint, GraphOptions, TravellerStyle } from "./graph.ts";
export { frameTimes, renderFrames, storyboard, STORYBOARD_LEAD } from "./export.ts";
export type { ExportOptions, RenderFramesOptions, StoryboardPanel } from "./export.ts";
export { demoScenes, unitCircleScene } from "./demo/unit-circle.ts";
