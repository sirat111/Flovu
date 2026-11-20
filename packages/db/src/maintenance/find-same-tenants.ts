import {
  CreateTenantInputSchema,
  importLookupKey,
  StoredIdSchema,
  type CreateTenantInput,
} from '@fluvo/schemas';
import { z } from 'zod';
import { inMaintenanceTransaction, type MaintenanceClient } from './transaction.js';

// Vor dem Anlegen eines Restaurants durch `pnpm onboard`: Gibt es schon eines mit gleichem Namen und gleicher
// Zeitzone? Reißt die Verbindung nach dem Anlegen ab, sieht der Betreiber die Tenant-ID nicht; ein zweiter Lauf legte
// sonst ein Doppel an. Gesucht wird bewusst über alle Restaurants, auf derselben Migrator-Verbindung wie
// `createTenant`, ohne eigene Rolle und ohne neues Recht: Die Policy `retention_scan` (Migration 0049) gibt `tenants`
// zum Lesen frei, solange in der Transaktion kein Tenant gesetzt und `app.retention_scan` an ist. Schreiben lässt der
// Schalter nichts.
//
// Verglichen wird wie in der Karte (`importLookupKey`: NFC, ohne Groß/klein und überzählige Leerzeichen), und zwar
// hier statt in SQL, weil `lower()` und `\s` der Datenbank von ihrer Sprachumgebung abhängen. Die Namen verlassen die
// Funktion nie; heraus gehen nur die Tenant-IDs, die älteste zuerst.
//
// Zwischen dieser Suche und dem Anlegen bleibt eine Lücke: Zwei gleichzeitige Läufe können beide nichts finden und
// beide anlegen. Ein Unique-Index schlösse sie, ist aber bewusst nicht gewollt.

// Kennungen wie gespeichert (auch ohne RFC-Version): Eine solche Zeile ließe sonst jede Suche scheitern.
const RowSchema = z.object({
  rows: z.array(z.object({ id: StoredIdSchema, name: z.string() })),
});

export async function findSameTenants(
  client: MaintenanceClient,
  input: CreateTenantInput,
): Promise<readonly string[]> {
  const { name, timezone } = CreateTenantInputSchema.parse(input);
  const key = importLookupKey(name);
  const result = await inMaintenanceTransaction(client, async () => {
    // Beide Schalter nur für diese Transaktion: ein leerer Tenant, sonst gälte die Policy des einen Restaurants.
    await client.query(
      `select set_config('app.tenant_id', '', true), set_config('app.retention_scan', 'on', true)`,
    );
    return client.query(
      `select id, name from tenants where timezone = $1 order by created_at, id`,
      [timezone],
    );
  });
  return RowSchema.parse(result)
    .rows.filter((row) => importLookupKey(row.name) === key)
    .map((row) => row.id);
}
