import { describe, expect, it } from 'vitest';
// Der Betreiber-Zugang prüft seine Umgebung selbst (ADR 0069 A). Anders als der Laufzeit-Pool kennt er
// keine Standardwerte, auch nicht mit Testkennzeichen, und weicht nie auf die Zugangsdaten der
// Laufzeitrolle aus. Meldungen nennen nur Namen, nie Werte.
import { assertOperatorDatabaseEnv } from '@fluvo/db/operator';

const APP_SECRET = 'erfunden-app-geheimnis-3b71';
const OPERATOR_SECRET = 'erfunden-betreiber-geheimnis-c4e9';
const PG_SECRET = 'erfunden-pg-geheimnis-0a5d';

const complete = (): Record<string, string> => ({
  PGHOST: 'db.erfunden.invalid',
  PGPORT: '5432',
  PGDATABASE: 'fluvo_erfunden',
  FLOVU_OPERATOR_USER: 'fluvo_operator',
  FLOVU_OPERATOR_PASSWORD: OPERATOR_SECRET,
});

function messageOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the environment check to fail');
}

describe('assertOperatorDatabaseEnv', () => {
  it('accepts a complete operator environment', () => {
    expect(() => {
      assertOperatorDatabaseEnv(complete());
    }).not.toThrow();
  });

  it.each(['FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD'])(
    'fails loudly and names %s when it is missing',
    (name) => {
      const env: Record<string, string | undefined> = complete();
      delete env[name];
      expect(messageOf(() => assertOperatorDatabaseEnv(env))).toContain(name);
    },
  );

  // Die Policies der Betreiber-Tabellen nennen die Rolle wörtlich; unter einem anderen Namen sähe der Bereich
  // nichts — oder als Laufzeitrolle angemeldet Restaurant-Daten.
  it.each(['fluvo_app', 'fluvo_migrator', 'fluvo_operator_erfunden'])(
    'refuses %s as the operator user and names only the variable',
    (user) => {
      const message = messageOf(() =>
        assertOperatorDatabaseEnv({ ...complete(), FLOVU_OPERATOR_USER: user }),
      );
      expect(message).toContain('FLOVU_OPERATOR_USER');
      expect(message).not.toContain(user);
    },
  );

  it('treats an empty password like a missing one, so the driver cannot fall back to PGPASSWORD', () => {
    const message = messageOf(() =>
      assertOperatorDatabaseEnv({
        ...complete(),
        FLOVU_OPERATOR_PASSWORD: '',
        PGPASSWORD: PG_SECRET,
      }),
    );
    expect(message).toContain('FLOVU_OPERATOR_PASSWORD');
    expect(message).not.toContain(PG_SECRET);
  });

  it('never falls back to the runtime role credentials', () => {
    const env: Record<string, string | undefined> = {
      ...complete(),
      FLOVU_APP_USER: 'fluvo_app',
      FLOVU_APP_PASSWORD: APP_SECRET,
    };
    delete env['FLOVU_OPERATOR_USER'];
    delete env['FLOVU_OPERATOR_PASSWORD'];
    const message = messageOf(() => assertOperatorDatabaseEnv(env));
    expect(message).toContain('FLOVU_OPERATOR_USER');
    expect(message).toContain('FLOVU_OPERATOR_PASSWORD');
  });

  it('uses no defaults when only the test marker is set', () => {
    const message = messageOf(() =>
      assertOperatorDatabaseEnv({ VITEST: 'true', NODE_ENV: 'test' }),
    );
    expect(message).toContain('FLOVU_OPERATOR_USER');
    expect(message).toContain('FLOVU_OPERATOR_PASSWORD');
  });

  it('puts no value into the message, only names', () => {
    const message = messageOf(() =>
      assertOperatorDatabaseEnv({
        ...complete(),
        PGPORT: 'kein-port',
        FLOVU_OPERATOR_USER: '',
        FLOVU_APP_PASSWORD: APP_SECRET,
        PGPASSWORD: PG_SECRET,
      }),
    );
    expect(message).toContain('FLOVU_OPERATOR_USER');
    expect(message).toContain('PGPORT');
    for (const value of [
      OPERATOR_SECRET,
      APP_SECRET,
      PG_SECRET,
      'kein-port',
      'db.erfunden.invalid',
    ]) {
      expect(message).not.toContain(value);
    }
  });
});
