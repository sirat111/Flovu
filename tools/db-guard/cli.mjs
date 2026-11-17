// Wächter vor Datenbank-Befehlen. Die Umgebung kommt per `node --env-file=.env` herein — dieselben
// Werte, die Docker Compose danach liest (gesetzte Prozess-Variablen haben bei beiden Vorrang).
//
//   reset  vor `pnpm db:reset` (Freigabeliste und Blick ins laufende Volume)
//   up     vor `pnpm db:up` und `pnpm db:migrate` (keine Pilot-DB ohne eigenes Docker-Projekt)
//
// Exit-Code ≠ 0 hält die Kette an. Gibt außer Projekt- und Datenbanknamen keine Werte aus.
import { run } from '../pilot-db/run.mjs';
import { checkStartTarget, runGuard } from './db-guard.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const mode = process.argv[2];
let result;
if (mode === 'reset') {
  result = await runGuard({ env: process.env, run });
} else if (mode === 'up') {
  const start = checkStartTarget(process.env);
  result = start.ok ? { ok: true, message: '' } : { ok: false, message: start.reason };
} else {
  result = { ok: false, message: 'Abbruch: Betriebsart fehlt oder ist unbekannt (reset oder up).' };
}

if (result.ok) {
  if (result.message !== '') process.stdout.write(`${result.message}\n`);
} else {
  console.error(result.message);
  process.exitCode = 1;
}
