import { TenantDirectoryEntrySchema, type TenantDirectoryEntry } from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { OperatorTx } from './tx.js';

// Das Verzeichnis der Restaurants, aus dem der Betreiber-Bereich seine Kunden kennt (ADR 0069, Nachtrag 2026-12-10),
// ueber alle Restaurants. Nur ueber `withOperator`: `fluvo_operator` liest hier und hat auf `tenants` kein Recht.
// Jede Zeile wird an der Grenze geprueft. Der Name ist bis zur Klaerung von Q98 ein Personendatum und gehoert in keine
// Logzeile.
//
// Eine Zeile, die die Pruefung nicht besteht, macht die Liste nicht unbrauchbar und verschwindet nicht still: Sie
// steht mit ihrer Kennung, nie mit dem Namen, unter `invalidTenantIds`. Moeglich ist das beim Namen: `tenants.name`
// traegt keinen CHECK gegen einen leeren Wert, und der Nachtrag der Migration 0060 uebernimmt ihn, wie er ist; der
// CHECK des Verzeichnisses prueft solche Bestandszeilen nicht. Ein geleerter Name (NULL) ist dagegen ein gueltiger
// Eintrag. Eine Kennung, die keine ist, kann die Spalte vom Typ uuid nicht liefern; das waere unerwartet und wirft.
export interface TenantDirectoryListing {
  readonly entries: TenantDirectoryEntry[];
  readonly invalidTenantIds: string[];
}

const TenantIdSchema = z.uuid();

export async function listTenantDirectory(tx: OperatorTx): Promise<TenantDirectoryListing> {
  const result = await tx.execute<{ tenant_id: unknown; name: unknown; created_at: unknown }>(
    sql`select tenant_id, name,
               to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at
          from tenant_directory order by name, tenant_id`,
  );
  const entries: TenantDirectoryEntry[] = [];
  const invalidTenantIds: string[] = [];
  for (const row of result.rows) {
    const entry = TenantDirectoryEntrySchema.safeParse({
      tenantId: row.tenant_id,
      name: row.name,
      createdAt: row.created_at,
    });
    if (entry.success) entries.push(entry.data);
    else invalidTenantIds.push(TenantIdSchema.parse(row.tenant_id));
  }
  return { entries, invalidTenantIds };
}
