/**
 * The trainer's styles as one string, for a <style> element; no outside CSS. The sample strokes
 * (--hs-ghost) keep at least 3:1 against the paper in both schemes, as graphics need.
 */
export const TRAINER_STYLES = `
.hs-trainer {
  --hs-paper: #faf9f6; --hs-ink: #1b1a18; --hs-accent: #2b55c9; --hs-hairline: #e6e2da; --hs-muted: #5f5a52; --hs-ghost: #857e73;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--hs-ink); background: var(--hs-paper);
  padding: 16px; display: grid; gap: 16px; max-width: 960px;
}
@media (prefers-color-scheme: dark) {
  .hs-trainer { --hs-paper: #1b1a18; --hs-ink: #f1eee8; --hs-accent: #8fa9ff; --hs-hairline: #3a3732; --hs-muted: #b8b2a7; --hs-ghost: #7d776d; }
}
.hs-trainer h2, .hs-trainer h3 { margin: 0; font-weight: 600; }
.hs-trainer h2 { font-size: 1.25rem; } .hs-trainer h3 { font-size: 1rem; }
.hs-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.hs-trainer button, .hs-trainer select {
  min-height: 44px; min-width: 44px; padding: 0 14px; font: inherit; color: var(--hs-ink);
  background: var(--hs-paper); border: 1px solid var(--hs-ink); border-radius: 8px; cursor: pointer;
}
.hs-trainer button.hs-primary { background: var(--hs-accent); border-color: var(--hs-accent); color: #fff; }
@media (prefers-color-scheme: dark) { .hs-trainer button.hs-primary { color: #10131c; } }
.hs-trainer button:disabled { opacity: 0.45; cursor: not-allowed; }
.hs-trainer :focus-visible { outline: 3px solid var(--hs-accent); outline-offset: 2px; }
.hs-prompt { font-size: 1.1rem; margin: 0; }
.hs-prompt strong { font-size: 2rem; margin-left: 6px; }
.hs-pad { position: relative; height: 320px; border: 1px solid var(--hs-hairline); border-radius: 12px; background: var(--hs-paper); touch-action: none; }
.hs-pad svg, .hs-compare svg, .hs-preview svg { display: block; width: 100%; height: 100%; }
.hs-guide { stroke: var(--hs-hairline); stroke-width: 1.5; }
.hs-guide-base { stroke: var(--hs-muted); }
.hs-ink { fill: var(--hs-ink); }
.hs-line { fill: none; stroke: var(--hs-ink); stroke-linecap: round; stroke-linejoin: round; }
.hs-ghost { fill: none; stroke: var(--hs-ghost); stroke-width: 0.012; stroke-linecap: round; }
.hs-ideal { fill: none; stroke: var(--hs-accent); stroke-width: 0.03; stroke-linecap: round; stroke-linejoin: round; }
.hs-samples { list-style: none; display: flex; flex-wrap: wrap; gap: 8px; padding: 0; margin: 0; }
.hs-samples li { display: grid; gap: 4px; justify-items: center; border: 1px solid var(--hs-hairline); border-radius: 8px; padding: 4px; }
.hs-samples svg { width: 72px; height: 72px; }
.hs-samples .hs-line { vector-effect: non-scaling-stroke; stroke-width: 2px; }
.hs-variations { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 4px; padding: 0; margin: 0; }
.hs-variations li { border: 1px solid var(--hs-hairline); border-radius: 8px; }
.hs-variations svg { display: block; width: 100%; height: 64px; }
.hs-vary { display: grid; gap: 8px; }
.hs-vary-more summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
.hs-natural { border: 0; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; }
.hs-natural legend { font-weight: 600; padding: 0; }
.hs-natural label { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; }
.hs-natural input { width: 22px; height: 22px; accent-color: var(--hs-accent); }
.hs-compare { height: 200px; border: 1px solid var(--hs-hairline); border-radius: 12px; }
/* The preview is a sheet of paper in either scheme, so the tool's own ink colour keeps its contrast. */
.hs-preview { border: 1px solid var(--hs-hairline); border-radius: 12px; height: 180px; overflow: hidden; background: #faf9f6; }
.hs-slip { border: 2px solid var(--hs-accent); border-radius: 8px; padding: 8px 12px; }
.hs-slip[hidden] { display: none; }
.hs-settings { border: 1px solid var(--hs-hairline); border-radius: 12px; padding: 12px; display: grid; gap: 8px; }
.hs-settings legend { font-weight: 600; padding: 0 4px; }
.hs-setting { display: grid; grid-template-columns: minmax(10rem, 14rem) 1fr 4.5rem; gap: 8px; align-items: center; }
.hs-setting input[type=range] { min-height: 44px; width: 100%; accent-color: var(--hs-accent); }
.hs-setting output { font-variant-numeric: tabular-nums; color: var(--hs-muted); }
.hs-tool label { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 8px; }
.hs-tool input { width: 22px; height: 22px; accent-color: var(--hs-accent); }
.hs-help, .hs-status { color: var(--hs-muted); margin: 0; }
.hs-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { .hs-trainer * { transition: none !important; animation: none !important; } }
`;
