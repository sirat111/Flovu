import { z } from 'zod';
import { MissingRowCountError } from './errors.js';
import { inMaintenanceTransaction, type MaintenanceClient } from './transaction.js';

// Leert den Anzeigenamen eines Restaurants im Verzeichnis des Betreiber-Bereichs (ADR 0069, Nachtrag 2026-12-10):
// Nach dem Loeschen eines Restaurants braucht die Abrechnung den Namen nicht mehr, und er gilt vorsichtshalber als
// Personendatum. Kennung und Anlagedatum bleiben. Wann geleert wird, entscheidet der Loeschweg fuer Restaurants; diese
// Funktion bietet nur die Moeglichkeit.
//
// Wie `createTenant` auf einer Migrator-Verbindung, nicht ueber `withTenant` und nicht ueber `withOperator`: Nur die
// Wartungsrolle darf leeren, und nur unter dem Kontext genau dieses Restaurants (Policy `tenant_clear_name`, Spaltenrecht
// nur auf `name`, Migration 0060). Ohne Lese-Policy sieht sie die Zeile nicht; die Anweisung traegt deshalb kein WHERE,
// die Policy waehlt die Zeile des Kontexts. Aus demselben Grund laesst sich ein schon leerer Name nicht von einem eben
// geleerten unterscheiden: Beides heisst „Name ist leer“, ein zweiter Aufruf ist harmlos.

export type ClearTenantDirectoryNameResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'invalid_input' | 'unknown_tenant' };

const IdSchema = z.uuid();

// Die Zahl der geaenderten Zeilen; ein `pg.Client` nennt sie bei UPDATE immer. Fehlt sie, waere „unbekannt“ geraten:
// laut abbrechen, die Transaktion rollt zurueck.
function updatedRowsOf(result: unknown): number {
  if (
    typeof result === 'object' &&
    result !== null &&
    'rowCount' in result &&
    typeof result.rowCount === 'number'
  ) {
    return result.rowCount;
  }
  throw new MissingRowCountError();
}

export async function clearTenantDirectoryName(
  client: MaintenanceClient,
  tenantId: string,
): Promise<ClearTenantDirectoryNameResult> {
  // Geprueft, bevor die id in `set_config` und die Policy geht.
  const id = IdSchema.safeParse(tenantId);
  if (!id.success) return { ok: false, error: 'invalid_input' };
  const checkedTenantId = id.data;
  const updated = await inMaintenanceTransaction(client, async () => {
    await client.query(`select set_config('app.tenant_id', $1, true)`, [checkedTenantId]);
    return updatedRowsOf(await client.query(`update tenant_directory set name = null`));
  });
  return updated === 0 ? { ok: false, error: 'unknown_tenant' } : { ok: true };
}
