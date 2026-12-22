import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  RestaurantAccessLogWriteFailed,
  writeRestaurantAccessLog,
} from '../src/restaurant-access-log.js';

// Der Schreiber für das Event-Log des Restaurants an der Naht der Zugriffs-Sitzung (ADR 0075 Punkt 4): Beginn wird
// `operator.entered`, Ende `operator.left`, geschrieben unter `withTenant` des Restaurants aus dem Eintrag. Gelesen mit
// der Laufzeitrolle `fluvo_app` unter dem Tenant (RLS greift). Zwei Restaurants: Ein Eintrag für A landet nie in B.
// Erfundene Testdaten.

interface StoredEvent {
  readonly type: string;
  readonly actor: string;
  readonly order_id: string | null;
  readonly payload: unknown;
}

describe('writeRestaurantAccessLog', () => {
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

  async function freshTenant(label: string): Promise<string> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria ${label} ${randomUUID().slice(0, 8)} (erfunden)`,
    });
    return tenant.id;
  }

  async function eventsOf(tenantId: string): Promise<readonly StoredEvent[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<StoredEvent>(
        `select type, actor, order_id::text as order_id, payload from order_events
          order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  it.each([
    ['started', 'operator.entered'],
    ['ended', 'operator.left'],
  ] as const)('writes %s as %s in the restaurant of the entry', async (event, type) => {
    const tenantId = await freshTenant(`Naht ${event}`);
    const accountId = randomUUID();

    // Ein Ende nennt seinen Grund; ins Protokoll des Restaurants geht er nicht (Payload bleibt leer).
    await writeRestaurantAccessLog(
      event === 'started'
        ? { event, accountId, tenantId }
        : { event, accountId, tenantId, reason: 'left' },
    );

    const events = await eventsOf(tenantId);
    expect(events.map((e) => ({ type: e.type, actor: e.actor, order_id: e.order_id }))).toEqual([
      { type, actor: `operator:${accountId}`, order_id: null },
    ]);
    expect(events[0]?.payload ?? {}).toEqual({});
  });

  it('throws when the command refuses the entry, and writes nothing', async () => {
    const tenantId = await freshTenant('Naht ungueltig');

    await expect(
      writeRestaurantAccessLog({ event: 'started', accountId: 'not-a-uuid', tenantId }),
    ).rejects.toThrow();

    expect(await eventsOf(tenantId)).toEqual([]);
  });

  // Ein Restaurant, das es nicht gibt: Der Fremdschlüssel von `order_events` auf `tenants` greift (23503). Der Fehler
  // sagt, welches Protokoll scheiterte, trägt den SQLSTATE dort, wo der Meldeweg ihn liest, und nennt weder das Konto
  // noch das Restaurant.
  it('throws a named failure with the SQLSTATE when the database refuses the entry', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();

    const thrown = await writeRestaurantAccessLog({ event: 'started', accountId, tenantId }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(thrown).toBeInstanceOf(RestaurantAccessLogWriteFailed);
    if (!(thrown instanceof RestaurantAccessLogWriteFailed)) return;
    expect(thrown.name).toBe('RestaurantAccessLogWriteFailed');
    expect(thrown.code).toBe('23503');
    expect(thrown.cause).toBeInstanceOf(Error);
    for (const id of [accountId, tenantId]) expect(thrown.message).not.toContain(id);
  });

  it('two restaurants: an entry for A is written in A only', async () => {
    const a = await freshTenant('Naht A');
    const b = await freshTenant('Naht B');
    const accountId = randomUUID();

    await writeRestaurantAccessLog({ event: 'started', accountId, tenantId: a });
    await writeRestaurantAccessLog({ event: 'ended', accountId, tenantId: a, reason: 'left' });

    expect((await eventsOf(a)).map((e) => e.type)).toEqual(['operator.entered', 'operator.left']);
    expect(await eventsOf(b)).toEqual([]);
  });
});
