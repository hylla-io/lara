import { referenceTasks } from '../content/index.ts';
import { FORMS, type Form } from '../forms.ts';
import { estimateTokens } from '../runner.ts';
import type { SummaryRow } from '../summary.ts';
import type { EditTask, Task, WriteTask } from '../tasks.ts';
import { perfectAnswer } from '../testing.ts';
import type { Target } from './compile.ts';
import type { CorruptNote, Digest } from './digest.ts';
import { h, visible, type El } from './html.ts';
import { renderView } from './views.ts';

const FAMILIES = [
  { kind: 'table', write: 't1', name: 'The table', about: 'five trig identities, with a formula column in LaTeX', edits: [4, 5, 6] },
  { kind: 'graph', write: 't2', name: 'The concept graph', about: 'eight calculus ideas, the links between them and a tour', edits: [2, 4, 5] },
  { kind: 'scene', write: 't3', name: 'The scene', about: 'a call to a unit-circle animation, with timed narration and draggable points', edits: [3, 4, 6] },
] as const;

const FORM_LABEL: Record<string, string> = { a: 'Form A', b: 'Form B', c: 'Form C' };
const FORM_SHORT: Record<string, string> = {
  a: 'Compact JSON. Edits are JSON Patch: paths by position.',
  b: 'Compact JSON. Edits name the thing by its id.',
  c: 'Short lines. Edits are lines that name a thing by its id.',
};

const size = (s: string): string => `${s.length} characters, about ${estimateTokens(s)} tokens`;
const pretty = (form: Form, text: string): string => {
  if (form.id === 'c') return text;
  try {
    const x = JSON.parse(text) as unknown;
    return Array.isArray(x) ? `[\n${x.map((o) => `  ${JSON.stringify(o)}`).join(',\n')}\n]` : text;
  } catch {
    return text;
  }
};
const code = (text: string, label: string): El => h('pre', { tabindex: 0, 'aria-label': label }, h('code', null, visible(text)));

function formColumn(form: Form, task: WriteTask): El {
  const src = form.writeDoc(task.reference);
  return h(
    'article',
    { class: 'col' },
    h('h4', null, FORM_LABEL[form.id], h('small', null, ` ${form.name}`)),
    h('p', { class: 'muted' }, FORM_SHORT[form.id]),
    h('p', null, h('strong', null, 'What the agent writes'), h('br'), h('small', null, size(src))),
    code(src, `${FORM_LABEL[form.id]} source for the ${task.reference.view}`),
    h('details', null, h('summary', null, `What a new model must first be taught (${size(form.primer)})`), code(form.primer, `${FORM_LABEL[form.id]} primer`)),
  );
}

function editStep(task: EditTask, n: number, of: number): El {
  return h(
    'section',
    { class: 'step', 'data-step': n, 'aria-label': `Edit ${n} of ${of}` },
    h('h4', null, `Edit ${n} of ${of}`),
    h('blockquote', { class: 'say' }, visible(task.say)),
    h(
      'div',
      { class: 'cols' },
      FORMS.map((f) => {
        const text = pretty(f, perfectAnswer(f, task));
        return h('article', { class: 'col' }, h('h5', null, FORM_LABEL[f.id]), h('p', null, h('small', null, size(perfectAnswer(f, task)))), code(text, `${FORM_LABEL[f.id]} edit`));
      }),
    ),
    h('p', null, h('strong', null, 'The view after the edit')),
    renderView(task.expected, `edit-${task.id}`),
  );
}

function family(fam: (typeof FAMILIES)[number], tasks: readonly Task[]): El {
  const write = tasks.find((t): t is WriteTask => t.id === fam.write && t.kind === 'write')!;
  const edits = tasks.filter((t): t is EditTask => t.kind === 'edit' && t.group === `edit-${fam.kind}`);
  const picked = fam.edits.map((i) => edits[i]!);
  return h(
    'section',
    { id: fam.kind, 'aria-labelledby': `${fam.kind}-h` },
    h('h2', { id: `${fam.kind}-h` }, fam.name),
    h('p', null, `The content: ${fam.about}. Here is the same content written three ways.`),
    h('div', { class: 'cols' }, FORMS.map((f) => formColumn(f, write))),
    h('h3', null, 'The one view all three make'),
    h('p', { class: 'muted' }, 'Each source above compiles to the same stored tree. This is that tree, drawn.'),
    renderView(write.reference, `ref-${fam.kind}`),
    h('h3', null, 'Editing it'),
    h('p', null, `An edit starts from the same view with its ${fam.kind === 'table' ? 'rows' : fam.kind === 'graph' ? 'nodes and links' : 'points'} shuffled, so an agent cannot lean on the order it remembers. Here are three of the ten edit tasks.`),
    h(
      'div',
      { class: 'stepper', 'data-stepper': '' },
      h(
        'div',
        { class: 'step-controls', hidden: true },
        h('button', { type: 'button', 'data-prev': '' }, 'Previous edit'),
        h('span', { class: 'step-status', role: 'status', 'aria-live': 'polite' }, ''),
        h('button', { type: 'button', 'data-next': '' }, 'Next edit'),
      ),
      picked.map((t, i) => editStep(t, i + 1, picked.length)),
    ),
  );
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const perWin = (x: number | null): string => (x === null ? '-' : Number.isFinite(x) ? x.toFixed(0) : 'none passed');
const SUMMARY_HEAD = ['Model', 'Form', 'Task', 'Trials', 'Passed first try', 'Fidelity', 'Silently wrong', 'Output tokens', 'Primer tokens', 'Repair rounds', 'Edit landed', 'Tokens per view', 'Tokens per edit'];

function summaryTable(rows: readonly SummaryRow[]): El {
  return h(
    'div',
    { class: 'scroll', role: 'region', tabindex: 0, 'aria-label': 'Summary of the run' },
    h(
      'table',
      { class: 'summary' },
      h('caption', null, 'Every model, form and task group. Fidelity is the share of fields that match, from 0 to 1.'),
      h('thead', null, h('tr', null, SUMMARY_HEAD.map((x) => h('th', { scope: 'col' }, x)))),
      h(
        'tbody',
        null,
        rows.map((r) =>
          h(
            'tr',
            null,
            h('th', { scope: 'row' }, r.model),
            [r.form.toUpperCase(), r.task, String(r.trials), pct(r.firstTryPassRate), r.meanFidelity.toFixed(3), String(r.silentCorruptions), r.meanOutputTokens.toFixed(1), String(r.primerTokens), r.meanRepairRounds.toFixed(2), r.editLandingRate === null ? '-' : pct(r.editLandingRate), perWin(r.tokensPerView), perWin(r.tokensPerEdit)].map((c) =>
              h('td', { class: /^[\d.%-]/.test(c) ? 'num' : undefined }, c),
            ),
          ),
        ),
      ),
    ),
  );
}

function corruptItem(c: CorruptNote): El {
  return h(
    'li',
    null,
    h('p', null, `${c.model}, ${FORM_LABEL[c.form] ?? c.form}, ${c.task}, trial ${c.trial}: field `, h('code', null, c.field), ` (${c.kind === 'double-escape' ? 'backslashes doubled' : 'a control character'})`),
    c.expected !== null ? h('p', null, h('small', null, 'Should be: '), h('code', null, visible(c.expected))) : null,
    c.got !== null ? h('p', null, h('small', null, c.rebuilt ? 'Was (rebuilt from the detector rule): ' : 'Was: '), h('code', { class: 'bad' }, visible(c.got))) : null,
  );
}

function demoCorruption(tasks: readonly Task[]): El {
  const t1 = tasks.find((t): t is WriteTask => t.id === 't1' && t.kind === 'write')!;
  const formula = t1.reference.view === 'table' ? (t1.reference.rows[1]?.cells.f ?? '') : '';
  const once = JSON.stringify(formula).replace(/\\\\([tf])/g, '\\$1');
  const parsed = JSON.parse(once) as string;
  return h(
    'div',
    { class: 'demo' },
    h('p', null, 'How a formula goes wrong with no error. In JSON a backslash starts an escape. The agent must write two backslashes to mean one. If it writes one, ', h('code', null, '\\t'), ' becomes a tab and ', h('code', null, '\\f'), ' becomes a form feed. The JSON still parses, so the checker passes it.'),
    h('p', null, h('small', null, 'Written in the JSON string: '), h('code', null, once)),
    h('p', null, h('small', null, 'What the reader of the JSON gets: '), h('code', { class: 'bad' }, visible(parsed))),
    h('p', { class: 'muted' }, 'This example is built here to show the effect; it is not a model reply. Form C has no JSON, so a backslash is just a backslash.'),
  );
}

function results(d: Digest, tasks: readonly Task[], file: string): (El | El[] | null)[] {
  const head = h('h2', { id: 'real-h' }, 'What the models really wrote');
  if (!d.present) return [head, h('p', { class: 'notice' }, d.reason), demoCorruption(tasks)];
  const raw = d.keepsRaw
    ? null
    : h('p', { class: 'notice' }, `The results file (${file}) keeps each trial's scores and the checker's message, but not the reply text itself. So below you see, for each form and task: one trial that passed, with its size, and one that failed, with the checker's words. The raw replies cannot be shown.`);
  const rows = d.cells.map((c) =>
    h(
      'tr',
      null,
      h('th', { scope: 'row' }, c.group),
      h('td', null, FORM_LABEL[c.form] ?? c.form),
      h('td', null, c.passed ? [`${c.passed.model}, ${c.passed.task}, trial ${c.passed.trial}: ${c.passed.outputChars} characters`, c.passed.raw !== null ? code(c.passed.raw, 'reply') : null] : 'none clean'),
      h(
        'td',
        null,
        c.failed
          ? [
              h('span', { class: c.failed.how === 'silent' ? 'tag warn' : 'tag' }, c.failed.how === 'silent' ? 'silently wrong' : 'rejected'),
              ` ${c.failed.model}, ${c.failed.task}, trial ${c.failed.trial}${c.failed.how === 'rejected' ? (c.failed.fixedByRepair ? ', fixed after the message' : ', never fixed') : ''}: `,
              h('code', { class: 'msg' }, visible(c.failed.message)),
              c.failed.raw !== null ? code(c.failed.raw, 'reply') : null,
            ]
          : 'none failed',
      ),
    ),
  );
  return [
    head,
    h('p', null, `${d.trials} trials by ${d.models.join(' and ')}.`),
    raw,
    h(
      'div',
      { class: 'scroll', role: 'region', tabindex: 0, 'aria-label': 'Real trials by form and task' },
      h('table', null, h('caption', null, 'One passing and one failing trial for each task group and form'), h('thead', null, h('tr', null, ['Task', 'Form', 'A trial that passed', 'A trial that failed'].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows)),
    ),
    h('h3', null, 'Formulas that passed but were wrong'),
    d.corruptions.length === 0
      ? h('p', null, 'None in this run.')
      : [
          h('p', null, `${d.corruptions.length} fields passed every check but held the wrong text. The file names the field and the kind of fault, not the text; the wrong text below is rebuilt from the rule that found it.`),
          h('ul', { class: 'corrupt' }, d.corruptions.map(corruptItem)),
        ],
    h('p', null, h('small', null, `Tab or form feed faults in this run: ${d.corruptions.filter((c) => c.kind === 'control-char').length}.`)),
    demoCorruption(tasks),
    h('h2', { id: 'numbers-h' }, 'The run in numbers'),
    summaryTable(d.summary),
    h('p', { class: 'caveat' }, 'What this run does not show: each whole view was written only 3 times per model and form, both models come from one maker, and the views are small.'),
  ];
}

const TRY_TARGETS: { id: Target; label: string }[] = [
  { id: 'write', label: 'A whole view' },
  { id: 'edit-table', label: 'An edit to the table' },
  { id: 'edit-graph', label: 'An edit to the graph' },
  { id: 'edit-scene', label: 'An edit to the scene' },
];

function tryBox(form: Form, tasks: readonly Task[]): El {
  const starter = (t: Target): string => {
    if (t === 'write') return form.writeDoc(tasks.find((x): x is WriteTask => x.id === 't1' && x.kind === 'write')!.reference);
    const task = tasks.find((x): x is EditTask => x.kind === 'edit' && x.group === t)!;
    return pretty(form, perfectAnswer(form, task));
  };
  const id = `try-${form.id}`;
  return h(
    'article',
    { class: 'try', 'data-compile': form.id },
    h('h3', null, FORM_LABEL[form.id], h('small', null, ` ${form.name}`)),
    h('label', { for: `${id}-target` }, 'What you write'),
    h('select', { id: `${id}-target` }, TRY_TARGETS.map((t, i) => h('option', { value: t.id, 'data-starter': starter(t.id), selected: i === 0 }, t.label))),
    h('label', { for: `${id}-text` }, `Your source in ${FORM_LABEL[form.id]}`),
    h('textarea', { id: `${id}-text`, rows: 12, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' }, starter('write')),
    h('p', { class: 'muted' }, 'It compiles as you type. Edits apply to the shuffled start view of that family.'),
    h('div', { class: 'out', role: 'status', 'aria-live': 'polite', 'aria-label': `${FORM_LABEL[form.id]} result` }, h('p', { class: 'muted' }, 'Needs JavaScript to compile here.')),
  );
}

/** The whole page as a tree; pure. */
export function buildPage(d: Digest, resultsName: string, tasks: readonly Task[] = referenceTasks()): El {
  const nav: [string, string][] = [['table', 'Table'], ['graph', 'Graph'], ['scene', 'Scene'], ['real', 'What models wrote'], ['numbers', 'Numbers'], ['try', 'Try it']];
  return h(
    'html',
    { lang: 'en' },
    h(
      'head',
      null,
      h('meta', { charset: 'utf-8' }),
      h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
      h('meta', { name: 'color-scheme', content: 'light dark' }),
      h('title', null, 'Three ways to write a view'),
      h('link', { rel: 'stylesheet', href: '/style.css' }),
      h('script', { src: '/app.js', defer: true }),
    ),
    h(
      'body',
      null,
      h('a', { class: 'skip', href: '#main' }, 'Skip to the content'),
      h(
        'header',
        null,
        h('h1', null, 'Three ways to write a view'),
        h('nav', { 'aria-label': 'Sections' }, h('ul', null, nav.filter(([k]) => d.present || k !== 'numbers').map(([k, label]) => h('li', null, h('a', { href: `#${k}-h` }, label))))),
      ),
      h(
        'main',
        { id: 'main' },
        h(
          'section',
          { class: 'intro', 'aria-label': 'Introduction' },
          h('p', null, 'An agent shows things to a learner. A table, a map of ideas, an animation. It must write each one down in some form. Then it must change it.'),
          h('p', null, 'We tried three forms. Forms A and B are the same small JSON. They differ in how an edit is written. In A, an edit points at a place by its position, as JSON Patch does. In B, an edit names the thing by its id. Form C is not JSON. It is short lines, one thing per line, and its edits name things by id too.'),
          h('p', null, 'All three compile to the same stored tree. For each of three views, this page shows what an agent writes in each form, how big it is, and what a model must read first. Then it draws the one view they all make, and steps through some edits. After that come the real results from a run with two models. At the end you can type in any form and see it compile.'),
        ),
        FAMILIES.map((f) => family(f, tasks)),
        h('section', { id: 'real', 'aria-labelledby': 'real-h' }, results(d, tasks, resultsName)),
        h('section', { id: 'try', 'aria-labelledby': 'try-h' }, h('h2', { id: 'try-h' }, 'Try it'), h('p', null, 'Type or paste a source in any form. The server checks it and draws the view, or shows the checker message.'), h('div', { class: 'cols' }, FORMS.map((f) => tryBox(f, tasks)))),
      ),
      h('footer', null, h('p', null, 'Served locally. No outside fonts, scripts or calls.')),
    ),
  );
}

