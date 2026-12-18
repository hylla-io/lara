import { expect, test } from 'bun:test';
import { formA, formB, formC } from './forms.ts';
import { estimateTokens } from './runner.ts';

const example = (primer: string, start: string, end: string): string => primer.split(start)[1]!.split(end)[0]!.trim();

test('each primer has one example document that its own form accepts', () => {
  expect(formA.parseDoc(example(formA.primer, 'Example:\n', '\nTo edit')).ok).toBe(true);
  expect(formB.parseDoc(example(formB.primer, 'Example:\n', '\nTo edit')).ok).toBe(true);
  expect(formC.parseDoc(example(formC.primer, 'Example:\n', 'Example edit:')).ok).toBe(true);
});

test('each primer has an example edit that applies to its example document', () => {
  for (const [form, end] of [[formA, '\nTo edit'], [formB, '\nTo edit'], [formC, 'Example edit:']] as const) {
    const doc = form.parseDoc(example(form.primer, 'Example:\n', end));
    const edit = form.primer.split('Example edit:')[1]!.trim();
    expect({ form: form.id, ok: doc.ok && form.applyEdit(doc.value, edit).ok }).toEqual({ form: form.id, ok: true });
  }
});

test('primer sizes are counted', () => {
  for (const f of [formA, formB, formC]) {
    expect(f.primer.length).toBeGreaterThan(500);
    expect(estimateTokens(f.primer)).toBe(Math.ceil(f.primer.length / 4));
  }
});
