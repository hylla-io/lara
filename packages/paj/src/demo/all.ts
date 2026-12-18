/** Every demo scene, math ones included; this entry loads kvot, the main entry does not. */
import { completingSquareScene } from "./completing-square.ts";
import { unitCircleScene } from "./unit-circle.ts";
import { explainDemoScenes, explainDemoScenesFor } from "../explain/demos.ts";
import type { FrameKind } from "../explain/kit.ts";
import type { Scene } from "../scene.ts";

export { completingSquareScene, unitCircleScene };
export { explainDemoScenes, explainDemoScenesFor, explainDemoSpecs } from "../explain/demos.ts";
export type { FrameKind } from "../explain/kit.ts";
/** The two hand-drawn demos, then the three explainers written as specs; new demos go at the end so indexes hold. */
export const demoScenes: readonly Scene[] = [unitCircleScene, completingSquareScene, ...explainDemoScenes];

/**
 * The same demos laid out for a frame. The two hand-drawn ones are fixed wide drawings and stay wide; the explainers
 * are made again for a compact frame, with larger labels and fewer ticks, so they read on a phone.
 */
export function demoScenesFor(frame: FrameKind): readonly Scene[] {
  return frame === "wide" ? demoScenes : [unitCircleScene, completingSquareScene, ...explainDemoScenesFor(frame)];
}
