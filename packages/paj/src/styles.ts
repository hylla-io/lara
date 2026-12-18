/**
 * The player's styles as a string, scoped to .paj-player, from a theme: the stage takes the theme's stage
 * colours, and the chrome around it (buttons, scrubber, chips, captions) takes the house tokens. No
 * framework, no web fonts: every font is a system font.
 */
import type { Theme } from "./theme.ts";

/** Smallest touch target, in CSS pixels. */
export const MIN_TARGET_PX = 44;

export function playerStyles(theme: Theme): string {
  const c = theme.chrome;
  const r = theme.radii;
  const m = theme.motion;
  const [x1, y1, x2, y2] = m.ease;
  const ease = "cubic-bezier(" + x1 + "," + y1 + "," + x2 + "," + y2 + ")";
  const ty = theme.type;
  return `
.paj-player{position:relative;color:${c.ink};background:${c.surface};font:${ty.size.body}px/1.5 ${ty.body};display:grid;gap:12px;padding:12px;border-radius:${r.card}px;border:1px solid ${c.line};box-shadow:${c.shadow};color-scheme:${theme.scheme}}
.paj-player *{box-sizing:border-box}
.paj-stage{display:block;width:100%;height:auto;background:${theme.background};border-radius:${r.chip}px}
.paj-player .paj-text,.paj-player .paj-label,.paj-player .paj-equation,.paj-player .paj-math{font-family:${ty.math}}
.paj-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.paj-player button{font:inherit;font-size:${ty.size.body}px;color:${c.ink};background:${c.bg};border:1px solid ${c.line2};border-radius:${r.chip}px;min-height:${MIN_TARGET_PX}px;min-width:${MIN_TARGET_PX}px;padding:0 14px;cursor:pointer;transition:background-color ${m.fastMs}ms ${ease},border-color ${m.fastMs}ms ${ease}}
.paj-player button:hover{border-color:${c.muted}}
.paj-player .paj-play{width:64px;padding:0;background:${c.accent};border-color:${c.accent};color:${c.onAccent};border-radius:${r.pill}px}
.paj-player .paj-sound{min-width:7.5em}
.paj-player .paj-sound[aria-pressed="false"]{color:${c.ink2};border-style:dashed}
.paj-player button[aria-current="step"]{border-color:${c.accent};border-width:2px;font-weight:600}
.paj-controls input[type=range]{flex:1 1 200px;min-height:${MIN_TARGET_PX}px;accent-color:${c.accent}}
.paj-player :focus-visible{outline:3px solid ${c.focus};outline-offset:2px;border-radius:${r.focus}px}
.paj-status{margin:0;min-height:1.5em;font-size:${ty.size.small + 1}px;color:${c.ink2}}
.paj-status[data-sound="off"]{color:${c.warn}}
.paj-chips ol{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.paj-chips button{border-radius:${r.pill}px;color:${c.ink2}}
.paj-captions{min-height:9em}
.paj-captions h3{margin:0 0 4px;font-family:${ty.heading};font-weight:600;font-size:${ty.size.title}px;line-height:1.25}
.paj-captions p{margin:0;font-size:${ty.size.caption}px;line-height:1.55;color:${c.muted}}
.paj-captions .paj-on{color:${c.ink};transition:color ${m.baseMs}ms ${ease}}
.paj-player .paj-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (prefers-reduced-motion:reduce){.paj-player *{animation:none!important;transition:none!important}}
`;
}
