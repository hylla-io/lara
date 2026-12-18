/**
 * The explainer player's choices as plain data: the dark stage it always plays on, and the narrator
 * it mounts with. The narrator is paj's own chain: a scene's prepared audio (made by voice models
 * through an API), else silent captions on the clock with a visible note. The browser's own speech
 * is never used: the developer decided narration comes from voice models, and paj keeps that speech
 * opt-in, so this page never opts in. The player starts sound only inside its Play button's click.
 */
import { type AudioElementLike, type ColorSchemeChoice, createAutoNarrator, type Narrator, type SpeechSynthesisLike, type Theme, themes } from "@hylla-io/paj";

/** The stage is dark in both light and dark pages, as the design's explainer is; a colour theme is not a view. */
export function stageOptions(): { readonly theme: Theme; readonly colorScheme: ColorSchemeChoice } {
  return { theme: themes.stage, colorScheme: "dark" };
}

/** What this page can sound with; tests pass fakes, the page passes what the browser has. */
export interface SoundEnv {
  readonly synth?: SpeechSynthesisLike;
  readonly makeAudio?: () => AudioElementLike;
  readonly makeUtterance?: (text: string) => SpeechSynthesisUtterance;
}

/**
 * The silent clip that unlocks sound in the first tap, served from the page's own origin (site/silence.wav holds
 * paj's SILENT_WAV_BYTES), because the server's Content-Security-Policy allows media only from 'self': paj's
 * default data: clip would be refused, and sound would never unlock on the iPad.
 */
export const UNLOCK_SRC = "/silence.wav";

/** paj's narrator chain for this page: prepared audio, else silent captions; the browser's speech is not asked for. */
export function pageNarrator(env: SoundEnv): Narrator {
  return createAutoNarrator({
    unlockSrc: UNLOCK_SRC,
    browserSpeech: false,
    ...(env.synth ? { synth: env.synth } : {}),
    ...(env.makeAudio ? { makeAudio: env.makeAudio } : {}),
    ...(env.makeUtterance ? { makeUtterance: env.makeUtterance } : {}),
  });
}
