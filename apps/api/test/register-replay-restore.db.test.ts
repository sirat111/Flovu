import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { advanceOrder, createOrder, eraseCustomerData, replayErasures } from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectBackup,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { DeletionRegisterEntrySchema, phoneKeyOf } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runRegisterApply } from '../ops/run-register-apply.js';

// Rueckspiel-Probe des Loeschregisters (ADR 0066 Abschnitt 7) gegen echtes PostgreSQL: Ein Kunde wird geloescht, die
// Datenbank kommt auf den Stand davor zurueck, das Register wird angewandt — und der Kunde ist wieder weg.
//
// Das Register liest die Probe wie der Sicherungs-Container: mit seiner Abfrage (die Datei wird gelesen, nicht
// importiert, ADR 0062 D4) und seiner nur lesenden Rolle `fluvo_backup`, eine Zeile JSON je Eintrag. Verschluesseln,
// Ablegen am zweiten Ort und Zurueckholen prueft der Sicherungs-Container selbst. Das Rueckspielen bringt genau die
// Zeilen mit den geloeschten Kennungen zurueck, so wie ein aelterer Abzug sie enthaelt; hier legt der Eigentuemer sie
// wieder an. Angewandt wird ueber den Betreiber-Befehl mit seinen echten Ports (Laufzeitrolle, `withTenant`).
// Erfundene Daten, Rufnummern aus +49 30 23125 xxx.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => NOW, newId: () => randomUUID() };
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000401';
const POSTAL = '99R40';
const PHONE = '+49 30 23125 431';
const RUN_ENV = { PGHOST: 'localhost' };

const REGISTER_AFTER_SQL = readFileSync(
  new URL('../../backup/src/database/sql/register-after.sql', import.meta.url),
  'utf8',
);

// Die Zeilen, die ein Abzug von vor der Loeschung enthielte: Kundeneintrag, Kundendaten und Notizen der Bestellung.
interface Snapshot {
  readonly customers: readonly unknown[];
  readonly details: readonly unknown[];
  readonly notes: readonly unknown[];
}

describe('restore probe of the deletion register', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let backup: DbClient;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    backup = await connectBackup();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Rueckspiel (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const tree = await seedMenuTree(migrator, tenantId);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
      priceCents: 1500,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenantId, {
      name: 'Zone Rueckspiel (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1000,
    });
    await seedDeliveryZonePostalCode(migrator, tenantId, zoneId, POSTAL);
  });

  afterAll(async () => {
    await closeQuietly(backup);
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function deliveredOrderWithCustomer(): Promise<string> {
    const created = await withTenant(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `restore-probe-${randomUUID()}`,
          items: [
            {
              item_id: itemId,
              variant_id: variantId,
              quantity: 1,
              note: 'ohne Zwiebeln (erfunden)',
            },
          ],
          contact_name: 'Testkundin Rueckspiel (erfunden)',
          contact_phone: PHONE,
          delivery_address: {
            street: 'Rueckspielweg (erfunden)',
            house_number: '4R',
            postal_code: POSTAL,
          },
          remember_customer: 'yes',
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`Bestellung nicht angelegt: ${created.error}`);
    const delivered = await withTenant(tenantId, (tx) =>
      advanceOrder(
        tx,
        { order_id: created.order_id, role: 'annahme', actor: STAFF, to: 'delivered' },
        deps,
      ),
    );
    if (!delivered.ok) throw new Error(`Bestellung nicht geliefert: ${delivered.error}`);
    return created.order_id;
  }

  function snapshot(orderId: string): Promise<Snapshot> {
    return runAsTenant(migrator, tenantId, async () => {
      const rows = async (sql: string): Promise<unknown[]> =>
        (await migrator.query<{ row: unknown }>(sql, [orderId])).rows.map((r) => r.row);
      return {
        customers: await rows(
          `select row_to_json(c) as row from customers c
            where c.id in (select customer_id from order_customer_details where order_id = $1)`,
        ),
        details: await rows(
          `select row_to_json(d) as row from order_customer_details d where d.order_id = $1`,
        ),
        notes: await rows(
          `select row_to_json(n) as row from order_item_notes n where n.order_id = $1`,
        ),
      };
    });
  }

  // Wie ein Rueckspielen auf den Stand des Abzugs: dieselben Zeilen mit denselben Kennungen sind wieder da.
  function restore(before: Snapshot): Promise<void> {
    return runAsTenant(migrator, tenantId, async () => {
      const put = async (table: string, rows: readonly unknown[]): Promise<void> => {
        for (const row of rows) {
          await migrator.query(
            `insert into ${table} select * from json_populate_record(null::${table}, $1::json)`,
            [JSON.stringify(row)],
          );
        }
      };
      await put('customers', before.customers);
      await put('order_customer_details', before.details);
      await put('order_item_notes', before.notes);
    });
  }

  async function personalData(
    orderId: string,
  ): Promise<{ customers: number; details: number; notes: number }> {
    return runAsTenant(reader, tenantId, async () => {
      const count = async (sql: string, values: unknown[]): Promise<number> =>
        Number((await reader.query<{ n: string }>(sql, values)).rows[0]?.n ?? '0');
      return {
        customers: await count(`select count(*) as n from customers where phone_key = $1`, [
          phoneKeyOf(PHONE),
        ]),
        details: await count(
          `select count(*) as n from order_customer_details where order_id = $1`,
          [orderId],
        ),
        notes: await count(`select count(*) as n from order_item_notes where order_id = $1`, [
          orderId,
        ]),
      };
    });
  }

  // Wie der Schieber des Sicherungs-Containers: alle Eintraege nach einer Nummer, als Zeile JSON je Eintrag.
  async function registerLinesAfter(seq: string): Promise<string[]> {
    const res = await backup.query<Record<string, string>>(REGISTER_AFTER_SQL, [seq, 10_000]);
    return res.rows.map((row) =>
      JSON.stringify({
        seq: row['seq'],
        tenant_id: row['tenant_id'],
        target_kind: row['target_kind'],
        target_id: row['target_id'],
        occurred_at: row['occurred_at'],
      }),
    );
  }

  // Andere Testdateien loeschen zur selben Zeit in ihren Restaurants und schreiben in dasselbe Register.
  async function ownRegisterLinesAfter(seq: string): Promise<string[]> {
    return (await registerLinesAfter(seq)).filter((line) => line.includes(tenantId));
  }

  async function lastSeq(): Promise<string> {
    const res = await backup.query<{ seq: string | null }>(
      'select max(seq)::text as seq from deletion_log',
    );
    return res.rows[0]?.seq ?? '0';
  }

  async function apply(
    lines: readonly string[],
  ): Promise<{ code: number; out: string; err: string }> {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runRegisterApply(
      ['--file', '-'],
      RUN_ENV,
      {
        readSource: async () => ({ kind: 'ok', text: `${lines.join('\n')}\n` }),
        stdinIsInteractive: () => false,
        assertRuntimeEnv: (env) => {
          assertDatabaseEnv({ ...process.env, ...env });
        },
        pingRuntime: pingDatabase,
        replay: (tenant, input) => withTenant(tenant, (tx) => replayErasures(tx, input, deps)),
      },
      { out: (t) => out.push(t), err: (t) => err.push(t) },
    );
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  it('keeps an erased customer erased after the database went back to the state before', async () => {
    const orderId = await deliveredOrderWithCustomer();
    const before = await snapshot(orderId);
    expect(before.customers).toHaveLength(1);
    expect(await personalData(orderId)).toEqual({ customers: 1, details: 1, notes: 1 });
    const seqBefore = await lastSeq();

    const erased = await withTenant(tenantId, (tx) =>
      eraseCustomerData(tx, { scope: 'all_by_phone', phone: PHONE, actor: STAFF }, deps),
    );
    expect(erased).toEqual({ ok: true, customer_entries: 1, orders: 1 });
    const register = await ownRegisterLinesAfter(seqBefore);
    expect(register).toHaveLength(3);
    for (const line of register) {
      expect(DeletionRegisterEntrySchema.safeParse(JSON.parse(line)).success).toBe(true);
      // Nur Kennungen: keine Rufnummer, kein Name, keine Adresse.
      expect(line).not.toMatch(/23125|Rueckspiel|Testkundin|Zwiebeln/);
    }

    await restore(before);
    expect(await personalData(orderId)).toEqual({ customers: 1, details: 1, notes: 1 });

    const first = await apply(register);
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    expect(first.out).toContain(`${tenantId}  Kundeneinträge 1  Bestellungen 1`);
    expect(await personalData(orderId)).toEqual({ customers: 0, details: 0, notes: 0 });

    // Ein zweiter Lauf findet nichts mehr und aendert nichts.
    const seqAfterFirst = await lastSeq();
    const second = await apply(register);
    expect(second.code).toBe(0);
    expect(second.out).toContain(`${tenantId}  Kundeneinträge 0  Bestellungen 0`);
    expect(await ownRegisterLinesAfter(seqAfterFirst)).toEqual([]);
  });
});
