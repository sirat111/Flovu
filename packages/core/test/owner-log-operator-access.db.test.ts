import { randomUUID } from 'node:crypto';
import { readOwnerLog } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedMenuTree,
  seedOrderableItem,
  seedOrderEvent,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogAreaSchema, OwnerLogResponseSchema, type OwnerLogArea } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Der Inhaber sieht im eigenen Protokoll, wann der Betreiber in seinem Betrieb war (ADR 0075 Punkt 4, Entscheidung 6):
// Beginn und Ende im Bereich `operator_access`, mit der Art `operator`, ohne Namen, ohne Rolle, ohne Konto-ID. Die
// Ereignisse legt die Eigentümer-Rolle roh unter Tenant-Kontext an, damit Zeit und Reihenfolge genau feststehen;
// gelesen wird über `withTenant` als `fluvo_app`. Zwei Restaurants: B sieht den Zugriff auf A nie. Erfundene Testdaten.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 9, 10, minute, 0)).toISOString();

const OPERATOR_ACTOR = { kind: 'operator', name: null, role: null };
const PERSON_NAME = 'Sven Protokolltest (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly ownerId: string;
  readonly itemId: string;
}

describe('readOwnerLog with the operator access', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function fixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: PERSON_NAME,
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Pizza Protokolltest (erfunden)',
    });
    return { tenantId: tenant.id, ownerId, itemId: item.itemId };
  }

  // Ein Zugriff des Betreibers (Minute 1 bis 3), dazwischen eine Pflege-Änderung der Inhaberin (Minute 2).
  async function accessWithChange(f: Fixture, accountId: string): Promise<void> {
    const actor = `operator:${accountId}`;
    await seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type: 'operator.entered',
      actor,
      payload: {},
      occurredAt: at(1),
    });
    await seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type: 'menu_item.archived',
      actor: `user:${f.ownerId}`,
      payload: { item_id: f.itemId },
      occurredAt: at(2),
    });
    await seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type: 'operator.left',
      actor,
      payload: {},
      occurredAt: at(3),
    });
  }

  function read(f: Fixture, area?: OwnerLogArea) {
    return withTenant(f.tenantId, (tx) =>
      readOwnerLog(tx, area === undefined ? { limit: 50 } : { area, limit: 50 }),
    );
  }

  it('lists start and end in the view of everything, newest first, as the operator', async () => {
    const f = await fixture('Protokoll Zugriff');
    const accountId = randomUUID();
    await accessWithChange(f, accountId);

    const all = await read(f);

    expect(OwnerLogResponseSchema.safeParse(all.page).success).toBe(true);
    expect(all.brokenEventIds).toEqual([]);
    expect(all.page.entries.map((e) => [e.area, e.change, e.actor])).toEqual([
      ['operator_access', { type: 'operator.left' }, OPERATOR_ACTOR],
      ['menu', expect.objectContaining({ type: 'menu_item.archived' }), expect.anything()],
      ['operator_access', { type: 'operator.entered' }, OPERATOR_ACTOR],
    ]);
    for (const entry of all.page.entries.filter((e) => e.area === 'operator_access')) {
      expect(entry.warning_confirmed).toBe(false);
    }
    expect(JSON.stringify(all.page)).not.toContain(accountId);
  });

  it('lists exactly start and end when filtered on the area of the operator access', async () => {
    const f = await fixture('Protokoll Bereich');
    await accessWithChange(f, randomUUID());

    const filtered = await read(f, 'operator_access');

    expect(filtered.brokenEventIds).toEqual([]);
    expect(filtered.page.entries.map((e) => e.change)).toEqual([
      { type: 'operator.left' },
      { type: 'operator.entered' },
    ]);
  });

  it('lists them in no other area', async () => {
    const f = await fixture('Protokoll andere Bereiche');
    await accessWithChange(f, randomUUID());

    for (const area of OwnerLogAreaSchema.options.filter((a) => a !== 'operator_access')) {
      const page = (await read(f, area)).page;
      expect(
        page.entries.filter((e) => e.change.type.startsWith('operator.')),
        area,
      ).toEqual([]);
    }
  });

  // Der Betreiber ist keine Person des Restaurants; auch wenn sein Konto zufällig die UUID der Inhaberin trägt.
  it('never names a person, even when the account id equals the user id of the owner', async () => {
    const f = await fixture('Protokoll gleiche ID');
    await accessWithChange(f, f.ownerId);

    const filtered = await read(f, 'operator_access');

    expect(filtered.page.entries.map((e) => e.actor)).toEqual([OPERATOR_ACTOR, OPERATOR_ACTOR]);
    expect(JSON.stringify(filtered.page)).not.toContain(PERSON_NAME);
  });

  it('does not count the operator access as a person when filtered by role', async () => {
    const f = await fixture('Protokoll Rolle Zugriff');
    await accessWithChange(f, randomUUID());

    const asOwner = await withTenant(f.tenantId, (tx) =>
      readOwnerLog(tx, { role: 'owner', limit: 50 }),
    );

    expect(asOwner.page.entries.map((e) => e.change.type)).toEqual(['menu_item.archived']);
  });

  it('two restaurants: the access to A is not in the log of B', async () => {
    const a = await fixture('Protokoll Zugriff A');
    const b = await fixture('Protokoll Zugriff B');
    await accessWithChange(a, randomUUID());

    expect((await read(a, 'operator_access')).page.entries).toHaveLength(2);
    expect((await read(b, 'operator_access')).page.entries).toEqual([]);
    expect(
      (await read(b)).page.entries.filter((e) => e.change.type.startsWith('operator.')),
    ).toEqual([]);
  });
});
