import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Die lokale Datenbank aus docker-compose.yml: Nach `pnpm db:reset` migriert `pnpm db:migrate` auf ein leeres
// Volume. Migration 0055 vergibt der Betreiber-Rolle Rechte und Policies (ADR 0069 A); ohne die Rolle bräche sie
// ab. Deshalb läuft beim ersten Start neben Skript 20 auch Skript 40, mit dem Passwort aus der Umgebungsdatei.
const compose = readFileSync(
  fileURLToPath(new URL('../../docker-compose.yml', import.meta.url)),
  'utf8',
);

describe('local database in docker-compose.yml', () => {
  it('runs the operator role script on first start', () => {
    expect(compose).toMatch(
      /^\s*- \.\/docker\/postgres\/init\/40-fluvo-operator-role\.sh:\/docker-entrypoint-initdb\.d\/40-fluvo-operator-role\.sh:ro\s*$/m,
    );
  });

  it('requires the operator password from the environment file instead of a default', () => {
    expect(compose).toMatch(
      /^\s*FLOVU_OPERATOR_PASSWORD: \$\{FLOVU_OPERATOR_PASSWORD:\?[^}]*\}\s*$/m,
    );
  });
});
