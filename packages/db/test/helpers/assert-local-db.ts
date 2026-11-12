// Gemeinsamer Schutz vor destruktiven DB-Operationen (drop/reset) auf der falschen Datenbank.
// Genutzt von global-setup.db.ts (Tests) und apps/api/demo/demo.ts. Bricht LAUT ab, bevor irgendetwas
// gedroppt wird, wenn die Ziel-DB nicht lokal bzw. keine Entwicklungs-/Test-DB ist.
//
// Zwei Bedingungen (beide müssen gelten):
//  - PGHOST ist eine lokale Adresse (localhost / 127.0.0.1 / ::1) — verhindert entfernte/Prod-DBs.
//  - PGDATABASE ist die dokumentierte lokale Entwicklungs-DB `fluvo` (docs/entwicklung.md §4) ODER
//    endet auf `_test`. So kann eine real existierende Prod-DB nicht getroffen werden.
// Vorrang vor der Freigabeliste: ein Name mit `pilot` (gleich welche Schreibweise) ist immer tabu. Die
// echte Pilot-Karte liegt in einer eigenen lokalen DB, die kein Test, Seed oder Demo verwerfen darf —
// auch nicht unter einem Namen wie `fluvo_pilot_test`. Dieselbe Regel nutzt `resetDatabase` für die
// tatsächlich verbundene DB.
// Der DB-Name ist Infrastruktur-Konfiguration, kein Personenbezug — darf in der Meldung stehen.

// Als readonly string[] typisiert, damit `.includes(host)` ohne Cast einen beliebigen String annimmt.
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];
const ALLOWED_DATABASES: readonly string[] = ['fluvo'];
const ALLOWED_DATABASE_SUFFIX = '_test';
const FORBIDDEN_DATABASE_PART = 'pilot';

export function assertLocalTestDatabase(env: {
  readonly PGHOST?: string | undefined;
  readonly PGDATABASE?: string | undefined;
  readonly COMPOSE_PROJECT_NAME?: string | undefined;
}): void {
  const host = env.PGHOST ?? '';
  const database = env.PGDATABASE ?? '';
  const project = env.COMPOSE_PROJECT_NAME ?? '';

  // Im Pilot-Projekt liegt die echte Karte, gleich wie die Datenbank heißt (etwa `fluvo` nach einer
  // kopierten Entwicklungs-.env).
  if (project.toLowerCase().includes(FORBIDDEN_DATABASE_PART)) {
    throw new Error(
      `Abbruch: destruktive DB-Operation im Pilot-Projekt ist verboten — COMPOSE_PROJECT_NAME="${project}" gehört zur Pilot-Datenbank.`,
    );
  }

  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(
      `Abbruch: destruktive DB-Operation nur auf lokaler Datenbank erlaubt — PGHOST="${host}" ist nicht lokal (erlaubt: ${LOCAL_HOSTS.join(', ')}).`,
    );
  }

  if (database.toLowerCase().includes(FORBIDDEN_DATABASE_PART)) {
    throw new Error(
      `Abbruch: destruktive DB-Operation auf einer Pilot-Datenbank ist verboten — PGDATABASE="${database}" enthält "${FORBIDDEN_DATABASE_PART}".`,
    );
  }

  const databaseAllowed =
    ALLOWED_DATABASES.includes(database) || database.endsWith(ALLOWED_DATABASE_SUFFIX);
  if (!databaseAllowed) {
    throw new Error(
      `Abbruch: destruktive DB-Operation nur auf einer Entwicklungs-/Test-Datenbank erlaubt — PGDATABASE="${database}" ist weder "${ALLOWED_DATABASES.join('"/"')}" noch endet auf "${ALLOWED_DATABASE_SUFFIX}".`,
    );
  }
}
