import { describe, expect, it } from 'vitest';
import { isLockConflict, isLockTimeout } from '@fluvo/db';

// Ein Sperrkonflikt ist gefahrlos wiederholbar: Die Transaktion ist zurueckgerollt, nichts ist geschrieben. Dazu
// gehoert die abgelaufene Sperrfrist (55P03) und die Verklemmung, die PostgreSQL mit 40P01 aufloest. Auch der Fehler
// eines Treibers, den drizzle einwickelt, zaehlt. Unit-Test ohne Datenbank.

describe('isLockConflict', () => {
  it.each(['55P03', '40P01'])('takes %s for a lock conflict, also when wrapped', (code) => {
    expect(isLockConflict(Object.assign(new Error('lock'), { code }))).toBe(true);
    expect(isLockConflict(Object.assign(new Error('wrapped'), { cause: { code } }))).toBe(true);
  });

  it.each(['57014', '23505', '40001', undefined])('does not take %s for one', (code) => {
    expect(isLockConflict(Object.assign(new Error('other'), { code }))).toBe(false);
  });

  it('leaves isLockTimeout to the lock timeout alone', () => {
    expect(isLockTimeout(Object.assign(new Error('deadlock'), { code: '40P01' }))).toBe(false);
  });
});
