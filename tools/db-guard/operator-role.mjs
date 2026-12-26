// `pnpm db:operator-role` — legt in der laufenden lokalen Datenbank die Rolle des Betreiber-Bereichs an oder
// setzt sie neu (ADR 0069 A). Nötig einmal für eine Datenbank, die vor dem Einrichtungs-Skript angelegt wurde, und
// vor der Migration mit den Betreiber-Tabellen: Sie vergibt der Rolle Rechte und scheitert ohne sie. Die DB-Tests
// melden sich mit dieser Rolle an.
//
// Die Umgebung kommt per `node --env-file=.env`. Das Passwort geht nur über die Umgebung an Docker
// (`-e NAME` ohne Wert), nie in die Befehlszeile; ausgegeben werden nur Namen.
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from '../pilot-db/run.mjs';
import { summarizeToolError } from '../pilot-db/pilot-db.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const script = fileURLToPath(
  new URL('../../docker/postgres/init/40-fluvo-operator-role.sh', import.meta.url),
);
const required = ['PGDATABASE', 'FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD'];
const missing = required.filter((name) => (process.env[name] ?? '') === '');

if (missing.length > 0) {
  console.error(
    `Abbruch: in der Umgebungsdatei fehlt ${missing.join(', ')} (Vorlage .env.example).`,
  );
  process.exitCode = 1;
} else {
  process.env.FLOVU_DB_NAME = process.env.PGDATABASE;
  const result = await run(
    {
      command: 'docker',
      args: [
        'compose',
        'exec',
        '-T',
        '-e',
        'FLOVU_DB_NAME',
        '-e',
        'FLOVU_OPERATOR_USER',
        '-e',
        'FLOVU_OPERATOR_PASSWORD',
        'db',
        'bash',
        '-s',
      ],
    },
    { input: createReadStream(script) },
  );
  if (result.code === 0) {
    process.stdout.write(
      `Betreiber-Rolle ${process.env.FLOVU_OPERATOR_USER} in ${process.env.PGDATABASE} eingerichtet.\n`,
    );
  } else {
    const summary = summarizeToolError(result.stderr);
    if (summary !== '') console.error(summary);
    console.error(
      `Abbruch: Einrichten der Betreiber-Rolle fehlgeschlagen (Exit-Code ${result.code}).`,
    );
    process.exitCode = 1;
  }
}
