import { describe, expect, it } from 'vitest';
import { filesToRemove } from '../src/retention.ts';

// Aufräumen im Ordner des Containers: alte Sicherungen nach der Aufbewahrungsfrist weg, Reste
// abgebrochener Läufe weg. Die jüngste fertige Sicherung bleibt über die Aufbewahrung hinaus (sonst
// stünde der Server nach einer längeren Störung ohne jede da), aber nie über die Höchstdauer (Q10).
// Nie wird eine Datei angefasst, die nicht sicher von hier stammt.

const NOW = new Date('2026-11-16T12:00:00Z');
const KEEP = 30 * 86_400;
const LIMITS = { keepSeconds: KEEP, maxSeconds: 40 * 86_400 };

const sorted = (names: readonly string[]): string[] => [...names].sort();

describe('filesToRemove', () => {
  it('removes finished backups older than the retention and keeps younger ones', () => {
    const names = [
      'fluvo-fluvo-20261001T010000Z.dump.age',
      'fluvo-fluvo-20261017T115959Z.dump.age',
      'fluvo-fluvo-20261017T120000Z.dump.age',
      'fluvo-fluvo-20261116T010000Z.dump.age',
    ];
    expect(sorted(filesToRemove(names, 'fluvo', NOW, LIMITS))).toEqual([
      'fluvo-fluvo-20261001T010000Z.dump.age',
      'fluvo-fluvo-20261017T115959Z.dump.age',
    ]);
  });

  it('keeps a backup exactly as old as the retention', () => {
    expect(
      filesToRemove(
        ['fluvo-fluvo-20261017T120000Z.dump.age', 'fluvo-fluvo-20261116T010000Z.dump.age'],
        'fluvo',
        NOW,
        LIMITS,
      ),
    ).toEqual([]);
  });

  it('keeps the youngest finished backup past the retention while it is within the maximum', () => {
    expect(
      sorted(
        filesToRemove(
          ['fluvo-fluvo-20261012T010000Z.dump.age', 'fluvo-fluvo-20261011T010000Z.dump.age'],
          'fluvo',
          NOW,
          LIMITS,
        ),
      ),
    ).toEqual(['fluvo-fluvo-20261011T010000Z.dump.age']);
  });

  it('removes even the youngest finished backup once it is older than the maximum', () => {
    expect(filesToRemove(['fluvo-fluvo-20261007T115959Z.dump.age'], 'fluvo', NOW, LIMITS)).toEqual([
      'fluvo-fluvo-20261007T115959Z.dump.age',
    ]);
    expect(filesToRemove(['fluvo-fluvo-20261007T120000Z.dump.age'], 'fluvo', NOW, LIMITS)).toEqual(
      [],
    );
  });

  it('removes unfinished files of the database, however young', () => {
    expect(
      sorted(
        filesToRemove(
          [
            'fluvo-fluvo-20261116T010000Z.dump.age',
            'fluvo-fluvo-20261116T115900Z.dump.age.partial',
            'fluvo-fluvo-20261020T010000Z.dump.age.partial',
          ],
          'fluvo',
          NOW,
          LIMITS,
        ),
      ),
    ).toEqual([
      'fluvo-fluvo-20261020T010000Z.dump.age.partial',
      'fluvo-fluvo-20261116T115900Z.dump.age.partial',
    ]);
  });

  it('does not count an unfinished file as the youngest backup', () => {
    // Die jüngste FERTIGE Sicherung bleibt, auch wenn ein jüngerer Rest daneben liegt.
    expect(
      sorted(
        filesToRemove(
          [
            'fluvo-fluvo-20261010T010000Z.dump.age',
            'fluvo-fluvo-20261116T010000Z.dump.age.partial',
          ],
          'fluvo',
          NOW,
          LIMITS,
        ),
      ),
    ).toEqual(['fluvo-fluvo-20261116T010000Z.dump.age.partial']);
  });

  it('leaves files alone that are not backups of this folder', () => {
    const foreign = [
      'notes.txt',
      'lost+found',
      '.partial',
      'fluvo-fluvo-20200101T010000Z.dump',
      'fluvo-fluvo-20200101T010000Z.dump.partial',
      'fluvo-fluvo-20200101T010000Z.dump.age.bak',
      'fluvo-fluvo-latest.dump.age',
      'fluvo-fluvo-latest.dump.age.partial',
      'old-fluvo-fluvo-20200101T010000Z.dump.age',
    ];
    expect(
      filesToRemove([...foreign, 'fluvo-fluvo-20261116T010000Z.dump.age'], 'fluvo', NOW, LIMITS),
    ).toEqual([]);
  });

  it('leaves the backups and unfinished files of other databases alone', () => {
    const others = [
      'fluvo-fluvo_test-20200101T010000Z.dump.age',
      'fluvo-fluvo_test-20200102T010000Z.dump.age',
      'fluvo-fluvo_test-20261116T010000Z.dump.age.partial',
      'fluvo-fluvo_x-20200101T010000Z.dump.age',
      'fluvo-other-20200101T010000Z.dump.age.partial',
    ];
    expect(
      filesToRemove([...others, 'fluvo-fluvo-20261116T010000Z.dump.age'], 'fluvo', NOW, LIMITS),
    ).toEqual([]);
  });

  it('does not depend on the order of the listing', () => {
    const names = [
      'fluvo-fluvo-20260901T010000Z.dump.age',
      'fluvo-fluvo-20261116T010000Z.dump.age',
      'fluvo-fluvo-20260902T010000Z.dump.age',
      'fluvo-fluvo-20261116T020000Z.dump.age.partial',
    ];
    const expected = [
      'fluvo-fluvo-20260901T010000Z.dump.age',
      'fluvo-fluvo-20260902T010000Z.dump.age',
      'fluvo-fluvo-20261116T020000Z.dump.age.partial',
    ];
    expect(sorted(filesToRemove(names, 'fluvo', NOW, LIMITS))).toEqual(expected);
    expect(sorted(filesToRemove([...names].reverse(), 'fluvo', NOW, LIMITS))).toEqual(expected);
  });

  it('removes nothing from an empty folder', () => {
    expect(filesToRemove([], 'fluvo', NOW, LIMITS)).toEqual([]);
  });
});
