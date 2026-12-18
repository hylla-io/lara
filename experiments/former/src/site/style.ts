/** The page's look: warm paper light, dark on request, system fonts only. */
export const STYLE = `
:root { --bg: #faf9f6; --ink: #1b1a18; --muted: #57524a; --accent: #2b55c9; --hair: #e6e2da; --card: #ffffff; --hl: #e3eafb; --bad: #a3271d; --badbg: #fbe9e6; --warn: #7a4b00; --warnbg: #fdf1dc; color-scheme: light dark; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #171614; --ink: #ece8e1; --muted: #b3ada3; --accent: #8fb0ff; --hair: #3a3732; --card: #201f1c; --hl: #263255; --bad: #ff9c90; --badbg: #3b1d19; --warn: #f3c26b; --warnbg: #352812; }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
header, main, footer { max-width: 72rem; margin: 0 auto; padding: 0 1rem; }
header { padding-top: 1.5rem; border-bottom: 1px solid var(--hair); }
h1 { font-size: 1.9rem; margin: 0 0 .5rem; }
h2 { font-size: 1.5rem; margin: 2.5rem 0 .5rem; padding-top: 1rem; border-top: 1px solid var(--hair); }
h3 { font-size: 1.2rem; margin: 1.75rem 0 .5rem; }
h4, h5 { margin: .25rem 0 .5rem; font-size: 1.05rem; }
h4 small, h3 small { color: var(--muted); font-weight: normal; }
p { margin: .5rem 0; }
.muted, .note, figcaption small, caption small { color: var(--muted); }
a { color: var(--accent); }
nav ul { list-style: none; display: flex; flex-wrap: wrap; gap: .25rem .5rem; padding: 0; margin: .5rem 0 1rem; }
nav a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 .75rem; border: 1px solid var(--hair); border-radius: 999px; text-decoration: none; }
.skip { position: absolute; left: -9999px; }
.skip:focus { left: 1rem; top: 1rem; background: var(--card); padding: .75rem 1rem; z-index: 2; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.intro p { max-width: 44rem; }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 1rem; align-items: start; }
.col, .try, .view, .demo { background: var(--card); border: 1px solid var(--hair); border-radius: 10px; padding: .75rem 1rem; min-width: 0; }
pre { margin: .5rem 0; padding: .6rem .75rem; background: var(--bg); border: 1px solid var(--hair); border-radius: 6px; overflow: auto; max-height: 26rem; font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; white-space: pre; }
code { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: .88em; }
details { margin: .5rem 0; }
summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; color: var(--accent); }
button, select { font: inherit; min-height: 44px; min-width: 44px; padding: 0 1rem; border-radius: 8px; border: 1px solid var(--accent); background: var(--card); color: var(--accent); }
button:disabled { opacity: .55; border-color: var(--hair); color: var(--muted); }
label { display: block; margin-top: .75rem; font-weight: 600; }
select { width: 100%; color: var(--ink); border-color: var(--hair); }
textarea { width: 100%; font: 14px/1.45 ui-monospace, "SF Mono", Menlo, monospace; padding: .5rem; border: 1px solid var(--muted); border-radius: 6px; background: var(--bg); color: var(--ink); }
.view { margin: .75rem 0; }
figure { margin: .75rem 0; }
figcaption { font-weight: 600; margin-bottom: .5rem; }
.scroll { overflow-x: auto; max-width: 100%; }
table { border-collapse: collapse; width: 100%; font-size: .95rem; }
caption { text-align: left; font-weight: 600; padding: .25rem 0 .5rem; }
th, td { text-align: left; vertical-align: top; padding: .45rem .6rem; border-bottom: 1px solid var(--hair); }
thead th { border-bottom: 2px solid var(--ink); }
.hl { background: var(--hl); }
tr.open > * { border-bottom: none; }
tr.steps td { background: var(--bg); }
.steps-head { margin: 0; font-weight: 600; }
.tex { display: inline-flex; flex-direction: column; gap: .1rem; }
.math { font-family: "STIX Two Math", "Cambria Math", "Latin Modern Math", "Times New Roman", serif; font-size: 1.1em; }
.tex-src { color: var(--muted); font-size: .75em; }
mark.ctl { background: var(--badbg); color: var(--bad); border: 1px solid var(--bad); border-radius: 3px; padding: 0 .2em; font: 600 .75em ui-monospace, Menlo, monospace; }
.bad { color: var(--bad); }
svg.graph, svg.scene { width: 100%; height: auto; max-width: 44rem; display: block; }
svg.scene { max-width: 22rem; }
svg text { fill: var(--ink); font: 12px -apple-system, system-ui, sans-serif; }
.node rect { fill: var(--card); stroke: var(--accent); stroke-width: 1.5; }
.edge { stroke: var(--muted); stroke-width: 1.4; }
.edge.other { stroke: var(--accent); stroke-dasharray: 5 3; }
.edge-kind { fill: var(--accent); font-size: 11px; }
.arrow { fill: var(--muted); }
.axis { stroke: var(--hair); stroke-width: 1.5; }
.ring { fill: none; stroke: var(--ink); stroke-width: 1.5; }
.ray { stroke: var(--accent); stroke-dasharray: 4 3; }
.tri { fill: var(--hl); stroke: var(--accent); stroke-width: 1.2; }
.pt circle { fill: var(--accent); stroke: var(--bg); stroke-width: 2; }
.pt.drag-fixed circle { fill: var(--muted); }
.tick { fill: var(--muted); }
dl.nodes dt { font-weight: 600; margin-top: .5rem; }
dl.nodes dd, dl.params dd { margin: 0 0 0 1rem; }
dl.params { display: grid; grid-template-columns: max-content 1fr; gap: .1rem .75rem; }
.time { display: inline-block; min-width: 3.5em; color: var(--muted); font-variant-numeric: tabular-nums; }
.say { margin: .5rem 0 1rem; padding: .5rem 1rem; border-left: 4px solid var(--accent); background: var(--card); white-space: pre-wrap; }
.step-controls { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; margin: .5rem 0; }
.step-controls[hidden], [hidden] { display: none !important; }
.step-status { font-weight: 600; }
.notice { background: var(--warnbg); color: var(--warn); padding: .6rem .9rem; border-radius: 8px; }
.tag { display: inline-block; font-size: .8em; font-weight: 600; padding: 0 .4em; border-radius: 4px; border: 1px solid var(--bad); color: var(--bad); }
.tag.warn { border-color: var(--warn); color: var(--warn); }
.msg { white-space: pre-wrap; }
td.num { font-variant-numeric: tabular-nums; white-space: nowrap; }
table.summary { font-size: .85rem; }
.caveat { font-style: italic; }
.out .error { color: var(--bad); white-space: pre-wrap; }
.out .warn { color: var(--warn); }
ul.corrupt li { margin-bottom: .75rem; }
footer { margin-top: 3rem; padding: 1rem; color: var(--muted); border-top: 1px solid var(--hair); }
@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
@media (max-width: 40rem) { body { font-size: 16px; } h1 { font-size: 1.5rem; } }
`;
