import { describe, expect, it } from 'vitest';
import { BUDGETS, checkBudgets, countWords } from './doc-budget.mjs';

const filesWith = (texts) => (file) => texts[file];
const words = (n) => Array.from({ length: n }, () => 'wort').join(' ');
const allAtLimit = () => Object.fromEntries(Object.entries(BUDGETS).map(([file, limit]) => [file, words(limit)]));

describe('countWords', () => {
  it('counts words separated by any whitespace', () => {
    expect(countWords('  eins zwei\n\ndrei\tvier ')).toBe(4);
  });

  it('counts an empty text as zero words', () => {
    expect(countWords(' \n ')).toBe(0);
  });
});

describe('checkBudgets', () => {
  it('accepts every file exactly at its limit', () => {
    expect(checkBudgets(filesWith(allAtLimit()))).toEqual([]);
  });

  it('reports a file one word over its limit', () => {
    const texts = allAtLimit();
    const limit = BUDGETS['docs/roadmap.md'];
    texts['docs/roadmap.md'] = words(limit + 1);
    expect(checkBudgets(filesWith(texts))).toEqual([{ file: 'docs/roadmap.md', words: limit + 1, limit }]);
  });

  it('reports a missing file, so renaming it cannot switch the check off', () => {
    const texts = allAtLimit();
    delete texts['docs/roadmap.md'];
    expect(checkBudgets(filesWith(texts))).toEqual([
      { file: 'docs/roadmap.md', words: null, limit: BUDGETS['docs/roadmap.md'] },
    ]);
  });
});
