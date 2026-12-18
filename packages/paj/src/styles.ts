/** The player's styles as a string, scoped to .paj-player. No framework, no web fonts. */
import type { Palette } from "./palette.ts";

/** Smallest touch target, in CSS pixels. */
export const MIN_TARGET_PX = 44;

export function playerStyles(palette: Palette): string {
  const c = palette;
  return `
.paj-player{position:relative;color:${c.ink};background:${c.background};font:16px/1.5 system-ui,sans-serif;display:grid;gap:12px;padding:12px;border-radius:12px}
.paj-player *{box-sizing:border-box}
.paj-stage{display:block;width:100%;height:auto;background:${c.background};border-radius:8px}
.paj-player .paj-text,.paj-player .paj-label,.paj-player .paj-equation{font-family:'STIX Two Text',Georgia,serif;font-style:italic}
.paj-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.paj-player button{font:inherit;color:${c.ink};background:transparent;border:1px solid ${c.muted};border-radius:10px;min-height:${MIN_TARGET_PX}px;min-width:${MIN_TARGET_PX}px;padding:0 14px;cursor:pointer}
.paj-player button[aria-current="step"]{border-color:${c.accent};border-width:2px}
.paj-controls input[type=range]{flex:1 1 200px;min-height:${MIN_TARGET_PX}px;accent-color:${c.accent}}
.paj-player :focus-visible{outline:3px solid ${c.accent};outline-offset:2px}
.paj-chips ol{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.paj-captions h3{margin:0 0 4px;font-family:'STIX Two Text',Georgia,serif}
.paj-captions p{margin:0;color:${c.muted}}
.paj-captions .paj-on{color:${c.ink}}
.paj-player .paj-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (prefers-reduced-motion:reduce){.paj-player *{animation:none!important;transition:none!important}}
`;
}
