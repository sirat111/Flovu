import { readLargeOrderSettings, setLargeOrderSettings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';
import type { SetLargeOrderSettingsInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Grossbestellung am Telefon je Restaurant (FA-01 9b): Grenze in Artikeln und Vorlauf in Stunden, Vorgabe 30 und 24.
// Nur der Inhaber aendert sie, nur im erlaubten Bereich; jede echte Aenderung steht als `tenant.large_order_changed` im
// Protokoll, mit altem und neuem Wert, sonst nichts. Geschrieben als `fluvo_app` ueber `withTenant`.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000511';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000512';
const DEFAULTS = { threshold_items: 30, lead_hours: 24 };

describe('large order settings', () => {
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
    return (await seedTenant(migrator, { name: 'Test-Pizzeria Gross (erfunden)' })).id;
  }

  function read(tenantId: string) {
    return withTenant(tenantId, (tx) => readLargeOrderSettings(tx));
  }

  function set(tenantId: string, input: Record<string, unknown>) {
    // Bewusst auch ungueltige Formen: der Kern prueft selbst.
    return withTenant(tenantId, (tx) =>
      setLargeOrderSettings(tx, input as unknown as SetLargeOrderSettingsInput),
    );
  }

  async function changesOf(tenantId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ actor: string; order_id: string | null; payload: unknown }>(
        `select actor, order_id, payload from order_events
          where type = 'tenant.large_order_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  it('reads 30 items and 24 hours in a new restaurant', async () => {
    expect(await read(await newTenant())).toEqual(DEFAULTS);
  });

  it('lets the owner change both and records old and new values, nothing else', async () => {
    const tenantId = await newTenant();
    const change = { threshold_items: 40, lead_hours: 48, role: 'owner', actor: OWNER };
    expect(await set(tenantId, change)).toEqual({ ok: true, changed: true });
    expect(await read(tenantId)).toEqual({ threshold_items: 40, lead_hours: 48 });
    expect(await changesOf(tenantId)).toEqual([
      {
        actor: OWNER,
        order_id: null,
        payload: { threshold_items: { from: 30, to: 40 }, lead_hours: { from: 24, to: 48 } },
      },
    ]);
  });

  it('names only what changed, and writes nothing when nothing changed', async () => {
    const tenantId = await newTenant();
    const change = { threshold_items: 30, lead_hours: 12, role: 'owner', actor: OWNER };
    expect(await set(tenantId, change)).toEqual({ ok: true, changed: true });
    expect(await set(tenantId, change)).toEqual({ ok: true, changed: false });
    expect((await changesOf(tenantId)).map((event) => event.payload)).toEqual([
      { lead_hours: { from: 24, to: 12 } },
    ]);
  });

  it.each([
    ['no item', { threshold_items: 0, lead_hours: 24 }],
    ['too many items', { threshold_items: 201, lead_hours: 24 }],
    ['no lead time', { threshold_items: 30, lead_hours: 0 }],
    ['more than a week', { threshold_items: 30, lead_hours: 169 }],
    ['a missing value', { threshold_items: 40 }],
    ['an unknown field', { threshold_items: 40, lead_hours: 24, x: 1 }],
  ])('rejects %s and changes nothing', async (_label, values) => {
    const tenantId = await newTenant();
    expect(await set(tenantId, { ...values, role: 'owner', actor: OWNER })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await read(tenantId)).toEqual(DEFAULTS);
    expect(await changesOf(tenantId)).toEqual([]);
  });

  it('forbids the annahme role and changes nothing', async () => {
    const tenantId = await newTenant();
    expect(
      await set(tenantId, { threshold_items: 1, lead_hours: 1, role: 'annahme', actor: STAFF }),
    ).toEqual({ ok: false, error: 'forbidden' });
    expect(await read(tenantId)).toEqual(DEFAULTS);
    expect(await changesOf(tenantId)).toEqual([]);
  });

  it('changes only the own restaurant', async () => {
    const [tenantA, tenantB] = [await newTenant(), await newTenant()];
    await set(tenantA, { threshold_items: 5, lead_hours: 6, role: 'owner', actor: OWNER });
    expect(await read(tenantA)).toEqual({ threshold_items: 5, lead_hours: 6 });
    expect(await read(tenantB)).toEqual(DEFAULTS);
    expect(await changesOf(tenantB)).toEqual([]);
  });
});
