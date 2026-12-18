/** The faint ruling of the paper, a setting kept in local storage. */
export const RULINGS = ["none", "lines", "grid", "dots"] as const;
export type Ruling = (typeof RULINGS)[number];
export const RULING_KEY = "lara-ruling";

export function parseRuling(value: string | null): Ruling {
  return (RULINGS as readonly string[]).includes(value ?? "") ? (value as Ruling) : "lines";
}

/** How tall the paper is: the ink's lowest point plus a screen of room, never less than two screens. */
export function paperHeight(options: { readonly inkBottom: number; readonly viewport: number }): number {
  return Math.ceil(Math.max(options.inkBottom + options.viewport, options.viewport * 2));
}
