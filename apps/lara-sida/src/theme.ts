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

/** Sets data-theme on <html> from the stored choice; no attribute means "follow the system". */
export function applyTheme(choice: ThemeChoice = parseTheme(stored(THEME_KEY))): void {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
}

export const themeChoice = (): ThemeChoice => parseTheme(stored(THEME_KEY));

export function setTheme(choice: ThemeChoice): void {
  store(THEME_KEY, choice === "system" ? null : choice);
  applyTheme(choice);
}

