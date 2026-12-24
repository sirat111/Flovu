import { describe, expect, it } from 'vitest';
import { parseCutoff } from '../src/register/cutoff.ts';

// Zeitgrenze für das Löschregister nach einem Einbruch (ADR 0066 Abschnitt 7): nur UTC in einer festen Form, damit
// niemand unter Druck rät, welche Zeitzone gilt, und nie in der Zukunft — dort schlösse sie nichts aus.

const NOW = new Date('2026-11-20T12:00:00.000Z');

describe('parseCutoff', () => {
  it('reads a UTC time to the second', () => {
    expect(parseCutoff('2026-11-20T09:30:00Z', NOW)).toEqual(new Date('2026-11-20T09:30:00.000Z'));
    expect(parseCutoff('2026-11-20T12:00:00Z', NOW)).toEqual(NOW);
  });

  it.each([
    '',
    '2026-11-20',
    '2026-11-20T09:30Z',
    '2026-11-20T09:30:00',
    '2026-11-20T09:30:00.000Z',
    '2026-11-20T09:30:00+01:00',
    '2026-11-20 09:30:00Z',
    ' 2026-11-20T09:30:00Z',
    '20.11.2026 09:30',
    '2026-02-30T09:30:00Z',
    '2026-13-01T09:30:00Z',
    '2026-11-20T25:30:00Z',
  ])('refuses %j instead of guessing', (text) => {
    expect(parseCutoff(text, NOW)).toBeUndefined();
  });

  it('refuses a time in the future', () => {
    expect(parseCutoff('2026-11-20T12:00:01Z', NOW)).toBeUndefined();
  });
});
