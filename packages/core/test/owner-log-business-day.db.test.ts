import { randomUUID } from 'node:crypto';
import { closeBusinessDay, readOwnerLog, reopenBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedOrderEvent,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Abschluss und Oeffnen des Tages im Protokoll des Inhabers (ADR 0082 Punkt 9): beide Arten in einem eigenen Bereich,
// je Zeile nur der Tag und beim Oeffnen der Grund. Gespeichert sind nur Kennungen, Tag und Grund-Code; den Namen der
// handelnden Person liest das Protokoll live aus `users` (ADR 0052). Auch ein Abschluss, der vor dieser Fassung
// geschrieben wurde, erscheint. Zwei-Tenant: A sieht die Schritte von B nie.
//
// Gegen echtes PostgreSQL mit der Laufzeitrolle. Erfundene Restaurants und Personen.

const FRIDAY = '2026-11-06';
const SATURDAY = '2026-11-07';
const SAT_2200 = new Date('2026-11-07T21:00:00.000Z');
const SAT_2230 = new Date('2026-11-07T21:30:00.000Z');
const SAT_2300 = new Date('2026-11-07T22:00:00.000Z');
// Ein Abschluss aus der Zeit vor dem Oeffnen, als Ereignis schon im Log.
const LEGACY_AT = '2026-11-06T22:00:00.000Z';

const OWNER_NAME = 'Inhaberin Protokoll (erfunden)';
const RENAMED = 'Inhaberin Protokoll B. (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly ownerId: string;
}

describe('closing and reopening the business day in the owner log', () => {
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

  async function fixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: OWNER_NAME,
    });
    return { tenantId: tenant.id, ownerId };
  }

  async function close(f: Fixture, now: Date): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) =>
      closeBusinessDay(
        tx,
        {
          business_date: SATURDAY,
          role: 'owner',
          actor: `user:${f.ownerId}`,
          closed_by: f.ownerId,
        },
        fixedDeps(now),
      ),
    );
    if (!result.ok || !result.changed) throw new Error('test setup: day was not closed');
    return result.closing_id;
  }

  async function reopen(f: Fixture, closingId: string, now: Date): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) =>
      reopenBusinessDay(
        tx,
        {
          closing_id: closingId,
          reason: 'more_orders',
          role: 'owner',
          actor: `user:${f.ownerId}`,
          reopened_by: f.ownerId,
        },
        fixedDeps(now),
      ),
    );
    if (!result.ok || !result.changed) throw new Error('test setup: day was not reopened');
    return result.reopening_id;
  }

  // Abschluss, Oeffnen und erneuter Abschluss mit den Befehlen, dazu ein alter Abschluss und eine Pflege-Aenderung.
  async function history(f: Fixture): Promise<{ readonly ids: readonly string[] }> {
    await seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type: 'business_day.closed',
      actor: `user:${f.ownerId}`,
      payload: { business_date: FRIDAY, closing_id: randomUUID() },
      occurredAt: LEGACY_AT,
    });
    await seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type: 'pickup_time.changed',
      actor: `user:${f.ownerId}`,
      payload: { from: 15, to: 20 },
      occurredAt: LEGACY_AT,
    });
    const first = await close(f, SAT_2200);
    const reopening = await reopen(f, first, SAT_2230);
    const second = await close(f, SAT_2300);
    return { ids: [first, reopening, second] };
  }

  const read = (f: Fixture, input: Parameters<typeof readOwnerLog>[1]) =>
    withTenant(f.tenantId, (tx) => readOwnerLog(tx, input));

  it('shows closing, reopening and closing again, newest first, with the name read live', async () => {
    const f = await fixture('Protokoll');
    const { ids } = await history(f);
    // Der Name gilt so, wie er beim Lesen heisst, nicht wie beim Handeln.
    await runAsTenant(migrator, f.tenantId, () =>
      migrator.query(`update users set display_name = $1 where id = $2`, [RENAMED, f.ownerId]),
    );

    const log = await read(f, { limit: 50 });

    expect(OwnerLogResponseSchema.safeParse(log.page).success).toBe(true);
    expect(log.brokenEventIds).toEqual([]);
    const owner = { kind: 'staff', name: RENAMED, role: 'owner' };
    const dayRows = log.page.entries
      .filter((entry) => entry.area === 'business_day')
      .map(({ actor, change }) => ({ actor, change }));
    expect(dayRows).toEqual([
      { actor: owner, change: { type: 'business_day.closed', business_date: SATURDAY } },
      {
        actor: owner,
        change: { type: 'business_day.reopened', business_date: SATURDAY, reason: 'more_orders' },
      },
      { actor: owner, change: { type: 'business_day.closed', business_date: SATURDAY } },
      { actor: owner, change: { type: 'business_day.closed', business_date: FRIDAY } },
    ]);
    // Keine Kennung eines Abschlusses oder einer Oeffnung in der Antwort.
    const page = JSON.stringify(log.page);
    for (const id of ids) expect(page).not.toContain(id);
  });

  it('the area business_day holds exactly these steps, and no other area holds them', async () => {
    const f = await fixture('Bereich');
    await history(f);

    const types = async (input: Parameters<typeof readOwnerLog>[1]) =>
      (await read(f, input)).page.entries.map((entry) => entry.change.type);

    expect(await types({ area: 'business_day', limit: 50 })).toEqual([
      'business_day.closed',
      'business_day.reopened',
      'business_day.closed',
      'business_day.closed',
    ]);
    expect(await types({ area: 'hours_zones', limit: 50 })).toEqual(['pickup_time.changed']);
    expect(await types({ area: 'orders', limit: 50 })).toEqual([]);
    expect(await types({ role: 'owner', limit: 50 })).toContain('business_day.reopened');
    expect(await types({ role: 'annahme', limit: 50 })).toEqual([]);
  });

  it('keeps names and free text out of the stored events', async () => {
    const f = await fixture('Gespeichert');
    await history(f);

    const stored = await runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<{ payload: unknown }>(
        `select payload from order_events
          where type in ('business_day.closed', 'business_day.reopened')`,
      );
      return res.rows.map((row) => row.payload);
    });

    expect(stored).toHaveLength(4);
    expect(JSON.stringify(stored)).not.toContain(OWNER_NAME);
  });

  it('two-tenant: A never sees the closing or reopening of B', async () => {
    const a = await fixture('Protokoll A');
    const b = await fixture('Protokoll B');
    await history(b);

    const ofA = await read(a, { area: 'business_day', limit: 50 });
    expect(ofA.page.entries).toEqual([]);
    const ofB = await read(b, { area: 'business_day', limit: 50 });
    expect(ofB.page.entries).toHaveLength(4);
  });
});
