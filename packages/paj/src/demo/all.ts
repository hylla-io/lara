/** Every demo scene, math ones included; this entry loads kvot, the main entry does not. */
import { completingSquareScene } from "./completing-square.ts";
import { unitCircleScene } from "./unit-circle.ts";
import { explainDemoScenes } from "../explain/demos.ts";
import type { Scene } from "../scene.ts";

export { completingSquareScene, unitCircleScene };
export { explainDemoScenes, explainDemoSpecs } from "../explain/demos.ts";
/** The two hand-drawn demos, then the three explainers written as specs; new demos go at the end so indexes hold. */
export const demoScenes: readonly Scene[] = [unitCircleScene, completingSquareScene, ...explainDemoScenes];
