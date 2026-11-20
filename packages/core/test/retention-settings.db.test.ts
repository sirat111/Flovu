import { readRetentionSettings, setRetentionSettings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { SetRetentionSettingsInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';

// Loeschfristen je Restaurant (ADR 0066, Entscheidung vom 2026-11-19 und Abschnitt 6): zwei Einstellungen in Monaten — Kundeneintrag
// und Kundendaten in Bestellungen —, Vorgabe vorlaeufig 24. Nur der Inhaber aendert sie, und nur innerhalb des Bereichs;
// jede echte Aenderung steht als `tenant.retention_changed` im Protokoll, mit alten und neuen Monaten, sonst nichts.
// Geschrieben als `fluvo_app` ueber `withTenant`, gelesen unter RLS.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000401';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000402';

describe('retention settings', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function newTenant(): Promise<string> {
    return (await seedTenant(migrator, { name: 'Test-Pizzeria Loeschfrist (erfunden)' })).id;
  }

  function read(tenantId: string) {
    return withTenant(tenantId, (tx) => readRetentionSettings(tx));
  }

  function set(tenantId: string, input: Record<string, unknown>) {
    // Bewusst auch ungueltige Formen: der Kern prueft selbst.
    return withTenant(tenantId, (tx) =>
      setRetentionSettings(tx, input as unknown as SetRetentionSettingsInput),
    );
  }

  async function retentionEvents(tenantId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ actor: string; order_id: string | null; payload: unknown }>(
        `select actor, order_id, payload from order_events
          where type = 'tenant.retention_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  it('reads 24 months for both settings in a new restaurant', async () => {
    const tenantId = await newTenant();
    expect(await read(tenantId)).toEqual({
      customer_entry_months: 24,
      order_customer_data_months: 24,
    });
  });

  it('lets the owner change both settings and records old and new months, nothing else', async () => {
    const tenantId = await newTenant();
    const result = await set(tenantId, {
      customer_entry_months: 12,
      order_customer_data_months: 18,
      role: 'owner',
      actor: OWNER,
    });
    expect(result).toEqual({ ok: true, changed: true });
    expect(await read(tenantId)).toEqual({
      customer_entry_months: 12,
      order_customer_data_months: 18,
    });
    expect(await retentionEvents(tenantId)).toEqual([
      {
        actor: OWNER,
        order_id: null,
        payload: {
          customer_entry_months: { from: 24, to: 12 },
          order_customer_data_months: { from: 24, to: 18 },
        },
      },
    ]);
  });

  it('names only the setting that changed, and writes nothing when nothing changed', async () => {
    const tenantId = await newTenant();
    const owner = { role: 'owner', actor: OWNER };
    expect(
      await set(tenantId, { customer_entry_months: 24, order_customer_data_months: 6, ...owner }),
    ).toEqual({ ok: true, changed: true });
    expect(
      await set(tenantId, { customer_entry_months: 24, order_customer_data_months: 6, ...owner }),
    ).toEqual({ ok: true, changed: false });
    expect((await retentionEvents(tenantId)).map((event) => event.payload)).toEqual([
      { order_customer_data_months: { from: 24, to: 6 } },
    ]);
  });

  it.each([
    ['zero months', { customer_entry_months: 0, order_customer_data_months: 24 }],
    ['more than 24 months', { customer_entry_months: 24, order_customer_data_months: 25 }],
    ['a fraction', { customer_entry_months: 1.5, order_customer_data_months: 24 }],
    ['a negative value', { customer_entry_months: -1, order_customer_data_months: 24 }],
    ['a number as text', { customer_entry_months: '12', order_customer_data_months: 24 }],
    ['a missing setting', { customer_entry_months: 12 }],
    ['an unknown field', { customer_entry_months: 12, order_customer_data_months: 12, x: 1 }],
  ])('rejects %s and changes nothing', async (_label, values) => {
    const tenantId = await newTenant();
    expect(await set(tenantId, { ...values, role: 'owner', actor: OWNER })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await read(tenantId)).toEqual({
      customer_entry_months: 24,
      order_customer_data_months: 24,
    });
    expect(await retentionEvents(tenantId)).toEqual([]);
  });

  it('accepts the bounds 1 and 24', async () => {
    const tenantId = await newTenant();
    expect(
      await set(tenantId, {
        customer_entry_months: 1,
        order_customer_data_months: 24,
        role: 'owner',
        actor: OWNER,
      }),
    ).toEqual({ ok: true, changed: true });
    expect(await read(tenantId)).toEqual({
      customer_entry_months: 1,
      order_customer_data_months: 24,
    });
  });

  it('forbids the annahme role and changes nothing', async () => {
    const tenantId = await newTenant();
    expect(
      await set(tenantId, {
        customer_entry_months: 3,
        order_customer_data_months: 3,
        role: 'annahme',
        actor: STAFF,
      }),
    ).toEqual({ ok: false, error: 'forbidden' });
    expect(await read(tenantId)).toEqual({
      customer_entry_months: 24,
      order_customer_data_months: 24,
    });
    expect(await retentionEvents(tenantId)).toEqual([]);
  });

  it('changes only the own restaurant', async () => {
    const tenantA = await newTenant();
    const tenantB = await newTenant();
    await set(tenantA, {
      customer_entry_months: 2,
      order_customer_data_months: 3,
      role: 'owner',
      actor: OWNER,
    });
    expect(await read(tenantB)).toEqual({
      customer_entry_months: 24,
      order_customer_data_months: 24,
    });
    expect(await retentionEvents(tenantB)).toEqual([]);
  });
});
