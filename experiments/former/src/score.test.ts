import { describe, expect, test } from 'bun:test';
import { referenceTasks } from './content/index.ts';
import { FORMS, formA, formC } from './forms.ts';
import { scoreAnswer, stripFence } from './score.ts';
import { mistakeAnswer, perfectAnswer } from './testing.ts';

const tasks = referenceTasks();
const task = (id: string) => tasks.find((t) => t.id === id)!;

describe('scoreAnswer', () => {
  test('a perfect answer scores full marks in every form and task', () => {
    for (const form of FORMS) {
      for (const t of tasks) {
        const s = scoreAnswer({ form, task: t, raw: perfectAnswer(form, t) });
        expect({ f: form.id, t: t.id, pass: s.pass, fidelity: s.fidelity, corrupt: s.corruptions.length, landed: s.landed }).toEqual({
          f: form.id,
          t: t.id,
          pass: true,
          fidelity: 1,
          corrupt: 0,
          landed: t.kind === 'edit' ? true : null,
        });
      }
    }
  });

  test('a tab and a form feed from single backslashes in JSON pass but are caught', () => {
    const s = scoreAnswer({ form: formA, task: task('t1'), raw: mistakeAnswer(formA, task('t1')) });
    expect(s.pass).toBe(true);
    expect(s.corruptions).toEqual([{ key: 'row.tanq.f', kind: 'control-char' }]);
    expect(s.fidelity).toBeLessThan(1);
  });

  test('doubled backslashes in line form pass but are caught', () => {
    const s = scoreAnswer({ form: formC, task: task('t1'), raw: mistakeAnswer(formC, task('t1')) });
    expect(s.corruptions).toEqual([{ key: 'row.tanq.f', kind: 'double-escape' }]);
  });

  test('a reply that does not parse gives the message and no credit', () => {
    const s = scoreAnswer({ form: formC, task: task('t2'), raw: mistakeAnswer(formC, task('t2')) });
    expect(s).toMatchObject({ pass: false, fidelity: 0, error: 'line 10: unknown word "edgez"; did you mean "edges"?' });
  });

  test('a stale index applies but does not land', () => {
    const s = scoreAnswer({ form: formA, task: task('edit-table-1'), raw: mistakeAnswer(formA, task('edit-table-1')) });
    expect(s).toMatchObject({ pass: true, landed: false });
  });

  test('size counts the raw reply', () => {
    const raw = perfectAnswer(formC, task('t3'));
    expect(scoreAnswer({ form: formC, task: task('t3'), raw }).chars).toBe(raw.length);
  });
});

test('one fence around the whole reply is removed, for every form alike', () => {
  expect(stripFence('```json\n[1]\n```')).toBe('[1]');
  expect(stripFence('  ~ col:f hidden  ')).toBe('~ col:f hidden');
});
