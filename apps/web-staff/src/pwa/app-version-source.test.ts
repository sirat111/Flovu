import { describe, expect, it, vi } from 'vitest';
import { resolveAppVersion } from './app-version-source';

// Woher die sichtbare Fassungskennung beim Bauen kommt: ausdrücklich gesetzt, sonst der kurze Git-Stand,
// sonst `dev`. Der Wert landet im ausgelieferten Bündel; darum wird er eng geprüft.

const NO_GIT = () => null;

describe('resolveAppVersion', () => {
  it('nimmt den gesetzten Wert vor dem Git-Stand', () => {
    const readGit = vi.fn(() => 'abc1234');
    expect(resolveAppVersion('2026.11.05-1', readGit)).toBe('2026.11.05-1');
    expect(readGit).not.toHaveBeenCalled();
  });

  it('fällt ohne gesetzten Wert auf den Git-Stand zurück', () => {
    expect(resolveAppVersion(undefined, () => 'abc1234')).toBe('abc1234');
  });

  it('behandelt einen leeren Wert wie keinen', () => {
    expect(resolveAppVersion('', () => 'abc1234')).toBe('abc1234');
    expect(resolveAppVersion('   ', () => 'abc1234')).toBe('abc1234');
  });

  it('fällt ohne beides auf dev zurück', () => {
    expect(resolveAppVersion(undefined, NO_GIT)).toBe('dev');
  });

  it('nimmt einen unbrauchbaren Git-Stand nicht in die Oberfläche', () => {
    expect(resolveAppVersion(undefined, () => 'fatal: not a git repository')).toBe('dev');
  });

  it.each(['mit leerzeichen', '<script>', 'a/b', 'x'.repeat(41), 'name@example.invalid'])(
    'lehnt den gesetzten Wert %s beim Bauen ab, ohne ihn zu nennen',
    (value) => {
      let message = '';
      try {
        resolveAppVersion(value, NO_GIT);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toContain('FLOVU_APP_VERSION');
      expect(message).not.toContain(value);
    },
  );
});
