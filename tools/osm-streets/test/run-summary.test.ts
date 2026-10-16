import { describe, expect, it } from 'vitest';
// Nachbesserung B2 (AP-034, Pruefrunde 1): Eine PLZ ohne einzige Strasse oder verworfene Zeilen
// duerfen am Ende eines Laufs nicht untergehen. Die Auswertung listet sie auf (nur PLZ und Zaehler,
// keine Strassennamen) und verlangt einen Exit-Code ungleich 0.
import { summarizeRun } from '../src/run-summary.js';

describe('summarizeRun', () => {
  it('passes a clean run with exit code 0', () => {
    const summary = summarizeRun([
      { postalCode: '10115', accepted: 12, rejected: 0 },
      { postalCode: '74405', accepted: 30, rejected: 0 },
    ]);
    expect(summary.exitCode).toBe(0);
  });

  it('lists postal codes with zero streets and fails the run', () => {
    const summary = summarizeRun([
      { postalCode: '10115', accepted: 12, rejected: 0 },
      { postalCode: '99998', accepted: 0, rejected: 0 },
      { postalCode: '99999', accepted: 0, rejected: 0 },
    ]);
    expect(summary.exitCode).not.toBe(0);
    expect(summary.lines.join('\n')).toContain('Diese PLZ ergaben 0 Straßen: 99998, 99999');
  });

  it('reports rejected rows per postal code as counts and fails the run', () => {
    const summary = summarizeRun([
      { postalCode: '10115', accepted: 12, rejected: 2 },
      { postalCode: '74405', accepted: 30, rejected: 0 },
    ]);
    expect(summary.exitCode).not.toBe(0);
    const text = summary.lines.join('\n');
    expect(text).toContain('10115: 2 Zeilen verworfen');
    expect(text).not.toContain('74405: 0');
  });
});
