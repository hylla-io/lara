import { describe as group, expect, test } from 'bun:test';
import { graphReference, referenceTasks, sceneReference, tableReference } from '../content/index.ts';
import { cloneView, type TableView } from '../tree.ts';
import { compileRequest } from './compile.ts';
import { digest, singleEscaped } from './digest.ts';
import { allowHostValid, hostAllowed, hostHeaderOk, originOk, parseServeArgs } from './host.ts';
import { escapeHtml, h, textOf, toHtml, visible, type El, type Node } from './html.ts';
import { buildPage } from './page.ts';
import { layers, readableTex, renderGraph, renderScene, renderTable } from './views.ts';

const tasks = referenceTasks();
const find = (n: Node, tag: string): El[] => (typeof n === 'string' ? [] : [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => find(c, tag))]);

group('html', () => {
  test('escapes text and attribute values', () => {
    expect(toHtml(h('p', { title: '"<x>"' }, '<script>&'))).toBe('<p title="&quot;&lt;x&gt;&quot;">&lt;script&gt;&amp;</p>');
    expect(escapeHtml("a'b")).toBe('a&#39;b');
  });
  test('refuses unknown tags, event handlers and inline style', () => {
    expect(() => toHtml(h('iframe'))).toThrow('not allowed');
    expect(() => toHtml(h('p', { onclick: 'x()' }))).toThrow('not allowed');
    expect(() => toHtml(h('p', { style: 'x' }))).toThrow('not allowed');
  });
  test('makes a tab and a form feed visible, keeps a line break', () => {
    const out = visible('a\tb\fc\nd');
    expect(textOf(h('p', null, out))).toBe('a[TAB]b[FORM FEED]c\nd');
  });
});

group('views', () => {
  test('LaTeX reads as plain math text', () => {
    expect(readableTex(String.raw`\sin^2\theta + \cos^2\theta = 1`)).toBe('sin²θ + cos²θ = 1');
    expect(readableTex(String.raw`\tan\theta = \frac{\sin\theta}{\cos\theta}`)).toBe('tan θ = (sin θ)/(cos θ)');
  });
  test('the table has headers, hides, highlights, sorts and opens a row', () => {
    const t = cloneView(tableReference) as TableView;
    t.options.hidden = ['use'];
    t.options.sort = { col: 'name', dir: 'asc' };
    const el = renderTable(t);
    const heads = find(el, 'thead').flatMap((x) => find(x, 'th'));
    expect(heads.map(textOf)).toEqual(['Name', 'Formula']);
    expect(heads.every((x) => x.attrs.scope === 'col')).toBe(true);
    expect(heads[1]!.attrs.class).toBe('hl');
    const rowHeads = find(el, 'tbody').flatMap((x) => find(x, 'th')).map(textOf);
    expect(rowHeads).toEqual([...rowHeads].sort((a, b) => a.localeCompare(b)));
    expect(textOf(el)).toContain('Steps, open under row tanq');
  });
  test('text from a view is escaped when written out', () => {
    const t = cloneView(tableReference) as TableView;
    t.title = '<img src=x onerror=alert(1)>';
    const html = toHtml(renderTable(t));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
  test('the graph is layered by prerequisites and draws every node and link', () => {
    const ls = layers(graphReference);
    expect(ls[0]).toEqual(['lim', 'comp']);
    expect(ls.findIndex((l) => l.includes('prod'))).toBeGreaterThan(ls.findIndex((l) => l.includes('pow')));
    const el = renderGraph(graphReference, 'x');
    expect(find(el, 'rect')).toHaveLength(graphReference.nodes.length);
    expect(find(el, 'line')).toHaveLength(graphReference.edges.length);
    expect(find(el, 'svg')[0]!.attrs.role).toBe('img');
    expect(find(el, 'marker')[0]!.attrs.id).toBe('x-arrow');
  });
  test('a loop in the graph does not hang the layout', () => {
    const g = cloneView(graphReference);
    g.edges.push({ from: 'chain', to: 'lim', kind: 'loop' });
    expect(layers(g).flat().sort()).toEqual(g.nodes.map((n) => n.id).sort());
  });
  test('the scene draws the circle, points, triangle and lists the narration', () => {
    const el = renderScene(sceneReference);
    expect(find(el, 'polygon')).toHaveLength(1);
    expect(find(el, 'ol')[0]!.children).toHaveLength(3);
    expect(textOf(el)).toContain('Drag the point P around the circle.');
  });
});

group('compile route', () => {
  test('compiles a whole view in each form', () => {
    for (const form of ['a', 'b', 'c']) {
      const src = form === 'c' ? 'scene circle unit-circle\nparams angle=30\nsay s1 @0 Hi.\npoint p 1,0 drag=circle' : JSON.stringify({ v: 'scene', id: 'circle', p: 'unit-circle', a: { angle: 30 }, say: [['s1', 0, 'Hi.']], pt: [['p', 1, 0, 'circle']] });
      const r = compileRequest({ form, target: 'write', text: src });
      expect(r.reply.ok).toBe(true);
    }
  });
  test('an edit applies to the start view of its family', () => {
    const r = compileRequest({ form: 'c', target: 'edit-scene', text: '+ say:s4 @12 Watch.' });
    expect(r.reply.ok && textOf(r.reply.tree)).toContain('Watch.');
  });
  test('the checker message comes back', () => {
    const r = compileRequest({ form: 'c', target: 'write', text: 'nonsense' });
    expect(r).toEqual({ status: 200, reply: { ok: false, error: expect.stringContaining('unknown word') } });
  });
  test('a lost backslash passes but is warned about', () => {
    const json = JSON.stringify({ v: 'table', id: 't', t: 'T', c: [['f', 'F', 'tex']], r: [['a', '\\tan x']] }).replace('\\\\tan', '\\tan');
    const r = compileRequest({ form: 'a', target: 'write', text: json });
    expect(r.reply.ok && r.reply.warnings.length).toBe(1);
  });
  test('bad requests are refused', () => {
    expect(compileRequest(null).status).toBe(400);
    expect(compileRequest({ form: 'd', target: 'write', text: '' }).status).toBe(400);
    expect(compileRequest({ form: 'a', target: 'edit-x', text: '' }).status).toBe(400);
    expect(compileRequest({ form: 'a', target: 'write', text: 3 }).status).toBe(400);
  });
});

const rec = (o: Record<string, unknown>): string =>
  JSON.stringify({ model: 'm', form: 'a', task: 't1', group: 't1-table', kind: 'write', trial: 1, firstPass: true, firstError: null, firstFidelity: 1, finalPass: true, repairRounds: 0, fidelity: 1, corruptions: 0, corruptionKeys: [], landed: null, outputChars: 10, outputTokens: 3, inputTokens: 100, primerChars: 40, primerTokens: 10, ...o });

group('results digest', () => {
  test('no file is said plainly', () => {
    expect(digest(null, tasks)).toEqual({ present: false, reason: expect.stringContaining('No results file') });
    expect(digest('not json', tasks).present).toBe(false);
  });
  test('one pass and one failure per form and task, rejections first', () => {
    const text = [
      rec({}),
      rec({ trial: 2, corruptions: 1, corruptionKeys: ['control-char:row.tanq.f'], fidelity: 0.9 }),
      rec({ trial: 3, firstPass: false, firstError: 'line 1: bad', fidelity: 0 }),
    ].join('\n');
    const d = digest(text, tasks);
    if (!d.present) throw new Error('expected a digest');
    expect(d.cells).toHaveLength(1);
    expect(d.cells[0]!.passed?.trial).toBe(1);
    expect(d.cells[0]!.failed).toMatchObject({ trial: 3, how: 'rejected', message: 'line 1: bad', fixedByRepair: true });
    expect(d.summary).toHaveLength(1);
    expect(d.keepsRaw).toBe(false);
  });
  test('a corrupted formula is rebuilt with its bad character', () => {
    const d = digest(rec({ corruptions: 1, corruptionKeys: ['control-char:row.tanq.f'] }), tasks);
    if (!d.present) throw new Error('expected a digest');
    const c = d.corruptions[0]!;
    expect(c.expected).toBe(String.raw`\tan\theta = \frac{\sin\theta}{\cos\theta}`);
    expect(c.got).toContain('\t');
    expect(c.got).toContain('\f');
    expect(singleEscaped(String.raw`\sin`)).toBe(String.raw`\sin`);
  });
  test('a doubled backslash is rebuilt doubled', () => {
    const d = digest(rec({ corruptions: 1, corruptionKeys: ['double-escape:row.pyth.f'] }), tasks);
    if (!d.present) throw new Error('expected a digest');
    expect(d.corruptions[0]!.got).toBe(String.raw`\\sin^2\\theta + \\cos^2\\theta = 1`);
  });
});

group('host check', () => {
  test('only the bound address and port', () => {
    expect(hostHeaderOk('127.0.0.1:8800', '127.0.0.1', 8800)).toBe(true);
    expect(hostHeaderOk('localhost:8800', '127.0.0.1', 8800)).toBe(false);
    expect(hostHeaderOk('127.0.0.1:8801', '127.0.0.1', 8800)).toBe(false);
    expect(hostHeaderOk('evil.example:8800', '127.0.0.1', 8800)).toBe(false);
    expect(hostHeaderOk(null, '127.0.0.1', 8800)).toBe(false);
    expect(hostHeaderOk('[::1]:8800', '::1', 8800)).toBe(true);
  });
  test('never every interface', () => {
    expect(hostAllowed('0.0.0.0')).toBe(false);
    expect(hostAllowed('::')).toBe(false);
    expect(hostAllowed('100.64.1.2')).toBe(true);
    expect(hostAllowed('example.com')).toBe(false);
  });
  test('the command line', () => {
    expect(parseServeArgs(['--port', '8800'])).toEqual({ ok: true, value: { port: 8800, host: '127.0.0.1', results: null, allowHosts: [], behindHttps: false } });
    expect(parseServeArgs([]).ok).toBe(false);
    expect(parseServeArgs(['--port', '70000']).ok).toBe(false);
    expect(parseServeArgs(['--port', '1', '--host', '0.0.0.0']).ok).toBe(false);
    expect(parseServeArgs(['--port', '1', '--x', 'y']).ok).toBe(false);
  });
  test('behind tailscale serve: --allow-host repeats, --behind-https needs a name', () => {
    expect(parseServeArgs(['--port', '18801', '--allow-host', 'Mac.Tail-1.ts.net', '--allow-host', 'b.ts.net', '--behind-https'])).toEqual({
      ok: true,
      value: { port: 18801, host: '127.0.0.1', results: null, allowHosts: ['mac.tail-1.ts.net', 'b.ts.net'], behindHttps: true },
    });
    expect(parseServeArgs(['--port', '1', '--behind-https']).ok).toBe(false);
    expect(parseServeArgs(['--port', '1', '--behind-https', '--behind-https', '--allow-host', 'a.ts.net']).ok).toBe(false);
    for (const bad of ['a.ts.net:443', '*.ts.net', 'https://a.ts.net', 'a..b', '-a.b', '', 'a b']) {
      expect([bad, allowHostValid(bad)]).toEqual([bad, false]);
      expect(parseServeArgs(['--port', '1', '--allow-host', bad]).ok).toBe(false);
    }
  });
  test('an allowed name passes the Host check only with the server port', () => {
    const allow = ['mac.tail-1.ts.net'];
    expect(hostHeaderOk('mac.tail-1.ts.net:18801', '127.0.0.1', 18801, allow)).toBe(true);
    expect(hostHeaderOk('MAC.tail-1.ts.net:18801', '127.0.0.1', 18801, allow)).toBe(true);
    expect(hostHeaderOk('127.0.0.1:18801', '127.0.0.1', 18801, allow)).toBe(true);
    expect(hostHeaderOk('mac.tail-1.ts.net', '127.0.0.1', 18801, allow)).toBe(false);
    expect(hostHeaderOk('mac.tail-1.ts.net:443', '127.0.0.1', 18801, allow)).toBe(false);
    expect(hostHeaderOk('other.ts.net:18801', '127.0.0.1', 18801, allow)).toBe(false);
    expect(hostHeaderOk('mac.tail-1.ts.net:18801', '127.0.0.1', 18801)).toBe(false);
  });
  test('a write is taken with no Origin or from this server itself, https only behind the proxy', () => {
    const plain = { host: '127.0.0.1', port: 18801 };
    const behind = { host: '127.0.0.1', port: 18801, allowHosts: ['mac.tail-1.ts.net'], behindHttps: true };
    expect(originOk(null, plain)).toBe(true);
    expect(originOk('http://127.0.0.1:18801', plain)).toBe(true);
    expect(originOk('http://evil.example', plain)).toBe(false);
    expect(originOk('null', plain)).toBe(false);
    expect(originOk('https://mac.tail-1.ts.net:18801', plain)).toBe(false);
    expect(originOk('https://mac.tail-1.ts.net:18801', behind)).toBe(true);
    expect(originOk('http://mac.tail-1.ts.net:18801', behind)).toBe(false);
    expect(originOk('https://mac.tail-1.ts.net', behind)).toBe(false);
    expect(originOk('https://other.ts.net:18801', behind)).toBe(false);
    expect(originOk('http://mac.tail-1.ts.net:18801', { ...behind, behindHttps: false })).toBe(true);
    expect(originOk('http://[::1]:18801', { host: '::1', port: 18801 })).toBe(true);
  });
});

group('page', () => {
  test('builds and writes out with and without results', () => {
    const none = toHtml(buildPage(digest(null, tasks), 'run.jsonl', tasks));
    expect(none).toContain('No results file');
    const some = toHtml(buildPage(digest(rec({ corruptions: 1, corruptionKeys: ['control-char:row.tanq.f'] }), tasks), 'run.jsonl', tasks));
    expect(some).toContain('[TAB]');
    expect(some).toContain('What this run does not show');
    expect(some).not.toMatch(/<script>[^<]/);
  });
});
