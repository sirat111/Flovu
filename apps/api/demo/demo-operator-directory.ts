import { randomUUID } from 'node:crypto';
import { withTenant } from '@fluvo/db';
import { clearTenantDirectoryName, createTenant } from '@fluvo/db/maintenance';
import { appendOperatorAudit, listTenantDirectory, sql, withOperator } from '@fluvo/db/operator';
import type { OperatorAuditEntry, TenantDirectoryEntry } from '@fluvo/schemas';
import { z, ZodError } from 'zod';
import type { DemoUi, Migrator } from './demo-fixtures.js';
import {
  bySqlState,
  CHECK_VIOLATED,
  createDemoOperatorAccount,
  expectRefused,
  expectValue,
  NO_RIGHT,
  operatorDemoReady,
} from './demo-operator-support.js';

// Vorfuehrung des Verzeichnisses der Restaurants im Betreiber-Bereich (ADR 0069, Nachtrag 2026-12-10): Der Betreiber
// kennt seine Kunden nur ueber dieses Verzeichnis (Kennung, Name, Anlagedatum), liest es nur und sieht die
// Restaurant-Tabellen nie; das Restaurant-Programm sieht das Verzeichnis nicht; die Wartung leert einen Namen; das
// Protokoll nennt bei Vertragshandlungen die Kennung des Kunden. Namen und Konto sind erfunden. Die Ausgabe zeigt
// Kennungen nur gekuerzt und nie eine Fehlermeldung der Datenbank, nur „abgewiesen“.

const NAME_SUN = 'Pizzeria Sonnenschein (erfunden)';
const NAME_MOON = 'Imbiss Mondschein (erfunden)';
const CREATED_SUN = new Date('2026-12-01T09:00:00.000Z');
const CREATED_MOON = new Date('2026-12-08T09:00:00.000Z');
const TIMEZONE = 'Europe/Berlin';

const ContractRowSchema = z.object({ customer: z.string() });

const shortId = (id: string): string => `${id.slice(0, 8)}…`;

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('de-DE', {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function describeEntry(entry: TenantDirectoryEntry): string {
  return `${entry.name ?? '(ohne Namen)'} · angelegt ${day(entry.createdAt)} · Kennung ${shortId(entry.tenantId)}`;
}

async function createDemoTenant(
  migrator: Migrator,
  name: string,
  createdAt: Date,
): Promise<string | undefined> {
  const result = await createTenant(
    migrator,
    randomUUID(),
    { name, timezone: TIMEZONE, business_day_cutoff: '05:00', transfer_phone: '+49 30 23125 903' },
    { now: () => createdAt, newId: () => randomUUID() },
  );
  return result.ok ? result.tenantId : undefined;
}

async function directoryEntry(tenantId: string): Promise<string> {
  const { entries } = await withOperator((tx) => listTenantDirectory(tx));
  const entry = entries.find((candidate) => candidate.tenantId === tenantId);
  return entry === undefined ? 'nicht gefunden' : describeEntry(entry);
}

async function contractCustomers(accountId: string): Promise<string[]> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select customer_tenant_id::text as customer from operator_audit_log
           where account_id = ${accountId} and action = 'operator.contract_versioned'
           order by seq`,
    ),
  );
  return z
    .array(ContractRowSchema)
    .parse(result.rows)
    .map((row) => row.customer);
}

export async function demoOperatorDirectory(migrator: Migrator, ui: DemoUi): Promise<void> {
  if (!operatorDemoReady(ui, 'Verzeichnis der Restaurants')) return;

  ui.heading(
    67,
    'Verzeichnis der Restaurants: zwei neue Kunden',
    'Zwei erfundene Restaurants werden angelegt; der Betreiber findet beide mit Name und Anlagedatum.',
  );
  const sun = await createDemoTenant(migrator, NAME_SUN, CREATED_SUN);
  const moon = await createDemoTenant(migrator, NAME_MOON, CREATED_MOON);
  ui.check(sun !== undefined && moon !== undefined, 'Beide Restaurants angelegt');
  if (sun === undefined || moon === undefined) return;
  const sunEntry = (name: string | null): string =>
    describeEntry({ tenantId: sun, name, createdAt: CREATED_SUN.toISOString() });
  const moonEntry = describeEntry({
    tenantId: moon,
    name: NAME_MOON,
    createdAt: CREATED_MOON.toISOString(),
  });
  expectValue(ui, 'Betreiber findet', sunEntry(NAME_SUN), await directoryEntry(sun));
  expectValue(ui, 'Betreiber findet', moonEntry, await directoryEntry(moon));

  ui.heading(
    68,
    'Der Betreiber sieht keine Restaurant-Daten',
    'Er kennt nur das Verzeichnis; die Tabelle der Restaurants selbst bleibt ihm verschlossen.',
  );
  await expectRefused(
    ui,
    'Betreiber liest die Tabelle der Restaurants',
    () => withOperator((tx) => tx.execute(sql`select id from tenants limit 1`)),
    bySqlState(NO_RIGHT),
  );

  ui.heading(
    69,
    'Das Verzeichnis ist für den Betreiber nur lesbar',
    'Umbenennen und Löschen gehen nicht; die Einträge bleiben, wie sie sind.',
  );
  await expectRefused(
    ui,
    'Betreiber benennt „Sonnenschein“ um',
    () =>
      withOperator((tx) =>
        tx.execute(
          sql`update tenant_directory set name = 'Umbenannt (erfunden)' where tenant_id = ${sun}`,
        ),
      ),
    bySqlState(NO_RIGHT),
  );
  await expectRefused(
    ui,
    'Betreiber löscht „Sonnenschein“',
    () =>
      withOperator((tx) => tx.execute(sql`delete from tenant_directory where tenant_id = ${sun}`)),
    bySqlState(NO_RIGHT),
  );
  expectValue(ui, 'Danach im Verzeichnis', sunEntry(NAME_SUN), await directoryEntry(sun));

  ui.heading(
    70,
    'Das Restaurant-Programm sieht das Verzeichnis nicht',
    'Die Kassen- und Bestell-Software der Restaurants liest keine Zeile, auch nicht die eigene.',
  );
  await expectRefused(
    ui,
    'Restaurant-Programm von „Sonnenschein“ liest das Verzeichnis',
    () => withTenant(sun, (tx) => tx.execute(sql`select tenant_id from tenant_directory`)),
    bySqlState(NO_RIGHT),
  );

  ui.heading(
    71,
    'Name leeren, wenn ein Restaurant geht',
    'Die Wartung leert den Namen; Kennung und Anlagedatum bleiben für die Abrechnung.',
  );
  const cleared = await clearTenantDirectoryName(migrator, sun);
  expectValue(
    ui,
    'Wartung leert den Namen von „Sonnenschein“',
    'erledigt',
    cleared.ok ? 'erledigt' : `abgelehnt (${cleared.error})`,
  );
  expectValue(ui, 'Betreiber sieht', sunEntry(null), await directoryEntry(sun));
  expectValue(ui, 'Anderes Restaurant unberührt', moonEntry, await directoryEntry(moon));

  ui.heading(
    72,
    'Protokoll: Vertragsänderung nennt den Kunden',
    'Eine Vertragsänderung steht nur mit der Kennung des Restaurants im Protokoll, ohne sie gar nicht.',
  );
  const accountId = await createDemoOperatorAccount('verzeichnis');
  ui.check(accountId !== undefined, 'Erfundenes Betreiber-Konto angelegt');
  if (accountId === undefined) return;
  const contract = (customerTenantId: string): OperatorAuditEntry => ({
    action: 'operator.contract_versioned',
    accountId,
    customerTenantId,
    via: 'server_command',
  });
  await withOperator((tx) => appendOperatorAudit(tx, contract(moon)));
  expectValue(
    ui,
    'Vertragsänderung mit Kunden-Kennung',
    `eingetragen für ${shortId(moon)}`,
    (await contractCustomers(accountId)).map((id) => `eingetragen für ${shortId(id)}`).join(', ') ||
      'nicht eingetragen',
  );
  // Absichtlich am Typ vorbei, wie es ein Aufrufer mit einem Cast koennte: belegt die Pruefung zur Laufzeit.
  const withoutCustomer = {
    action: 'operator.contract_versioned',
    accountId,
    via: 'server_command',
  } as unknown as OperatorAuditEntry;
  await expectRefused(
    ui,
    'Vertragsänderung ohne Kunden-Kennung über den Protokoll-Baustein',
    () => withOperator((tx) => appendOperatorAudit(tx, withoutCustomer)),
    (error) => error instanceof ZodError,
  );
  await expectRefused(
    ui,
    'Dieselbe Zeile ohne Kunden-Kennung direkt in die Datenbank',
    () =>
      withOperator((tx) =>
        tx.execute(
          sql`insert into operator_audit_log (action, account_id, via)
              values ('operator.contract_versioned', ${accountId}, 'server_command')`,
        ),
      ),
    bySqlState(CHECK_VIOLATED),
  );
  expectValue(
    ui,
    'Vertragsänderungen im Protokoll danach',
    '1',
    String((await contractCustomers(accountId)).length),
  );
}
