import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Der Verweis der Bestellung auf den Kundeneintrag (Migration 0048, ADR 0066): Wird der Eintrag geloescht, leert er nur
// `customer_id`, nie `tenant_id`. Das Drizzle-Schema kann die Spaltenliste nicht ausdruecken; dieser Test haelt Schema
// und Migration am Katalog zusammen, damit ein spaeter erzeugtes schlichtes `SET NULL` nicht still durchgeht.

interface ForeignKeyRow {
  readonly name: string;
  readonly on_delete: string;
  readonly columns: readonly string[];
  readonly set_null_columns: readonly string[] | null;
}

describe('order_customer_details → customers foreign key', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('nulls only customer_id when the customer entry is deleted', async () => {
    const res = await migrator.query<ForeignKeyRow>(
      `select c.conname::text as name,
              c.confdeltype::text as on_delete,
              array(select a.attname::text
                      from unnest(c.conkey) with ordinality as k(attnum, ord)
                      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
                     order by k.ord) as columns,
              case when c.confdelsetcols is null then null
                   else array(select a.attname::text
                                from unnest(c.confdelsetcols) with ordinality as k(attnum, ord)
                                join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
                               order by k.ord)
              end as set_null_columns
         from pg_constraint c
        where c.contype = 'f'
          and c.conrelid = 'public.order_customer_details'::regclass
          and c.confrelid = 'public.customers'::regclass`,
    );
    expect(res.rows).toEqual([
      {
        name: 'order_customer_details_tenant_customer_fk',
        // 'n' = SET NULL
        on_delete: 'n',
        columns: ['tenant_id', 'customer_id'],
        set_null_columns: ['customer_id'],
      },
    ]);
  });
});
