import { randomUUID } from 'node:crypto';
import {
  clearTenantDirectoryName,
  createTenant,
  openMaintenanceConnection,
  type MaintenanceClient,
} from '@fluvo/db/maintenance';
import { listTenantDirectory, withOperator } from '@fluvo/db/operator';
import { checkDemoDatabase } from './demo-database-guard.js';

// Erfundene Kunden fuer die Kundenliste des Betreiber-Bereichs — nur fuer Browser-Tests und die lokale Vorfuehrung:
// Die Testdaten (`pnpm seed`) tragen ihr Restaurant nicht ins Verzeichnis ein, die Liste waere sonst leer. Angelegt
// wird ueber denselben Befehl wie ein echtes Restaurant (`createTenant`), ein Name wird ueber den Wartungsbefehl
// geleert. Nie gegen eine echte Datenbank: dieselbe Sperre wie bei den Testkonten.

const TIMEZONE = 'Europe/Berlin';

interface DemoCustomer {
  readonly name: string;
  readonly createdAt: Date;
  readonly cleared: boolean;
}

export const DEMO_CUSTOMERS: readonly DemoCustomer[] = [
  {
    name: 'Pizzeria Sonnenschein (erfunden)',
    createdAt: new Date('2026-11-03T09:00:00.000Z'),
    cleared: false,
  },
  {
    name: 'Imbiss Mondschein (erfunden)',
    createdAt: new Date('2026-11-24T09:00:00.000Z'),
    cleared: false,
  },
  {
    name: 'Grill Abendstern (erfunden)',
    createdAt: new Date('2026-10-12T09:00:00.000Z'),
    cleared: true,
  },
];

export type DemoCustomersResult =
  | { readonly ok: true; readonly created: number }
  | {
      readonly ok: false;
      readonly reason: 'production' | 'remote_database' | 'not_created' | 'not_cleared';
    };

// Legt die Kunden an, wenn das Verzeichnis noch leer ist; ein zweiter Aufruf legt nichts doppelt an.
export async function createDemoCustomers(client: MaintenanceClient): Promise<DemoCustomersResult> {
  const existing = await withOperator((tx) => listTenantDirectory(tx));
  if (existing.entries.length + existing.invalidTenantIds.length > 0) {
    return { ok: true, created: 0 };
  }
  for (const customer of DEMO_CUSTOMERS) {
    const created = await createTenant(
      client,
      randomUUID(),
      {
        name: customer.name,
        timezone: TIMEZONE,
        business_day_cutoff: '05:00',
        transfer_phone: '+49 30 23125 902',
      },
      { now: () => customer.createdAt, newId: () => randomUUID() },
    );
    if (!created.ok) return { ok: false, reason: 'not_created' };
    if (customer.cleared) {
      const cleared = await clearTenantDirectoryName(client, created.tenantId);
      if (!cleared.ok) return { ok: false, reason: 'not_cleared' };
    }
  }
  return { ok: true, created: DEMO_CUSTOMERS.length };
}

// Fuer die Skripte: prueft die Sperre, bevor eine Verbindung entsteht, und schliesst die Verbindung wieder.
export async function ensureDemoCustomers(
  env: Readonly<Record<string, string | undefined>>,
): Promise<DemoCustomersResult> {
  const check = checkDemoDatabase(env);
  if (!check.ok) return { ok: false, reason: check.reason };
  const connection = await openMaintenanceConnection(env);
  try {
    return await createDemoCustomers(connection.client);
  } finally {
    await connection.close();
  }
}
