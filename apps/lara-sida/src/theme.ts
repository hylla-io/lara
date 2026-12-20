/**
 * Light and dark: the system's unless the person chose one in Settings, kept in localStorage.
 * No imports, so theme-boot.ts stays a few hundred bytes.
 */
export type ThemeChoice = "system" | "light" | "dark";
export const THEME_KEY = "lara-theme";
export const THEMES: readonly ThemeChoice[] = ["system", "light", "dark"];
export const parseTheme = (v: string | null | undefined): ThemeChoice => (v === "light" || v === "dark" ? v : "system");

export function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // A private window keeps nothing; the choice holds for this page only.
  }
}

/** The page's ground (lara.css --bg), light and dark: the browser's bar wears it (meta theme-color, the web app manifest). */
export const THEME_COLORS = { light: "#faf9f6", dark: "#111214" } as const;

/**
 * What each theme-color meta says: the one for a light system shows the light ground and the one
 * for a dark system the dark ground, unless a choice in Settings holds both to its own.
 */
export function themeColors(choice: ThemeChoice): { light: string; dark: string } {
  return choice === "system" ? { ...THEME_COLORS } : { light: THEME_COLORS[choice], dark: THEME_COLORS[choice] };
}

/** Sets data-theme on <html> from the stored choice; no attribute means "follow the system". The theme-color metas follow. */
export function applyTheme(choice: ThemeChoice = parseTheme(stored(THEME_KEY))): void {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  const colors = themeColors(choice);
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][media]')) {
    meta.content = meta.media.includes("dark") ? colors.dark : colors.light;
  }
}

export const themeChoice = (): ThemeChoice => parseTheme(stored(THEME_KEY));

export function setTheme(choice: ThemeChoice): void {
  store(THEME_KEY, choice === "system" ? null : choice);
  applyTheme(choice);
}

