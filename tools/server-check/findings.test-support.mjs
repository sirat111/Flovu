import { expect } from 'vitest';

// Befunde sind freier Text. Verlangt wird nur, dass jeder Befund den betroffenen Dienst bzw. das Netz
// und den Schlüssel nennt (Groß-/Kleinschreibung egal) — so bleibt der Wortlaut frei, und eine Abweichung
// zieht keine fremden Befunde nach sich.
export function naming(...terms) {
  return expect.stringMatching(
    new RegExp(terms.map((term) => `(?=[\\s\\S]*(?:${term}))`).join(''), 'i'),
  );
}

export function expectOnly(findings, ...terms) {
  expect(findings.length).toBeGreaterThan(0);
  expect(findings).toEqual(findings.map(() => naming(...terms)));
}
