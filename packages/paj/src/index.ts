/**
 * paj: explainer animations where a scene is a pure function of time.
 * scene.draw(pen, p) with p in 0..1 draws one frame as data; scrubbing, stills
 * and playback all call it.
 */
export * from "./time.ts";
export * from "./vec.ts";
export type * from "./shapes.ts";
export { createPen, DEFAULT_COLUMN, MIN_VISIBLE, themeEase } from "./pen.ts";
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
export * from "./theme.ts";
export {
  audioSeconds,
  countWords,
  DEFAULT_STAGE,
  defaultView,
  narrationOf,
  narrationTimeline,
  PAD_SECONDS,
  render,
  renderStill,
  sceneDuration,
  sceneTimeline,
  readOf,
  sentencesOf,
  sentenceWords,
  spokenOf,
  SILENT_SCENE_SECONDS,
  usableAudio,
  voiceMarks,
  withVoiceTiming,
  WORDS_PER_SECOND,
} from "./scene.ts";
export type {
  DurationOptions,
  DurationRule,
  Narration,
  NarrationAudio,
  NarrationInput,
  RenderOptions,
  Scene,
  Stage,
  Timeline,
  VoiceMark,
  VoiceTiming,
  VoiceTimingOptions,
} from "./scene.ts";
export {
  createAudioNarrator,
  createAutoNarrator,
  createSpeechNarrator,
  hasAudioElement,
  hasSpeechSynthesis,
  isAutoplayRefusal,
  SILENT_WAV,
  SILENT_WAV_BYTES,
  silentNarrator,
} from "./narrator.ts";
export type {
  AudioElementLike,
  AudioNarrator,
  AudioNarratorOptions,
  AutoNarratorOptions,
  Narrator,
  SpeakRequest,
  SpeechHandle,
  SpeechNarrator,
  SpeechNarratorOptions,
  SpeechSynthesisLike,
  TrackHandle,
  TrackRequest,
  VoiceFailure,
} from "./narrator.ts";
export { NarrationMismatchError, withNarration, withNarrationParts } from "./voiced.ts";
export type { NarratedClipInput, NarrationResult, WithNarrationOptions } from "./voiced.ts";
export { createPlayer, quantizeSeconds } from "./player.ts";
export type { Player, PlayerOptions, PlayerView, SeekOptions, VoiceKind } from "./player.ts";
export { chipScrollLeft, keyAction, mountPlayer, NO_NARRATION_NOTE } from "./mount.ts";
export type { ColorSchemeChoice, FocusKind, FrameScheduler, KeyAction, MountedPlayer, MountOptions } from "./mount.ts";
export { MIN_TARGET_PX, playerStyles } from "./styles.ts";
export { cameraMapper, frame, lerpCamera, screenZoom, zoomPoint, zoomShape } from "./camera.ts";
export type { Camera, CameraFrameOptions, ScreenZoom } from "./camera.ts";
export { axes, drawFraction, graph, markAlong, plot, pointAlong, tickLabel, ticks } from "./graph.ts";
export type { AxesOptions, Curve, CurvePoint, GraphOptions, TravellerStyle } from "./graph.ts";
export { frameTimes, renderFrames, storyboard, STORYBOARD_LEAD } from "./export.ts";
export type { ExportOptions, RenderFramesOptions, StoryboardPanel } from "./export.ts";
export { demoScenes, unitCircleScene } from "./demo/unit-circle.ts";
