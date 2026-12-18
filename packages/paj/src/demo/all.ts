/** Every demo scene, math ones included; this entry loads kvot, the main entry does not. */
import { completingSquareScene } from "./completing-square.ts";
import { unitCircleScene } from "./unit-circle.ts";
import type { Scene } from "../scene.ts";

export { completingSquareScene, unitCircleScene };
export const demoScenes: readonly Scene[] = [unitCircleScene, completingSquareScene];
