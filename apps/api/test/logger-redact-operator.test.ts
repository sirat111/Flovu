import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Zweite Sicherung fuer die Felder der Betreiber-Anmeldung (ADR 0070, Regel 8): Gelangt ein Objekt mit Passwort,
// Kontoname, Passwort-Hash, verschluesseltem Geheimnis oder gesetztem Cookie in einen Logaufruf, schwaerzt der Logger
// es nach dem Feldnamen, oben und eine Ebene tiefer. `code` bleibt lesbar: Unter diesem Namen stehen im Log
// SQLSTATE und Pruefcodes, die einen Fehler auffindbar machen.

const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };

const OPERATOR_FIELDS = {
  password: 'erfundenes Betreiber Passwort 01',
  login: 'betrieb.erfunden',
  password_hash: 'scrypt$erfundener$hash',
  totp_secret_enc: 'v1$erfundenes$geheimnis',
  'set-cookie': '__Host-flovu_operator=erfundene sitzung',
} as const;

async function loggedLines(write: (log: ReturnType<typeof buildApp>['log']) => void) {
  const lines: string[] = [];
  const app = buildApp({
    deps: reachableDatabase,
    log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
  });
  try {
    write(app.log);
  } finally {
    await app.close();
  }
  return lines.map((line) => line.replace(/"time":\d+,?/, '')).join('\n');
}

describe('apps/api logger redacts the operator sign-in fields by name', () => {
  it('at the top level and one level deep', async () => {
    const log = await loggedLines((logger) => {
      logger.info({ ...OPERATOR_FIELDS }, 'careless operator call');
      logger.warn({ body: { ...OPERATOR_FIELDS }, headers: { ...OPERATOR_FIELDS } }, 'nested');
    });
    expect(log).toContain('careless operator call');
    for (const secret of Object.values(OPERATOR_FIELDS)) expect(log).not.toContain(secret);
  });

  it('keeps a check code readable', async () => {
    const log = await loggedLines((logger) => {
      logger.warn({ issue: { code: 'too_small' } }, 'invalid input');
    });
    expect(log).toContain('"code":"too_small"');
  });
});
