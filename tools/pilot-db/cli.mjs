// `pnpm db:backup` und `pnpm db:restore-check` (Umgebung per `node --env-file=.env`).
//
//   backup                          sichert PGDATABASE nach FLOVU_BACKUP_DIR und liest die Datei ganz zurück
//   restore-check [--keep] [datei]  spielt eine Sicherung aus FLOVU_BACKUP_DIR (Standard: die neueste) in
//                                   eine NEUE Datenbank fluvo_pilot_restore_<zeit>, prüft sie und verwirft
//                                   sie danach wieder (mit --keep bleibt sie stehen, wenn die Prüfung bestand)
//
// Nur in einer Pilot-Kopie (PGDATABASE und COMPOSE_PROJECT_NAME mit „pilot“). Passwörter braucht hier
// nichts: Die Werkzeuge laufen im Container über den lokalen Socket.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Abort } from './pilot-db.mjs';
import { run } from './run.mjs';
import { backup, restoreCheck } from './workflow.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Aufräumarbeiten für einen Abbruch von außen: Strg+C (SIGINT), Beenden (SIGTERM) und unter Windows das
// Schließen des Fensters (SIGHUP, danach bleiben einige Sekunden). Sie verwerfen die eigene Kopie bzw.
// die unfertige Sicherung, bevor der Prozess endet.
const interruptHandlers = new Set();
let stopping = false;

async function stopAfterCleanup() {
  if (stopping) return;
  stopping = true;
  process.stderr.write('Abbruch von außen — räume auf …\n');
  for (const handler of interruptHandlers) {
    try {
      await handler();
    } catch (error) {
      process.stderr.write(
        `Hinweis: Aufräumen unvollständig (${error?.code ?? error?.name ?? 'unbekannt'}).\n`,
      );
    }
  }
  process.exit(130);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    void stopAfterCleanup();
  });
}

const ctx = {
  env: process.env,
  now: () => new Date(),
  run,
  print: (text) => process.stdout.write(`${text}\n`),
  printError: (text) => process.stderr.write(`${text}\n`),
  repoRoot: realpathSync.native(fileURLToPath(new URL('../..', import.meta.url))),
  onInterrupt: (handler) => {
    interruptHandlers.add(handler);
    return () => interruptHandlers.delete(handler);
  },
};

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'backup' && args.length === 0) return backup(ctx);
  if (command === 'restore-check') return restoreCheck(ctx, args);
  throw new Abort('Abbruch: Befehl unbekannt. Erlaubt: backup, restore-check [--keep] [datei].');
}

main().catch((error) => {
  // Eigene Abbrüche tragen eine verständliche Meldung; Unerwartetes nur mit Fehlertyp und Code,
  // damit nichts aus der Umgebung oder den Daten in die Ausgabe gerät.
  if (error instanceof Abort) console.error(error.message);
  else
    console.error(
      `Abbruch: unerwarteter Fehler (${error?.name ?? 'unbekannt'}${error?.code ? `, ${error.code}` : ''}).`,
    );
  process.exitCode = 1;
});
