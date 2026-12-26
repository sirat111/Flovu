import { describe, expect, it } from 'vitest';
import { invocationFromArgs, scriptFromArgs } from './throwaway-db.mjs';

// Gegen die Wegwerf-Datenbank läuft nur, was in der festen Liste steht: ohne Argument die Prüfkette, sonst die
// Vorführung des Meldewegs oder der Tagespreis-Angebote, die Ende-zu-Ende-Tests, die Datenbank-Tests oder die App
// mit Testdaten zum Ansehen. Ein anderes Skript — etwa eines, das die Umgebungsdatei liest — wird abgewiesen.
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

  it('runs the demo of the onboarding path when named', () => {
    expect(scriptFromArgs(['demo:onboarding'])).toBe('demo:onboarding');
  });

  it('runs the demo of the voice checks when named', () => {
    expect(scriptFromArgs(['demo:voice'])).toBe('demo:voice');
  });

  it('runs the demo of the Retell inputs when named', () => {
    expect(scriptFromArgs(['demo:voice-retell'])).toBe('demo:voice-retell');
  });

  it('runs the demo of the voice agent setup when named', () => {
    expect(scriptFromArgs(['demo:voice-agent'])).toBe('demo:voice-agent');
  });

  it('runs the demo of the AI intake switch when named', () => {
    expect(scriptFromArgs(['demo:voice-intake'])).toBe('demo:voice-intake');
  });

  it('runs the end-to-end tests when named', () => {
    expect(scriptFromArgs(['test:e2e'])).toBe('test:e2e');
  });

  it('runs the database tests when named', () => {
    expect(scriptFromArgs(['test:db'])).toBe('test:db');
  });

  it('measures the coverage when named, without further arguments', () => {
    expect(scriptFromArgs(['test:coverage'])).toBe('test:coverage');
    expect(invocationFromArgs(['test:coverage', 'apps/api/test/x.db.test.ts'])).toBeNull();
  });

  it('serves the app with test data for a demo when named', () => {
    expect(scriptFromArgs(['serve:e2e:env'])).toBe('serve:e2e:env');
  });

  it('serves the app with test data and a registered printer when named', () => {
    expect(scriptFromArgs(['serve:printer:env'])).toBe('serve:printer:env');
  });

  it('serves the app with callback tickets when named', () => {
    expect(scriptFromArgs(['serve:callbacks:env'])).toBe('serve:callbacks:env');
  });

  it('serves both apps with the operator area and a demo operator account when named', () => {
    expect(scriptFromArgs(['serve:betreiber:env'])).toBe('serve:betreiber:env');
    expect(invocationFromArgs(['serve:betreiber:env', 'e2e/x.spec.ts'])).toBeNull();
  });

  it('refuses any other script and more than one argument', () => {
    expect(scriptFromArgs(['demo'])).toBeNull();
    expect(scriptFromArgs(['seed'])).toBeNull();
    expect(scriptFromArgs(['check', 'demo:meldeweg'])).toBeNull();
    expect(scriptFromArgs(['demo:angebote', 'demo:meldeweg'])).toBeNull();
  });
});

// Einzelne Ende-zu-Ende-Dateien: Nach `test:e2e` dürfen Spec-Dateien unter `e2e/` folgen, die an Playwright gehen.
// pnpm hängt sie an eine Befehlszeile, die eine Shell ausführt; darum nur Pfade aus harmlosen Zeichen.
describe('invocationFromArgs', () => {
  it('passes nothing extra without further arguments', () => {
    expect(invocationFromArgs([])).toEqual({ script: 'check', extra: [] });
    expect(invocationFromArgs(['test:e2e'])).toEqual({ script: 'test:e2e', extra: [] });
  });

  it('passes spec files under e2e/ to the end-to-end tests, with an optional line', () => {
    expect(
      invocationFromArgs(['test:e2e', 'e2e/kombi-annahme.spec.ts', 'e2e/heute.spec.ts:42']),
    ).toEqual({
      script: 'test:e2e',
      extra: ['e2e/kombi-annahme.spec.ts', 'e2e/heute.spec.ts:42'],
    });
  });

  it('skips a leading -- and turns Windows separators into slashes', () => {
    expect(invocationFromArgs(['test:e2e', '--', 'e2e\\inhaber-kombi.spec.ts'])).toEqual({
      script: 'test:e2e',
      extra: ['e2e/inhaber-kombi.spec.ts'],
    });
  });

  it('refuses arguments for any other script', () => {
    expect(invocationFromArgs(['check', 'e2e/heute.spec.ts'])).toBeNull();
    expect(invocationFromArgs(['serve:e2e:env', 'e2e/heute.spec.ts'])).toBeNull();
  });

  it('refuses anything that is not a spec file under e2e/', () => {
    for (const arg of [
      'e2e/heute.spec.ts; rm -rf .',
      'e2e/heute.spec.ts && echo',
      'e2e/../package.json',
      'e2e/../e2e/heute.spec.ts',
      'apps/api/test/x.spec.ts',
      '--grep=Kombi',
      'e2e/heute.ts',
      'e2e/$(whoami).spec.ts',
      'e2e/a b.spec.ts',
    ]) {
      expect(invocationFromArgs(['test:e2e', arg]), arg).toBeNull();
    }
  });
});

// Einzelne Datenbank-Testdateien: Nach `test:db` dürfen `.db.test.ts`-Dateien unter `apps/` oder `packages/`
// folgen, die an Vitest gehen — dieselbe Befehlszeile über eine Shell, darum dieselbe Strenge wie oben.
describe('invocationFromArgs for database test files', () => {
  it('passes nothing extra without further arguments', () => {
    expect(invocationFromArgs(['test:db'])).toEqual({ script: 'test:db', extra: [] });
  });

  it('passes database test files under apps/ and packages/ to the database tests', () => {
    expect(
      invocationFromArgs([
        'test:db',
        'apps/api/test/streets-search-throttle.db.test.ts',
        'packages/db/test/tenant-isolation.db.test.ts',
      ]),
    ).toEqual({
      script: 'test:db',
      extra: [
        'apps/api/test/streets-search-throttle.db.test.ts',
        'packages/db/test/tenant-isolation.db.test.ts',
      ],
    });
  });

  it('skips a leading -- and turns Windows separators into slashes', () => {
    expect(
      invocationFromArgs([
        'test:db',
        '--',
        'apps\\api\\test\\printing-cloudprnt-throttle.db.test.ts',
      ]),
    ).toEqual({
      script: 'test:db',
      extra: ['apps/api/test/printing-cloudprnt-throttle.db.test.ts'],
    });
  });

  it('refuses database test files for any other script', () => {
    expect(invocationFromArgs(['check', 'apps/api/test/x.db.test.ts'])).toBeNull();
    expect(invocationFromArgs(['test:e2e', 'apps/api/test/x.db.test.ts'])).toBeNull();
  });

  it('refuses anything that is not a database test file under apps/ or packages/', () => {
    for (const arg of [
      'apps/api/test/x.db.test.ts; rm -rf .',
      'apps/api/test/x.db.test.ts && echo',
      'apps/../package.json',
      'apps/api/../../tools/x.db.test.ts',
      'apps/api/test/x.test.ts',
      'apps/api/test/x.db.test.ts:42',
      'tools/throwaway-db/x.db.test.ts',
      'e2e/heute.spec.ts',
      '/apps/api/test/x.db.test.ts',
      '--project=unit',
      'apps/api/test/$(whoami).db.test.ts',
      'apps/api/test/a b.db.test.ts',
    ]) {
      expect(invocationFromArgs(['test:db', arg]), arg).toBeNull();
    }
  });
});
