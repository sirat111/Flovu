import { readWebsiteOrderLimits, setWebsiteOrderLimits } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';
import { DEFAULT_WEBSITE_ORDER_LIMITS, type SetWebsiteOrderLimitsInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  created,
  OWNER,
  placeWebsiteOrder,
  seedWebsiteShop,
  STAFF,
  websitePickup,
} from './helpers/website-orders.js';

// Grenzen fuer unbezahlte Website-Bestellungen je Restaurant (ADR 0081 Punkt 6). Nur der Inhaber aendert sie, nur im
// erlaubten Bereich; jede echte Aenderung steht als `tenant.website_limits_changed` im Protokoll, mit altem und neuem
// Wert, sonst nichts. Geschrieben als `fluvo_app` ueber `withTenant`.

const DEFAULTS = DEFAULT_WEBSITE_ORDER_LIMITS;

describe('website order limits of a restaurant', () => {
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
    return (await seedTenant(migrator, { name: 'Test-Pizzeria Webgrenze (erfunden)' })).id;
  }

  function read(tenantId: string) {
    return withTenant(tenantId, (tx) => readWebsiteOrderLimits(tx));
  }

  function set(tenantId: string, input: Record<string, unknown>) {
    // Bewusst auch ungueltige Formen: der Kern prueft selbst.
    return withTenant(tenantId, (tx) =>
      setWebsiteOrderLimits(tx, input as unknown as SetWebsiteOrderLimitsInput),
    );
  }

  async function changesOf(tenantId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ actor: string; order_id: string | null; payload: unknown }>(
        `select actor, order_id, payload from order_events
          where type = 'tenant.website_limits_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  // Die Vorgabe steht zweimal: im Schema und als Spalten-Vorgabe der Datenbank.
  it('reads the start values in a new restaurant', async () => {
    expect(await read(await newTenant())).toEqual(DEFAULTS);
  });

  it('lets the owner change all three and records old and new values, nothing else', async () => {
    const tenantId = await newTenant();
    const values = { max_total_cents: 5_000, max_open_per_phone: 1, max_waiting: 4 };
    expect(await set(tenantId, { ...values, role: 'owner', actor: OWNER })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await read(tenantId)).toEqual(values);
    expect(await changesOf(tenantId)).toEqual([
      {
        actor: OWNER,
        order_id: null,
        payload: {
          max_total_cents: { from: 10_000, to: 5_000 },
          max_open_per_phone: { from: 3, to: 1 },
          max_waiting: { from: 10, to: 4 },
        },
      },
    ]);
  });

  it('names only what changed, and writes nothing when nothing changed', async () => {
    const tenantId = await newTenant();
    const change = { ...DEFAULTS, max_waiting: 20, role: 'owner', actor: OWNER };
    expect(await set(tenantId, change)).toEqual({ ok: true, changed: true });
    expect(await set(tenantId, change)).toEqual({ ok: true, changed: false });
    expect((await changesOf(tenantId)).map((event) => event.payload)).toEqual([
      { max_waiting: { from: 10, to: 20 } },
    ]);
  });

  it.each([
    ['no amount', { ...DEFAULTS, max_total_cents: 0 }],
    ['more than 10000 euros', { ...DEFAULTS, max_total_cents: 1_000_001 }],
    ['half a cent', { ...DEFAULTS, max_total_cents: 100.5 }],
    ['101 orders per phone', { ...DEFAULTS, max_open_per_phone: 101 }],
    ['no waiting order', { ...DEFAULTS, max_waiting: 0 }],
    ['a missing value', { max_total_cents: 5_000, max_waiting: 4 }],
    ['an unknown field', { ...DEFAULTS, max_waiting: 4, x: 1 }],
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
    const change = { ...DEFAULTS, max_waiting: 1, role: 'annahme', actor: STAFF };
    expect(await set(tenantId, change)).toEqual({ ok: false, error: 'forbidden' });
    expect(await read(tenantId)).toEqual(DEFAULTS);
    expect(await changesOf(tenantId)).toEqual([]);
  });

  it('changes only the own restaurant', async () => {
    const [tenantA, tenantB] = [await newTenant(), await newTenant()];
    await set(tenantA, { ...DEFAULTS, max_waiting: 2, role: 'owner', actor: OWNER });
    expect(await read(tenantA)).toEqual({ ...DEFAULTS, max_waiting: 2 });
    expect(await read(tenantB)).toEqual(DEFAULTS);
    expect(await changesOf(tenantB)).toEqual([]);
  });

  it('takes effect with the next website order', async () => {
    const shop = await seedWebsiteShop(migrator, 'Einstellung');
    const place = async () =>
      placeWebsiteOrder(shop.tenantId, websitePickup(shop), await read(shop.tenantId));
    created(await place());
    await set(shop.tenantId, { ...DEFAULTS, max_waiting: 1, role: 'owner', actor: OWNER });
    expect(await place()).toEqual({ ok: false, error: 'waiting_limit_reached' });
    await set(shop.tenantId, { ...DEFAULTS, max_waiting: 2, role: 'owner', actor: OWNER });
    created(await place());
  });
});
