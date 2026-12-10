import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { statusForRejection } from '../src/http-result.js';

// `total_changed` (ADR 0070 Punkt 1) ist eine erwartbare Ablehnung mit eigenem Inhalt — der neuen Summe — und geht
// deshalb als 409 mit dem typisierten Ergebnis hinaus. Die Zuordnung steht ausdruecklich in `statusForRejection` und
// haengt nicht am `default`: Aendert jemand den Rueckfall, bleibt dieser Code bei 409 und verliert seine Summe nicht.

describe('statusForRejection — total_changed', () => {
  it('answers 409', () => {
    expect(statusForRejection('total_changed')).toBe(409);
  });

  it('names total_changed in its own case, not through the default', () => {
    const source = readFileSync(new URL('../src/http-result.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function statusForRejection');
    expect(start).toBeGreaterThanOrEqual(0);
    const body = source.slice(start, source.indexOf('\n}\n', start));
    const ownCase = body.indexOf("case 'total_changed':");
    expect(ownCase).toBeGreaterThanOrEqual(0);
    expect(ownCase).toBeLessThan(body.indexOf('default:'));
  });
});
