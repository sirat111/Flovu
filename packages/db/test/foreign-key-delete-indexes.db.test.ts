import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Loeschen und Suchen ueber den Kundeneintrag (ADR 0066). Loescht PostgreSQL eine Zeile, sucht es in jeder Tabelle mit
// Verweis darauf nach betroffenen Zeilen. Ohne Index liest es dafuer die ganze Tabelle, je geloeschter Zeile einmal,
// und haelt so lange die Sperren des Loeschwegs.

interface ReferenceRow {
  readonly reference: string;
  readonly indexed: boolean;
}

describe('indexes the deletion of personal data relies on', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Gebraucht wird ein gueltiger Index ohne Bedingung, dessen erste Schluessel genau die Spalten des Verweises sind; ihre
  // Reihenfolge ist gleich. Nur mitgefuehrte Spalten (`include`) zaehlen nicht.
  async function referencesToDeletableTables(): Promise<readonly ReferenceRow[]> {
    const res = await migrator.query<ReferenceRow>(
      `select format('%s.%s', c.conrelid::regclass, c.conname) as reference,
              exists (
                select 1 from pg_index i
                 where i.indrelid = c.conrelid and i.indisvalid and i.indpred is null
                   and i.indnkeyatts >= cardinality(c.conkey)
                   and (select array_agg(k.attnum order by k.attnum)
                          from unnest(i.indkey::int2[]) with ordinality as k(attnum, pos)
                         where k.pos <= cardinality(c.conkey))
                     = (select array_agg(a.attnum order by a.attnum) from unnest(c.conkey) as a(attnum))
              ) as indexed
         from pg_constraint c
         join pg_class target on target.oid = c.confrelid
        where c.contype = 'f' and target.relnamespace = 'public'::regnamespace
          and exists (select 1 from unnest($1::text[]) as role
                       where has_table_privilege(role, target.oid, 'DELETE'))
        order by 1`,
      [['fluvo_app', 'fluvo_operator']],
    );
    return res.rows;
  }

  it('every reference to a table rows are deleted from has an index', async () => {
    const references = await referencesToDeletableTables();
    // Der bekannte Fall: Ohne ihn suchte die Abfrage am Katalog vorbei und der Test waere still gruen.
    expect(references.map((row) => row.reference)).toContain(
      'order_customer_details.order_customer_details_tenant_customer_fk',
    );
    expect(references.filter((row) => !row.indexed)).toEqual([]);
  });

  // Auskunft und Loeschung finden die Bestellungen eines Gastes auch ohne Kundeneintrag, ueber den Rufnummern-Schluessel.
  it('orders are indexed by restaurant and phone key', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and indexname = 'order_customer_details_tenant_phone_key_idx'`,
    );
    expect(res.rows.map((row) => row.indexdef)).toEqual([
      'CREATE INDEX order_customer_details_tenant_phone_key_idx ON public.order_customer_details ' +
        'USING btree (tenant_id, contact_phone_key)',
    ]);
  });
});
