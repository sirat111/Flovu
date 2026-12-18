import { checkDemoDatabase } from '../apps/api/demo/demo-database-guard.js';
import { flush } from '../apps/api/ops/ops-output.js';
import {
  findSameTenants,
  openMaintenanceConnection,
} from '../packages/db/src/maintenance/index.js';
import { inMaintenanceTransaction } from '../packages/db/src/maintenance/transaction.js';
import { sql, withOperator } from '../packages/db/src/operator/index.js';

// Hilfsskript der Browser-Tests zum Betreiber-Zugriff, nur gegen eine Datenbank auf diesem Rechner. Eingabe als JSON
// über stdin, nie über die Befehlszeile.
//
// `enrol`: trägt das Restaurant der Testdaten (`pnpm seed`) ins Verzeichnis des Betreiber-Bereichs ein, mit Name und
// Anlagedatum aus seiner eigenen Zeile — dieselbe Zeile, die `createTenant` beim Anlegen eines echten Restaurants
// schreibt. Die Testdaten legen ihr Restaurant ohne diese Zeile an; ohne sie gäbe es kein betretbares Restaurant mit
// Bestellungen. Einmal je `pnpm seed`: Die Wartungsrolle sieht das Verzeichnis nicht und kann ein Doppel nicht vorher
// ausschließen; ein zweiter Aufruf scheitert am Primärschlüssel.
//
// `audit`: gibt die Einträge zu Beginn und Ende eines Zugriffs aus dem Betreiber-Protokoll für ein Konto aus, als
// Aktion und Kunden-Kennung, gelesen mit der Rolle des Betreiber-Bereichs.

const SEED_RESTAURANT = 'Pizzeria Vorführung (erfunden)';
const SEED_TIMEZONE = 'Europe/Berlin';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function field(input: unknown, name: string): unknown {
  return typeof input === 'object' && input !== null ? Reflect.get(input, name) : undefined;
}

async function enrol(): Promise<number> {
  const connection = await openMaintenanceConnection(process.env);
  try {
    const ids = await findSameTenants(connection.client, {
      name: SEED_RESTAURANT,
      timezone: SEED_TIMEZONE,
      business_day_cutoff: '05:00',
      transfer_phone: '+49 30 23125 915',
    });
    const [tenantId] = ids;
    if (ids.length !== 1 || tenantId === undefined) {
      process.stderr.write(`Restaurant der Testdaten nicht eindeutig gefunden (${ids.length}).\n`);
      return 1;
    }
    await inMaintenanceTransaction(connection.client, async () => {
      await connection.client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await connection.client.query(
        `insert into tenant_directory (tenant_id, name, created_at)
         select id, name, created_at from tenants where id = current_setting('app.tenant_id')::uuid`,
      );
    });
    process.stdout.write(`${JSON.stringify({ tenantId })}\n`);
    return 0;
  } finally {
    await connection.close();
  }
}

async function audit(login: string): Promise<number> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select l.action as action, l.customer_tenant_id::text as customer
            from operator_audit_log l join operator_accounts a on a.id = l.account_id
           where a.login_name = ${login} and l.action like 'operator.customer_access_%'
           order by l.seq`,
    ),
  );
  const entries = result.rows.map((row) => ({
    action: String(field(row, 'action')),
    customer: String(field(row, 'customer')),
  }));
  process.stdout.write(`${JSON.stringify({ entries })}\n`);
  return 0;
}

async function main(): Promise<number> {
  const check = checkDemoDatabase(process.env);
  if (!check.ok) {
    process.stderr.write(
      `Abbruch: nur gegen eine Datenbank auf diesem Rechner (${check.reason}).\n`,
    );
    return 2;
  }
  const input: unknown = JSON.parse(await readStdin());
  const action = field(input, 'action');
  if (action === 'enrol') return enrol();
  const login = field(input, 'login');
  if (action === 'audit' && typeof login === 'string') return audit(login);
  process.stderr.write('Eingabe ungültig (erwartet: action enrol oder action audit mit login).\n');
  return 2;
}

let code: number;
try {
  code = await main();
} catch (error) {
  // Nur Fehlerklasse und SQLSTATE: Eine Meldung kann Verbindungsdaten tragen.
  const state: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  process.stderr.write(
    `Unerwarteter Fehler (${error instanceof Error ? error.name : 'unbekannt'}, ${String(state)}).\n`,
  );
  code = 1;
}
await flush(process.stdout);
await flush(process.stderr);
// Der Betreiber-Pool hielte sonst seine Verbindung offen.
process.exit(code);
