import { describe, expect, it } from 'vitest';
import { parseDatabaseTlsEnv } from '@fluvo/schemas';

// TLS zur Datenbank (Q32): eine Einstellung für alle Wege zur Datenbank. `off` ist der Standard und
// heißt ausdrücklich „ohne TLS“; `verify-full` verschlüsselt und prüft Zertifikat und Rechnernamen
// gegen die genannte Stelle. Ein Modus, der verschlüsselt, ohne zu prüfen, ist nicht wählbar. Ein
// Problem nennt nur den Variablennamen, nie den Wert — auch keinen Pfad. Erfundene Pfade.

const CA_FILE = '/run/fluvo-beispiel/ca-erfunden.pem';

describe('parseDatabaseTlsEnv', () => {
  it('is off without any setting', () => {
    expect(parseDatabaseTlsEnv({})).toEqual({ ok: true, tls: { mode: 'off' } });
  });

  it('is off when set to off', () => {
    expect(parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'off' })).toEqual({
      ok: true,
      tls: { mode: 'off' },
    });
  });

  // Eine Umgebungsdatei mit leerer Zeile `FLOVU_PG_TLS=` soll nicht am Start scheitern.
  it('takes empty values as not set', () => {
    expect(parseDatabaseTlsEnv({ FLOVU_PG_TLS: '', FLOVU_PG_TLS_CA_FILE: '' })).toEqual({
      ok: true,
      tls: { mode: 'off' },
    });
  });

  it('verifies against the named certificate authority with verify-full', () => {
    expect(
      parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'verify-full', FLOVU_PG_TLS_CA_FILE: CA_FILE }),
    ).toEqual({ ok: true, tls: { mode: 'verify-full', caFile: CA_FILE } });
  });

  // `require`, `prefer` und `verify-ca` verschlüsseln, ohne den Rechnernamen (oder gar nichts) zu
  // prüfen; `disable` ist ein zweiter Name für `off`. Nichts davon wird still umgedeutet.
  it.each(['require', 'prefer', 'allow', 'verify-ca', 'disable', 'on', 'VERIFY-FULL', 'Off'])(
    'refuses the mode %s and names only the variable',
    (mode) => {
      const result = parseDatabaseTlsEnv({ FLOVU_PG_TLS: mode, FLOVU_PG_TLS_CA_FILE: CA_FILE });
      expect(result).toEqual({ ok: false, fields: ['FLOVU_PG_TLS'] });
    },
  );

  it('requires the certificate file with verify-full', () => {
    expect(parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'verify-full' })).toEqual({
      ok: false,
      fields: ['FLOVU_PG_TLS_CA_FILE'],
    });
    expect(parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'verify-full', FLOVU_PG_TLS_CA_FILE: '' })).toEqual({
      ok: false,
      fields: ['FLOVU_PG_TLS_CA_FILE'],
    });
  });

  // Eine Zertifikatsdatei ohne `verify-full` deutet auf einen Tippfehler im Modus: lieber laut.
  it('refuses a certificate file when TLS is off', () => {
    expect(parseDatabaseTlsEnv({ FLOVU_PG_TLS_CA_FILE: CA_FILE })).toEqual({
      ok: false,
      fields: ['FLOVU_PG_TLS_CA_FILE'],
    });
    expect(parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'off', FLOVU_PG_TLS_CA_FILE: CA_FILE })).toEqual({
      ok: false,
      fields: ['FLOVU_PG_TLS_CA_FILE'],
    });
  });

  it('never carries a value or path in a refusal', () => {
    const results = [
      parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'verify-ca-erfunden', FLOVU_PG_TLS_CA_FILE: CA_FILE }),
      parseDatabaseTlsEnv({ FLOVU_PG_TLS: 'off', FLOVU_PG_TLS_CA_FILE: CA_FILE }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      const text = JSON.stringify(result);
      expect(text).not.toContain('verify-ca-erfunden');
      expect(text).not.toContain(CA_FILE);
    }
  });
});
