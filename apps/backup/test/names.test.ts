import { describe, expect, it } from 'vitest';
import {
  ENCRYPTED_SUFFIX,
  backupName,
  isBackupFileName,
  lastBackupAt,
  newestBackupName,
  parseBackupName,
  partialName,
} from '../src/names.ts';

// Der Stand des letzten Laufs steht nur in den Dateinamen (ADR 0062 D5): Name und Zeitpunkt müssen
// sich verlustfrei ineinander umrechnen lassen, und eine Datenbank darf nie die Dateien einer
// anderen für ihre eigenen halten.

describe('backupName', () => {
  it('marks the file as encrypted', () => {
    expect(ENCRYPTED_SUFFIX).toBe('.dump.age');
  });

  it('names the database and the UTC time to the second', () => {
    expect(backupName('fluvo', new Date('2026-11-16T01:00:00.000Z'))).toBe(
      'fluvo-fluvo-20261116T010000Z.dump.age',
    );
    expect(backupName('fluvo_pilot', new Date('2026-02-03T04:05:06.000Z'))).toBe(
      'fluvo-fluvo_pilot-20260203T040506Z.dump.age',
    );
  });

  it('uses UTC whatever offset the time was written with', () => {
    expect(backupName('fluvo', new Date('2026-07-01T03:30:05+02:00'))).toBe(
      'fluvo-fluvo-20260701T013005Z.dump.age',
    );
  });

  it('drops the milliseconds instead of rounding into the next second', () => {
    expect(backupName('fluvo', new Date('2026-11-16T01:00:00.999Z'))).toBe(
      'fluvo-fluvo-20261116T010000Z.dump.age',
    );
  });

  it.each(['', 'Fluvo', '1fluvo', 'fluvo-pilot', '../fluvo', 'fluvo/x', `f${'x'.repeat(63)}`])(
    'refuses the database name %j',
    (database) => {
      expect(() => backupName(database, new Date('2026-11-16T01:00:00Z'))).toThrow(Error);
    },
  );
});

describe('partialName', () => {
  it('appends .partial', () => {
    expect(partialName('fluvo-fluvo-20261116T010000Z.dump.age')).toBe(
      'fluvo-fluvo-20261116T010000Z.dump.age.partial',
    );
  });
});

describe('parseBackupName', () => {
  it('reads back the time of a name it produced', () => {
    const at = new Date('2026-11-16T01:02:03.000Z');
    expect(parseBackupName(backupName('fluvo_pilot', at), 'fluvo_pilot')?.toISOString()).toBe(
      at.toISOString(),
    );
  });

  it('reads the time from a literal name', () => {
    expect(parseBackupName('fluvo-fluvo-20261116T010000Z.dump.age', 'fluvo')?.toISOString()).toBe(
      '2026-11-16T01:00:00.000Z',
    );
  });

  it('does not take the backups of a database whose name starts the same', () => {
    expect(
      parseBackupName('fluvo-fluvo_pilot_x-20261116T010000Z.dump.age', 'fluvo_pilot'),
    ).toBeUndefined();
    expect(
      parseBackupName('fluvo-fluvo_pilot-20261116T010000Z.dump.age', 'fluvo_pilot_x'),
    ).toBeUndefined();
    expect(parseBackupName('fluvo-fluvo_pilot-20261116T010000Z.dump.age', 'fluvo')).toBeUndefined();
  });

  it.each([
    ['an unfinished file', 'fluvo-fluvo-20261116T010000Z.dump.age.partial'],
    ['an unencrypted dump', 'fluvo-fluvo-20261116T010000Z.dump'],
    ['an extra suffix', 'fluvo-fluvo-20261116T010000Z.dump.age.bak'],
    ['a path', 'backups/fluvo-fluvo-20261116T010000Z.dump.age'],
    ['a leading character', 'xfluvo-fluvo-20261116T010000Z.dump.age'],
    ['a missing zone', 'fluvo-fluvo-20261116T010000.dump.age'],
    ['a lower-case zone', 'fluvo-fluvo-20261116T010000z.dump.age'],
    ['milliseconds', 'fluvo-fluvo-20261116T010000123Z.dump.age'],
    ['a short date', 'fluvo-fluvo-2026116T010000Z.dump.age'],
    ['text instead of a time', 'fluvo-fluvo-latest.dump.age'],
    ['month 13', 'fluvo-fluvo-20261316T010000Z.dump.age'],
    ['hour 24', 'fluvo-fluvo-20261116T240000Z.dump.age'],
    ['30 February', 'fluvo-fluvo-20260230T010000Z.dump.age'],
    ['an unrelated file', 'notes.txt'],
    ['an empty name', ''],
  ])('ignores %s', (_case, name) => {
    expect(parseBackupName(name, 'fluvo')).toBeUndefined();
  });
});

describe('lastBackupAt', () => {
  it('returns the newest finished backup of the database', () => {
    expect(
      lastBackupAt(
        [
          'fluvo-fluvo-20261114T010000Z.dump.age',
          'fluvo-fluvo-20261116T010000Z.dump.age',
          'fluvo-fluvo-20261115T010000Z.dump.age',
        ],
        'fluvo',
      )?.toISOString(),
    ).toBe('2026-11-16T01:00:00.000Z');
  });

  it('does not depend on the order of the listing', () => {
    const names = [
      'fluvo-fluvo-20261116T010000Z.dump.age',
      'fluvo-fluvo-20261114T010000Z.dump.age',
      'fluvo-fluvo-20261115T010000Z.dump.age',
    ];
    expect(lastBackupAt(names, 'fluvo')?.toISOString()).toBe('2026-11-16T01:00:00.000Z');
    expect(lastBackupAt([...names].reverse(), 'fluvo')?.toISOString()).toBe(
      '2026-11-16T01:00:00.000Z',
    );
  });

  it('ignores a newer unfinished file', () => {
    expect(
      lastBackupAt(
        ['fluvo-fluvo-20261115T010000Z.dump.age', 'fluvo-fluvo-20261116T010000Z.dump.age.partial'],
        'fluvo',
      )?.toISOString(),
    ).toBe('2026-11-15T01:00:00.000Z');
  });

  it('ignores newer backups of other databases and foreign files', () => {
    expect(
      lastBackupAt(
        [
          'fluvo-fluvo-20261115T010000Z.dump.age',
          'fluvo-fluvo_test-20261116T010000Z.dump.age',
          'fluvo-fluvo-20261117T010000Z.dump',
          'lost+found',
        ],
        'fluvo',
      )?.toISOString(),
    ).toBe('2026-11-15T01:00:00.000Z');
  });

  it('has no last backup in an empty folder or one with only unfinished files', () => {
    expect(lastBackupAt([], 'fluvo')).toBeUndefined();
    expect(
      lastBackupAt(['fluvo-fluvo-20261116T010000Z.dump.age.partial'], 'fluvo'),
    ).toBeUndefined();
  });
});

// Im Ernstfall nennt der Betreiber eine Sicherung beim Namen (decrypt). Welche Datenbank sie hat, weiß
// der Container dann nicht; zugelassen ist trotzdem nur ein fertiger Sicherungsname, nie ein Pfad.
describe('isBackupFileName', () => {
  it.each([
    'fluvo-fluvo-20261116T010000Z.dump.age',
    'fluvo-fluvo_pilot-20260203T040506Z.dump.age',
    'fluvo-_x-20261116T010000Z.dump.age',
  ])('accepts the finished backup %j of any database', (name) => {
    expect(isBackupFileName(name)).toBe(true);
  });

  it.each([
    ['a path', 'backups/fluvo-fluvo-20261116T010000Z.dump.age'],
    ['an absolute path', '/backups/fluvo-fluvo-20261116T010000Z.dump.age'],
    ['a parent folder', '../fluvo-fluvo-20261116T010000Z.dump.age'],
    ['only a parent folder', '..'],
    ['a backslash path', 'x\\fluvo-fluvo-20261116T010000Z.dump.age'],
    ['an unfinished file', 'fluvo-fluvo-20261116T010000Z.dump.age.partial'],
    ['an unencrypted dump', 'fluvo-fluvo-20261116T010000Z.dump'],
    ['an upper-case database', 'fluvo-Fluvo-20261116T010000Z.dump.age'],
    ['a dash in the database', 'fluvo-fluvo-x-20261116T010000Z.dump.age'],
    ['no database', 'fluvo--20261116T010000Z.dump.age'],
    ['a database name over 63 characters', `fluvo-f${'x'.repeat(63)}-20261116T010000Z.dump.age`],
    ['30 February', 'fluvo-fluvo-20260230T010000Z.dump.age'],
    ['a trailing line break', 'fluvo-fluvo-20261116T010000Z.dump.age\n'],
    ['an unrelated file', 'notes.txt'],
    ['an empty name', ''],
  ])('refuses %s', (_case, name) => {
    expect(isBackupFileName(name)).toBe(false);
  });
});

// Holen der neuesten Sicherung vom zweiten Ort: Dort kann alles Mögliche liegen; maßgeblich ist nur
// der Zeitpunkt im Namen einer fertigen Sicherung.
describe('newestBackupName', () => {
  it('picks the newest finished backup by the time in its name, whatever the order', () => {
    expect(
      newestBackupName([
        'fluvo-fluvo-20261116T010000Z.dump.age',
        'fluvo-fluvo-20261118T010000Z.dump.age',
        'fluvo-fluvo-20261117T235959Z.dump.age',
      ]),
    ).toBe('fluvo-fluvo-20261118T010000Z.dump.age');
  });

  it('compares the time, not the name, across databases', () => {
    expect(
      newestBackupName([
        'fluvo-zzz-20261116T010000Z.dump.age',
        'fluvo-aaa-20261117T010000Z.dump.age',
      ]),
    ).toBe('fluvo-aaa-20261117T010000Z.dump.age');
  });

  it('ignores unfinished, foreign and malformed names even when they look newer', () => {
    expect(
      newestBackupName([
        'fluvo-fluvo-20261116T010000Z.dump.age',
        'fluvo-fluvo-20271116T010000Z.dump.age.partial',
        'fluvo-fluvo-20271116T010000Z.dump.age.bak',
        'fluvo-fluvo-20270230T010000Z.dump.age',
        'archive/fluvo-fluvo-20271116T010000Z.dump.age',
        'notes.txt',
      ]),
    ).toBe('fluvo-fluvo-20261116T010000Z.dump.age');
  });

  it('has none without a finished backup', () => {
    expect(newestBackupName([])).toBeUndefined();
    expect(
      newestBackupName(['notes.txt', 'fluvo-fluvo-20261116T010000Z.dump.age.partial']),
    ).toBeUndefined();
  });
});
