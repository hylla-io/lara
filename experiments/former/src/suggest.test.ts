import { expect, test } from 'bun:test';
import { didYouMean, distance } from './suggest.ts';

test('distance counts single-letter edits', () => {
  expect(distance('hiden', 'hidden')).toBe(1);
  expect(distance('', 'abc')).toBe(3);
  expect(distance('same', 'same')).toBe(0);
});

test('did-you-mean offers only a close word', () => {
  expect(didYouMean('hiden', ['hidden', 'shown'])).toBe('; did you mean "hidden"?');
  expect(didYouMean('zebra', ['hidden', 'shown'])).toBe('');
  expect(didYouMean('b', ['a'])).toBe('');
});
