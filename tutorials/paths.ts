/** Where tutorials' files go: made media beside the Help page, narration clips in a cache git ignores. */
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "..");
export const MEDIA_DIR = join(ROOT, "apps", "lara-sida", "site", "help", "media");
export const CACHE_DIR = join(ROOT, "tutorials", ".cache");
