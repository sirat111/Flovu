import { describe, expect, it } from 'vitest';
import { scriptFromArgs } from './throwaway-db.mjs';

// Gegen die Wegwerf-Datenbank läuft nur, was in der festen Liste steht: ohne Argument die Prüfkette, sonst die
// Vorführung des Meldewegs oder der Tagespreis-Angebote oder die Ende-zu-Ende-Tests. Ein anderes Skript — etwa
// eines, das die Umgebungsdatei liest — wird abgewiesen.
describe('scriptFromArgs', () => {
  it('runs the check chain without an argument', () => {
    expect(scriptFromArgs([])).toBe('check');
  });

  it('runs the demo of the error report path when named', () => {
    expect(scriptFromArgs(['demo:meldeweg'])).toBe('demo:meldeweg');
  });

  it('runs the demo of the daily-price offers when named', () => {
    expect(scriptFromArgs(['demo:angebote'])).toBe('demo:angebote');
  });

  it('runs the end-to-end tests when named', () => {
    expect(scriptFromArgs(['test:e2e'])).toBe('test:e2e');
  });

  it('refuses any other script and more than one argument', () => {
    expect(scriptFromArgs(['demo'])).toBeNull();
    expect(scriptFromArgs(['seed'])).toBeNull();
    expect(scriptFromArgs(['check', 'demo:meldeweg'])).toBeNull();
    expect(scriptFromArgs(['demo:angebote', 'demo:meldeweg'])).toBeNull();
  });
});
