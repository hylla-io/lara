/**
 * Applies the stored light or dark choice before the first paint. Loaded as a plain, blocking
 * script in <head> (not a module), so a page chosen dark never flashes light.
 */
import { applyTheme } from "./theme.ts";

applyTheme();
