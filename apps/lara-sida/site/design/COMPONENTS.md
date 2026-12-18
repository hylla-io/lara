# Lära components

One stylesheet, `lara.css`, and one script, `lara.js` (loaded with `defer`; no inline script, so it passes the server's content security policy). Icons are an inline SVG sprite of `<symbol id="i-NAME">` at the top of each page, used as `<svg class="i"><use href="#i-pen"/></svg>`. Every screen in this folder is a worked example; copy from it.

## Tokens (custom properties on `:root`)

- Paper and ink: `--bg --surface --sunk --raise --ink --ink-2 --ink-3 --line --line-2 --accent --on-accent --focus`.
- Places: `--notebook --course --tutor --hand --explain --settings`. A `.p-<place>` class sets `--a` to its colour; components read `--a`.
- Marks: `--ok --bad --unsure --book --sent --local`.
- Notebook: `--paper --rule --pen --pen-blue --pen-red --pen-green --pencil --hl --hand-font`.
- Stage: `--stage --stage-2 --stage-ink --stage-mute --stage-grid --s1` to `--s6` (manim blue, yellow, green, red, teal, gold).
- Type and shape: `--serif --sans --mono --math --r-s --r --r-l --shadow --shadow-lift --glass --ease`, safe areas `--sat --sar --sab --sal`.
- Choices on `<html>`: `data-theme="light|dark"` (absent: follow the system), `data-stage="chalk|paper"` (absent: night), `data-accent="teal|plum"`. `lara.js` keeps them in localStorage (`lara-theme`, `lara-stage`, `lara-accent`); a button with `data-pref="lara-theme" data-v="dark"` inside a `.seg` sets one.

## Shell

| Class | Markup | Note |
| --- | --- | --- |
| `.app` | `<div class="app p-course" data-sync="saved">` | One viewport tall; the size container every layout reads. `data-sync`: saved, saving, offline. |
| `.bar` | `<header class="bar"><button class="menu-btn">…</button><nav class="crumbs">…</nav><div class="acts">…</div></header>` | Reading places only. At most one action in `.acts`. |
| `.crumbs` | `<nav class="crumbs" aria-label="Where you are"><ol><li><a href>Course</a></li><li aria-current="page">Today</li></ol></nav>` | A phone keeps the last two. |
| `.view` | `<div class="view" id="main" tabindex="-1">` | The only scrolling part. |
| `.page`, `.wide`, `.narrow` | `<main class="page">` | 760, 1080 or 620 px wide at most. |
| `.stage-app` | on `.app` | Turns bar and page dark for the explainer player. |

## The menu

| Class | Markup |
| --- | --- |
| `.menu-btn` | `<button class="menu-btn" type="button" aria-label="Menu: places and search" aria-expanded="false" aria-controls="menu"><svg class="i"><use href="#i-menu"/></svg><span class="sync" aria-hidden="true"></span></button>` |
| `.float` | add to `.menu-btn` on the canvas; `data-side="left|bottom-left|bottom-right"` (absent: top right). `lara.js` drags it and saves the corner. |
| `.scrim` + `.menu` (+ `.right`) | `<div class="scrim" id="scrim" hidden></div><nav class="menu" id="menu" aria-label="Menu" hidden><div class="menu-head">…</div><h2>Go to</h2><ul class="places">…</ul></nav>` A bottom sheet on a phone. |
| `.places` | `<ul class="places"><li class="p-course"><a href="today.html" aria-current="page"><svg class="i">…</svg><span>Course</span></a></li>…</ul>` Always six, always this order. |
| `.tools`, `.swatches .sw`, `.toolpill .tool` | the canvas tools in the menu, and the small pill on the page when zen is off; `aria-pressed` marks the current one. |

## Type

`.eyebrow` (with `.dot`), `h1`, `.lede` (one sentence), `.short` (the summary, with a coloured rule), `.head` (wraps the three), `.sect` and `.sect-h` (an uppercase section label, `.count`, `.end`), `.muted`, `.small`, `.num`, `.m` (inline math in italics); MathML `<math>` for real formulas.

## Controls

| Class | Markup | Note |
| --- | --- | --- |
| `.btn` (`.primary .accent .quiet .icon .lg .wide`) | `<button class="btn primary lg">Convert to LaTeX <span class="cost">$0.003</span></button>` | One `.primary` a screen. A paid act carries its price in `.cost`. |
| `.goes` | `<span class="goes">A picture of these 5 lines goes to OpenRouter, then Google.</span>` | Under every paid button. |
| `.btns` | a row of buttons | |
| `.seg` | `<div class="seg" role="group" aria-label="Show" data-panes="conv"><button aria-pressed="true" data-pane="result">Result</button>…</div>` + `<div data-pane-of="conv" data-pane-name="result">` | The depth switch; `.pip` for One line, Short, Deep. Links inside a `.seg` act as tabs (`aria-current`). |
| `.chips .chip` | `<ul class="chips"><li><a class="chip" href>…</a></li></ul>` | |
| `.switch` | `<button class="switch" role="switch" aria-checked="true" aria-label="…">` | With `data-zen` it hides the tool pill. |
| `.set` | `<div class="set"><span class="t"><b>Title</b><span>note</span></span>CONTROL</div>` | |
| `.field` | `<div class="field"><textarea></textarea><button class="btn primary">Ask <span class="cost">≈ $0.002</span></button></div>` | |
| `.choice` | `<ul class="choice" role="radiogroup" data-go="BUTTON-ID"><li><button role="radio" aria-checked="true" data-label="…" data-cost="…"><span class="radio"></span><span class="t"><b>…</b><span>…</span></span><span class="end">price</span></button></li></ul>` | Picking one rewrites the primary button. `.group` heads a group. With `data-name`/`data-note` it also fills `#np-name`/`#np-note`. |
| `.nowplaying` | sticky player: `<div class="nowplaying" role="status">play button, .t, .wave</div>` | Stays at the top of the voice list. |
| `.steps` | `<ol class="steps"><li class="done"><span class="n">✓</span>Scene</li><li class="on" aria-current="step">…</li></ol>` | |

## Content

`.rows` > `li` > `.row` (`.t` with `b` and `span`, `.end`, a trailing chevron); `.state` (`.learned .due .now`); `.card` (`.sunk`); `.index` with `.tabs` and `.q` (option 5's card); `.deck`; `.meter` (`<span class="meter"><span class="track"><span class="fill" style="--v:40%"></span></span><span class="num">2 of 5</span></span>`, always with its numbers); `.split`; `.dl`; `.more` (`<details class="more"><summary>Title <span class="muted small">summary</span></summary><div class="body">…</div></details>`: the explainers' "open for more"); `.mark` (`.ok .bad .unsure .book .sent .local`); `.note` (`.bad .off`); `.flow` with `.node.here`, `.node.away`, `.wire`; `.skel`, `.spin`; `.table` (`.stack` folds on a phone), `.scrollx`.

## Notebook

`.canvas[data-paper=dots|lines|grid]` > `.sheet`; `.ink` (`.title .pencil`, spans `.red .blue .green .indent`); `.inksvg`; `.typed` with `.src`; `mark`; `.portal` with `.door`; `.section` (`.marked`, `.reading`) with `.tag`; `.selbar`; `.pop` (a popover; a bottom sheet on a phone); `.result` with `.result-head`, `.lines` (`li.ok|bad|unsure`, `.tex`, `.mark`, `.why`), `.result-foot`; `.both`.

## Stage, tutor, hand

Stage: `.stage` > `svg.scene` (`.mt`, `.ax`, `.c1`–`.c4` strokes, `.f1`–`.f4` fills, `.draw`, `.swing`), `.caption`, `.chapters`, `.player` with `.play[data-play]`, `.scrub` (`--v`, `.tick`), `.times`, `.pacts`. Tutor: `.thread` > `.msg.you|.msg.tutor` with `.who`, `.body`, `.refs`; `.composer` > `.inner`. Hand: `.boxes` > `.box` (`.now .empty`, `.n`); `.letters` (`.done .now .todo`); `.variant`; `.change`; `.compare`.

## Review only

`.gallery`, `.shots`, `.map`, `.devices .device .screen`, `.states .statebox`: for this folder, not for the app.

## Rules when adopting

One `.primary` per screen. Every paid button has `.cost` and a `.goes` line. The deep part goes in a `.more`, closed. No colour without a word next to it. Touch targets stay at 44 px or more; nothing depends on hover.
