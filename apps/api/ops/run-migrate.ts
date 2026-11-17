import { safeFailureSummary, type MigrateDatabaseResult } from '@fluvo/db/maintenance';
import { DATABASE_HOST_MESSAGES } from './local-database.js';
import { MIGRATE_USAGE, parseMigrateArgs } from './migrate-args.js';
import type { OpsIo } from './create-tenant-step.js';

// Ablauf des Umbau-Läufers (ADR 0064), ohne Prozess-Seiteneffekte: Der Umbau selbst kommt als Port
// herein. Ausgegeben werden nur feste Zeilen und die Zahl der angewandten Migrationen; über einen Fehler
// nur Klasse und SQLSTATE, nie sein Text — er kann Rechner, Rolle oder Daten tragen. Jeder Fehlschlag endet
// mit Exit-Code ungleich 0, damit der Deploy-Schritt anhält.

type Env = Readonly<Record<string, string | undefined>>;

export interface MigratePorts {
  migrate(env: Env): Promise<MigrateDatabaseResult>;
}

export async function runMigrate(
  argv: readonly string[],
  env: Env,
  ports: MigratePorts,
  io: OpsIo,
): Promise<number> {
  const args = parseMigrateArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) {
    if (args.error === 'usage') {
      io.err(MIGRATE_USAGE);
      return 2;
    }
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }

  let result: MigrateDatabaseResult;
  try {
    result = await ports.migrate(env);
  } catch (error) {
    io.err(`Abbruch: Umbau gescheitert (${safeFailureSummary(error)}).`);
    return 1;
  }
  if (!result.ok) {
    // Der ganze Umbau läuft in einer Transaktion: Nach der Sperrfrist ist kein Schritt angewandt.
    io.err(
      'Abbruch: Sperrfrist überschritten, eine Tabelle war belegt. Der Umbau ist ganz zurückgerollt, nichts angewandt; später erneut starten.',
    );
    return 1;
  }
  io.out(`Umbau fertig: ${result.applied} Migration(en) angewandt.`);
  return 0;
}
