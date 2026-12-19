/** paj/explainer: the lara-explainer document an agent writes, its check, and the scene it plays as. */
export {
  EXPLAINER_FORMAT, EXPLAINER_LIMITS, EXPLAINER_VERSION, explainerText, formatSpec, issueLines, parseExplainer, SCENE_ABOUT, SCENE_EXAMPLES, SCENE_KINDS, SCENE_SCHEMAS,
  sentencesOfSay, validateExplainer,
} from "./document.ts";
export type { ExplainerDoc, ExplainerResult, ExplainerScene, ExplainerStep, SceneKind } from "./document.ts";
export { angleOf, buildStep, explainerScene, explainerSteps, STEP_TITLE_CHARS, stepSentences, stepTitle } from "./render.ts";
export type { ExplainIssue } from "../explain/check.ts";
