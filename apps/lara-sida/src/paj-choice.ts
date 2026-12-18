/**
 * The animation page's choices as plain data: which of paj's themes it shows (following the
 * colour scheme by default) and the narrator it mounts the player with. The narrator is paj's
 * own chain: a scene's prepared audio (made by voice models through an API), else silent captions
 * on the clock with a visible note. The browser's own speech is never used: the developer decided
 * narration comes from voice models, and paj keeps that speech opt-in, so this page never opts in.
 * The player starts sound only inside its Play button's click, never by itself.
 */
import {
  type AudioElementLike, type ColorSchemeChoice, createAutoNarrator, DEFAULT_THEMES, type Narrator, type SpeechSynthesisLike, type Theme, type ThemePair, themes,
} from "@hylla-io/paj";

export const THEME_KEY = "lara-paj-theme";
export const THEME_CHOICES = ["system", "paper", "stage", "chalk"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export const THEME_NAMES: Readonly<Record<ThemeChoice, string>> = {
  system: "Follow the colour scheme",
  paper: "Paper (light)",
  stage: "Stage (dark)",
  chalk: "Chalk (dark)",
};

export function parseThemeChoice(value: string | null): ThemeChoice {
  return (THEME_CHOICES as readonly (string | null)[]).includes(value) ? (value as ThemeChoice) : "system";
}

/** The theme options for paj's mountPlayer: the light and dark pair that follows the scheme, or one fixed theme. */
export function themeOptions(choice: ThemeChoice): { readonly theme: Theme | ThemePair; readonly colorScheme: ColorSchemeChoice } {
  if (choice === "system") return { theme: DEFAULT_THEMES, colorScheme: "system" };
  const t = themes[choice];
  return { theme: t, colorScheme: t.scheme };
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
