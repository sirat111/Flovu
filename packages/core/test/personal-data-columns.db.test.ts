import { randomUUID } from 'node:crypto';
import {
  cancelOrder,
  eraseCustomerData,
  readCustomerData,
  resolveCallbackTicket,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
} from '@fluvo/db/testing';
import {
  CallbackDraftAddressSchema,
  CallbackDraftItemSchema,
  CallbackDraftSchema,
  type CustomerDataReport,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  createDelivery,
  ERASURE_OWNER,
  ERASURE_POSTAL,
  ERASURE_STAFF,
  erasureDeps,
  type ErasureShop,
  seedErasureShop,
} from './helpers/erasure-shop.js';
import {
  CALLBACK_DRAFT_FIELDS,
  type Catalogue,
  classificationProblems,
  erasedTables,
  guestTables,
  PERSONAL_DATA_COLUMNS,
  valuesAt,
} from './helpers/personal-data-columns.js';
import { openTicket } from './helpers/stored-tickets.js';

// Neue Personendaten fallen auf: Jede Spalte jeder Restaurant-Tabelle ist eingeordnet, und was als Angabe eines Gastes
// eingeordnet ist, steht wirklich in der Auskunft und verschwindet mit der Löschung (ADR 0016, ADR 0066). Erfundene Daten.

const PHONE = '+49 30 23125 431';

// Spalten je Tabelle, die der Migrator besitzt und die einem Restaurant gehört: mit `tenant_id`, dazu `tenants` selbst.
// Tabellen ohne beides (Konten und Protokoll des Betreibers, Straßen) hält `rls-catalogue.db.test.ts` als feste Liste.
async function readCatalogue(migrator: DbClient): Promise<Catalogue> {
  const res = await migrator.query<{ table_name: string; columns: Record<string, string> }>(
    `select c.relname as table_name, json_object_agg(a.attname, format_type(a.atttypid, null)) as columns
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
       join pg_roles r on r.oid = c.relowner and r.rolname = 'fluvo_migrator'
       join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where c.relkind in ('r', 'p')
      group by c.relname
     having c.relname = 'tenants' or bool_or(a.attname = 'tenant_id')`,
  );
  return Object.fromEntries(res.rows.map((row) => [row.table_name, row.columns]));
}

const asShown = (value: unknown): unknown => (value instanceof Date ? value.toISOString() : value);

describe('personal data columns', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let catalogue: Catalogue;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    catalogue = await readCatalogue(migrator);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('every column of every restaurant table is classified', () => {
    expect(Object.keys(catalogue)).toContain('customers');
    expect(classificationProblems(catalogue, PERSONAL_DATA_COLUMNS)).toEqual([]);
  });

  it('reports a new column, a new table, a stale entry, a double entry, a careless none and unexplained JSON', () => {
    const known = {
      guests: { none: ['id', 'extras'], guest: { name: 'customer.name' } },
      calls: { none: ['id', 'gone', 'caller_number'], staff: ['id'] },
    };
    const uuid = { id: 'uuid' };
    expect(
      classificationProblems(
        {
          guests: { ...uuid, name: 'text', nickname: 'text', extras: 'jsonb' },
          calls: { ...uuid, caller_number: 'text' },
          fresh: uuid,
        },
        known,
      ),
    ).toEqual([
      'guests.nickname: ohne Einordnung',
      'calls.id: mehrfach eingeordnet',
      'fresh.id: ohne Einordnung',
      'guests.extras: trägt JSON, steht aber ohne Grund unter none',
      'calls.gone: gibt es nicht',
      'calls.caller_number: klingt nach Personendaten, steht aber unter none',
    ]);
  });

  it('the runtime role may delete exactly the tables classified as guest data', async () => {
    const res = await migrator.query<{ table_name: string }>(
      `select name as table_name from unnest($1::text[]) as name
        where has_table_privilege('fluvo_app', format('public.%I', name), 'DELETE')`,
      [Object.keys(catalogue)],
    );
    expect(res.rows.map((row) => row.table_name).sort()).toEqual(
      guestTables(PERSONAL_DATA_COLUMNS).sort(),
    );
  });

  it('every field of the draft on a callback ticket is classified', () => {
    const fields = [
      ...Object.keys(CallbackDraftSchema.shape),
      ...Object.keys(CallbackDraftItemSchema.shape).map((key) => `items.${key}`),
      ...Object.keys(CallbackDraftAddressSchema.shape).map((key) => `delivery_address.${key}`),
    ];
    expect(Object.keys(CALLBACK_DRAFT_FIELDS).sort()).toEqual(fields.sort());
  });

  describe('a guest who left every kind of data', () => {
    let shop: ErasureShop;
    let report: CustomerDataReport;
    // Der Stand vor der Löschung, damit die Fälle in jeder Reihenfolge dasselbe sehen.
    const stored = new Map<string, readonly Record<string, unknown>[]>();

    // Jede Zeile einer Gast-Tabelle dieses Restaurants, gelesen als Laufzeitrolle.
    function rowsOf(table: string): Promise<readonly Record<string, unknown>[]> {
      return runAsTenant(reader, shop.tenantId, async () => {
        const res = await reader.query<Record<string, unknown>>(`select * from ${table}`);
        return res.rows;
      });
    }

    const shownColumns = Object.entries(PERSONAL_DATA_COLUMNS).flatMap(([table, entry]) =>
      Object.entries(entry.guest ?? {}).map(([column, path]) => ({ table, column, path })),
    );
    const erased = erasedTables(PERSONAL_DATA_COLUMNS);

    beforeAll(async () => {
      shop = await seedErasureShop(migrator, 'Test-Pizzeria Einordnung (erfunden)');
      const orderId = await createDelivery(shop, {
        phone: PHONE,
        remember: 'yes',
        positionNote: 'ohne Zwiebeln (erfunden)',
      });
      // Ohne die Bestellung zu nennen: Sonst trüge der Zettel keinen Entwurf (ADR 0074). Eigene Zeitpunkte, damit ein
      // vertauschter Pfad auffällt.
      const openedAt = new Date(TUESDAY_NOON_BERLIN.getTime() + 60_000);
      const resolvedAt = new Date(TUESDAY_NOON_BERLIN.getTime() + 120_000);
      const ticket = await openTicket(
        shop.tenantId,
        {
          conversation_ref: randomUUID(),
          reason: 'complaint',
          callback_phone: PHONE,
          draft: {
            order_type: 'delivery',
            items: [{ item_id: shop.itemId, variant_id: shop.variantId, quantity: 1 }],
            contact_name: 'Testkunde Zettel (erfunden)',
            delivery_address: {
              street: 'Zettelgasse (erfunden)',
              house_number: '9Z',
              postal_code: ERASURE_POSTAL,
              city_district: 'Zettelviertel (erfunden)',
              floor: '3. OG (erfunden)',
            },
          },
        },
        openedAt,
      );
      await withTenant(shop.tenantId, async (tx) => {
        const cancelled = await cancelOrder(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: ERASURE_STAFF,
            reason: 'sonstiges',
            note: 'Kundin rief noch einmal an (erfunden)',
          },
          erasureDeps,
        );
        expect(cancelled.ok).toBe(true);
        const resolved = await resolveCallbackTicket(
          tx,
          { ticket_id: ticket.ticket_id, actor: ERASURE_STAFF },
          fixedDeps(resolvedAt),
        );
        expect(resolved.ok).toBe(true);
      });
      report = await withTenant(shop.tenantId, (tx) =>
        readCustomerData(tx, { by: 'phone', phone: PHONE }),
      );
      for (const table of erased) stored.set(table, await rowsOf(table));
    });

    it.each(shownColumns.filter(({ column }) => column !== 'draft'))(
      'the report shows $column of $table',
      ({ table, column, path }) => {
        const values = (stored.get(table) ?? []).map((row) => asShown(row[column]));
        expect(values.length).toBeGreaterThan(0);
        for (const value of values) {
          // Ein leeres Feld bewiese nichts: Der Gast oben muss jede gezeigte Spalte füllen.
          expect(value ?? null).not.toBeNull();
          expect(valuesAt(report, path)).toContainEqual(value);
        }
      },
    );

    it('the report shows the draft of the callback ticket field by field', () => {
      const paths = Object.values(CALLBACK_DRAFT_FIELDS).flatMap((field) =>
        'shownAt' in field ? [field.shownAt] : [],
      );
      expect(paths.flatMap((path) => valuesAt(report, path))).toEqual([
        1,
        'Testkunde Zettel (erfunden)',
        'Zettelgasse (erfunden)',
        '9Z',
        ERASURE_POSTAL,
        'Zettelviertel (erfunden)',
        '3. OG (erfunden)',
      ]);
    });

    it('erasing the number leaves no row in any of these tables', async () => {
      const result = await withTenant(shop.tenantId, (tx) =>
        eraseCustomerData(
          tx,
          { scope: 'all_by_phone', phone: PHONE, actor: ERASURE_OWNER },
          erasureDeps,
        ),
      );
      expect(result.ok).toBe(true);
      for (const table of erased) {
        expect(stored.get(table)?.length, table).toBeGreaterThan(0);
        expect(await rowsOf(table), table).toEqual([]);
      }
    });
  });
});
