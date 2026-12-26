import { describe, expect, it } from 'vitest';
import {
  RULE_FILES,
  RULES_LIMIT,
  SKILL_LIMIT,
  SKILL_LIMITS,
  budgets,
  checkBudgets,
  countWords,
  nearLimit,
} from './doc-budget.mjs';

const words = (n) => Array.from({ length: n }, () => 'wort').join(' ');
const short = (files = {}) => ({
  ...Object.fromEntries(
    budgets([])
      .flatMap((b) => b.files)
      .map((file) => [file, 'kurz']),
  ),
  ...files,
});
const check = (texts) => checkBudgets(budgets(Object.keys(texts)), (file) => texts[file]);
const near = (texts) => nearLimit(budgets(Object.keys(texts)), (file) => texts[file]);
const limitOf = (name) => budgets([]).find((b) => b.name === name).limit;

const ROADMAP = 'docs/roadmap.md';
const SKILL = '.claude/skills/some-topic/SKILL.md';

describe('countWords', () => {
  it('counts words separated by any whitespace', () => {
    expect(countWords('  eins zwei\n\ndrei\tvier ')).toBe(4);
  });

  it('counts an empty text as zero words', () => {
    expect(countWords(' \n ')).toBe(0);
  });
});

describe('a single file', () => {
  const limit = limitOf(ROADMAP);

  it('is fine exactly at its limit and reported one word above', () => {
    expect(check(short({ [ROADMAP]: words(limit) }))).toEqual([]);
    expect(check(short({ [ROADMAP]: words(limit + 1) }))).toEqual([
      { name: ROADMAP, words: limit + 1, limit },
    ]);
  });

  it('is reported when missing, so renaming it cannot switch the check off', () => {
    const texts = short();
    delete texts[ROADMAP];
    expect(check(texts)).toEqual([{ name: ROADMAP, words: null, limit }]);
  });
});

describe('the files every session reads', () => {
  const rule = (name) => `.claude/rules/${name}.md`;
  const together = (texts) => check(texts).filter((v) => v.name === RULE_FILES);
  const base = { 'CLAUDE.md': words(100), '.claude/agents/jarvis.md': words(200) };

  it('share one limit, whichever of them grows', () => {
    expect(together(short({ ...base, [rule('git')]: words(RULES_LIMIT - 300) }))).toEqual([]);
    expect(together(short({ ...base, [rule('git')]: words(RULES_LIMIT - 299) }))).toEqual([
      { name: RULE_FILES, words: RULES_LIMIT + 1, limit: RULES_LIMIT },
    ]);
  });

  it('include a new rule file without being listed, because every session loads it', () => {
    const texts = short({
      ...base,
      [rule('git')]: words(RULES_LIMIT - 300),
      [rule('brand-new')]: 'eins mehr',
    });
    expect(together(texts)).toEqual([
      { name: RULE_FILES, words: RULES_LIMIT + 2, limit: RULES_LIMIT },
    ]);
  });

  it('include rule files in subfolders, which load just the same', () => {
    const texts = short({
      ...base,
      [rule('git')]: words(RULES_LIMIT - 300),
      [rule('sub/deeper')]: 'eins mehr',
    });
    expect(together(texts)).toEqual([
      { name: RULE_FILES, words: RULES_LIMIT + 2, limit: RULES_LIMIT },
    ]);
  });

  it('are reported when no rule file is found, so moving the folder cannot switch the check off', () => {
    expect(checkBudgets(budgets(Object.keys(base)), (file) => base[file])).toContainEqual({
      name: RULE_FILES,
      words: null,
      limit: RULES_LIMIT,
    });
  });

  it('do not include other agents or skills, which load only when needed', () => {
    expect(
      together(
        short({ '.claude/agents/planner.md': words(RULES_LIMIT), [SKILL]: words(SKILL_LIMIT) }),
      ),
    ).toEqual([]);
  });
});

describe('a skill', () => {
  it('has the common limit without being listed', () => {
    expect(check(short({ [SKILL]: words(SKILL_LIMIT) }))).toEqual([]);
    expect(check(short({ [SKILL]: words(SKILL_LIMIT + 1) }))).toEqual([
      { name: SKILL, words: SKILL_LIMIT + 1, limit: SKILL_LIMIT },
    ]);
  });

  it('is reported when no skill is found, so moving the folder cannot switch the check off', () => {
    const missing = checkBudgets(budgets([]), (file) =>
      file.includes('skills') ? undefined : 'kurz',
    );
    expect(missing).toEqual([{ name: '.claude/skills/', words: null, limit: SKILL_LIMIT }]);
  });

  it('may have a limit of its own', () => {
    const [[file, limit]] = Object.entries(SKILL_LIMITS);
    expect(limit).toBeGreaterThan(SKILL_LIMIT);
    expect(check(short({ [file]: words(limit) }))).toEqual([]);
    expect(check(short({ [file]: words(limit + 1) }))).toEqual([
      { name: file, words: limit + 1, limit },
    ]);
  });

  it('keeps its reference files without a limit: they are read one at a time', () => {
    expect(
      check(short({ '.claude/skills/some-topic/referenz/detail.md': words(SKILL_LIMIT * 2) })),
    ).toEqual([]);
  });
});

describe('nearLimit', () => {
  const limit = limitOf(ROADMAP);
  const roadmapWith = (n) => near(short({ [ROADMAP]: words(n) }));

  it('warns from 90 percent of a limit up to the limit itself', () => {
    const warning = (n) => [{ name: ROADMAP, words: n, limit }];
    expect(roadmapWith(limit * 0.9 - 1)).toEqual([]);
    expect(roadmapWith(limit * 0.9)).toEqual(warning(limit * 0.9));
    expect(roadmapWith(limit)).toEqual(warning(limit));
  });

  it('leaves files over the limit and missing files to the check itself', () => {
    expect(roadmapWith(limit + 1)).toEqual([]);
    expect(near({})).toEqual([]);
  });
});
