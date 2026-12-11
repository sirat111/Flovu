import {
  safeFailureSummary,
  type MigrateDatabaseResult,
  type RoleProblem,
} from '@fluvo/db/maintenance';
import { DATABASE_HOST_MESSAGES } from './local-database.js';
import { MIGRATE_USAGE, parseMigrateArgs } from './migrate-args.js';
import type { OpsIo } from './create-tenant-step.js';

// Ablauf des Umbau-Läufers (ADR 0064), ohne Prozess-Seiteneffekte: Der Umbau selbst kommt als Port
// herein. Ausgegeben werden nur feste Zeilen und die Zahl der angewandten Migrationen; über einen Fehler
// nur Klasse und SQLSTATE, nie sein Text — er kann Rechner, Rolle oder Daten tragen. Jeder Fehlschlag endet
// mit Exit-Code ungleich 0, damit der Deploy-Schritt anhält.

type Env = Readonly<Record<string, string | undefined>>;

// Je Problem der Text und ob das Rollen-Skript es zuruecksetzt. Eigenschaften und Mitgliedschaften setzt es neu;
// Eigentum und Rechte auf Objekte vergibt es nicht und entzieht es nicht, sie sind von Hand zu entziehen.
const ROLE_PROBLEM_TEXT: Readonly<
  Record<RoleProblem, { readonly text: string; readonly fixedByScript: boolean }>
> = {
  superuser: { text: 'Superuser', fixedByScript: true },
  bypassrls: { text: 'BYPASSRLS', fixedByScript: true },
  member_of_roles: { text: 'Mitgliedschaft', fixedByScript: true },
  has_members: { text: 'eigene Mitglieder', fixedByScript: true },
  replication: { text: 'REPLICATION', fixedByScript: true },
  createrole: { text: 'CREATEROLE', fixedByScript: true },
  createdb: { text: 'CREATEDB', fixedByScript: true },
  owns_objects: { text: 'Eigentum an Objekten', fixedByScript: false },
  relation_rights: { text: 'Tabellenrechte', fixedByScript: false },
  definer_functions: { text: 'EXECUTE auf SECURITY DEFINER', fixedByScript: false },
  schema_create: { text: 'CREATE auf Schema', fixedByScript: false },
  database_create: { text: 'CREATE/TEMP auf Datenbank', fixedByScript: false },
  default_privileges: { text: 'Standardrechte', fixedByScript: false },
};

const SCRIPT_FIX = 'Rollen-Skript unter docker/postgres/init/ erneut ausführen.';
const MANUAL_FIX = 'Das von Hand entziehen.';

// Je Rolle höchstens zwei Zeilen: was das Rollen-Skript zurücksetzt, und was von Hand zu entziehen ist. So kommt
// keine über die 200 Zeichen, die deploy.sh zeigt, und jede nennt den Weg, der wirklich hilft.
function unsafeRoleLines(role: string, problems: readonly RoleProblem[]): string[] {
  return [true, false].flatMap((byScript) => {
    const texts = problems
      .filter((p) => ROLE_PROBLEM_TEXT[p].fixedByScript === byScript)
      .map((p) => ROLE_PROBLEM_TEXT[p].text);
    if (texts.length === 0) return [];
    const fix = byScript ? SCRIPT_FIX : MANUAL_FIX;
    return [`Abbruch: Rolle ${role} hat ${texts.join(', ')}; nichts angewandt. ${fix}`];
  });
}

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
  if (!result.ok && result.error === 'missing_roles') {
    // Rollennamen stehen fest im Code, nicht in der Umgebung; sie dürfen in die Meldung. deploy.sh zeigt nur
    // Zeilen `Abbruch: …` bis 200 Zeichen.
    io.err(
      `Abbruch: Rolle ${result.roles.join(', ')} fehlt in der Datenbank; nichts angewandt. Erst das Rollen-Skript unter docker/postgres/init/ ausführen (Aufruf im Kopf des Skripts).`,
    );
    return 1;
  }
  if (!result.ok && result.error === 'unsafe_roles') {
    for (const { role, problems } of result.roles) {
      for (const line of unsafeRoleLines(role, problems)) io.err(line);
    }
    return 1;
  }
  if (!result.ok) {
    // Der ganze Umbau läuft in einer Transaktion: Nach der Sperrfrist (des Läufers oder einer Migration) oder einer
    // Verklemmung ist kein Schritt angewandt.
    io.err(
      'Abbruch: Tabelle belegt oder Verklemmung. Der Umbau ist ganz zurückgerollt, nichts angewandt; später erneut starten.',
    );
    return 1;
  }
  io.out(`Umbau fertig: ${result.applied} Migration(en) angewandt.`);
  return 0;
}
