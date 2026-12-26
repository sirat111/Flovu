import { describe, expect, it } from 'vitest';
import { readQuestions } from './questions.mjs';

const isOpen = (title) => readQuestions(`# Fragen\n\n### ${title}\nText\n`)[0].open;

describe('readQuestions', () => {
  it('lists every question by its heading, with either line ending', () => {
    expect(
      readQuestions('# Fragen\r\n\r\n### Q1 · Eins\r\nText\r\n### Q2 · Zwei ✅ beantwortet\r\n'),
    ).toEqual([
      { title: 'Q1 · Eins', open: true },
      { title: 'Q2 · Zwei ✅ beantwortet', open: false },
    ]);
  });

  it.each([
    'Q1 · Kein Leseweg zu erledigten Bestellungen vom Vortag',
    'Q2 · Restaurant (geschlossen am Feiertag): Welche Ansage?',
    'Q3 · Anruf nach Ladenschluss — beantwortet die KI ihn?',
    'Q4 · Kommt die Nummer an? (teilweise beantwortet)',
  ])('keeps a question without the tick open, whatever its words say: %s', (title) => {
    expect(isOpen(title)).toBe(true);
  });

  it('does not take the next line for the title of an empty heading', () => {
    expect(readQuestions('### \nText\n### Q1 · Eins\n').map(({ title }) => title)).toEqual([
      '',
      'Q1 · Eins',
    ]);
  });

  it('takes the tick anywhere in the heading as the answer', () => {
    expect(isOpen('Q1 · Statuskette ✅ beantwortet (ADR 0010)')).toBe(false);
    expect(isOpen('Q2 · Geschlossener Geschäftstag — ✅ erledigt')).toBe(false);
  });
});
