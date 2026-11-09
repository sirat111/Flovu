import { randomBytes, randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogResponseSchema, type OwnerLogResponse } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Protokoll des Inhabers ueber die Route: nur der Inhaber, nur das eigene Restaurant, nur Pflege-Ereignisse. Eine
// Bestellung mit Kundendaten steht nie darin, weder als Zeile noch als Wert. Die Query wird geprueft, die Antwort vor
// dem Senden gegen das Schema. Ein kaputtes Ereignis faellt einzeln heraus, im Log steht nur seine ID. Erfundene
// Testdaten.

const NOW = new Date('2026-10-16T17:30:00.000Z');
const CONTACT_NAME = 'Protokoll Kundin (erfunden)';
const CONTACT_PHONE = '+49 30 23125 417';
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

type App = ReturnType<typeof buildApp>;

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('GET /api/owner-log', () => {
  let migrator: DbClient;
  let app: App;
  const logLines: string[] = [];
  let ownerA: SessionFixture;
  let annahmeA: SessionFixture;
  let ownerB: SessionFixture;
  let itemA: string;
  let itemB: string;
  let orderA: string;
  let broken: string;

  async function rename(session: SessionFixture, name: string): Promise<void> {
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(`update users set display_name = $1 where id = $2`, [
        name,
        session.userId,
      ]);
    });
  }

  function get(url: string, cookie?: string) {
    return app.inject({
      method: 'GET',
      url,
      ...(cookie === undefined ? {} : { headers: { cookie } }),
    });
  }

  async function log(url: string, cookie = ownerA.cookie): Promise<OwnerLogResponse> {
    const res = await get(url, cookie);
    expect(res.statusCode).toBe(200);
    return OwnerLogResponseSchema.parse(res.json());
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    ownerA = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    annahmeA = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: ownerA.tenant,
      now: NOW,
    });
    ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    await rename(ownerA, 'Sven (erfunden)');
    await rename(annahmeA, 'Jana (erfunden)');
    await rename(ownerB, 'Fremder Inhaber (erfunden)');
    const treeA = await seedMenuTree(migrator, ownerA.tenantId);
    const a = await seedOrderableItem(migrator, ownerA.tenantId, treeA.categoryId, {
      name: 'Cola 0,33 l (erfunden)',
    });
    itemA = a.itemId;
    const treeB = await seedMenuTree(migrator, ownerB.tenantId);
    itemB = (
      await seedOrderableItem(migrator, ownerB.tenantId, treeB.categoryId, {
        name: 'Fremde Pizza (erfunden)',
      })
    ).itemId;

    app = buildApp({ deps, log: collectingLog(logLines) });

    // Eine Bestellung mit Kundendaten: Sie und ihre Ereignisse gehoeren nie ins Protokoll.
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: annahmeA.cookie },
      payload: {
        order_type: 'pickup',
        idempotency_key: `owner-log-${randomUUID()}`,
        contact_name: CONTACT_NAME,
        contact_phone: CONTACT_PHONE,
        items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 1 }],
      },
    });
    expect(created.statusCode).toBe(201);
    orderA = created.json<{ order_id: string }>().order_id;

    const off = await app.inject({
      method: 'POST',
      url: `/api/menu/items/${itemA}/availability`,
      headers: { cookie: annahmeA.cookie },
      payload: { available: false },
    });
    expect(off.statusCode).toBe(200);
    const closure = await app.inject({
      method: 'POST',
      url: '/api/closures',
      headers: { cookie: ownerA.cookie },
      payload: { kind: 'feiertag', date_from: '2026-12-24', date_to: '2026-12-24' },
    });
    expect(closure.statusCode).toBe(201);
    const foreign = await app.inject({
      method: 'POST',
      url: `/api/menu/items/${itemB}/archive`,
      headers: { cookie: ownerB.cookie },
      payload: {},
    });
    expect(foreign.statusCode).toBe(200);
    // Ein Ereignis, dessen Payload nicht passt; es ist das aelteste.
    broken = await seedOrderEvent(migrator, ownerA.tenantId, {
      orderId: null,
      type: 'menu_item.price_changed',
      actor: ownerA.actor,
      payload: { item_id: itemA, from: 'acht Euro' },
      occurredAt: '2026-10-01T10:00:00.000Z',
    });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  it('shows the owner the changes of the own restaurant, newest first, with names', async () => {
    const page = await log('/api/owner-log');

    expect(page.entries.map((e) => e.change.type)).toEqual([
      'closure.added',
      'menu_item.availability_changed',
    ]);
    expect(page.entries.map((e) => e.actor)).toEqual([
      { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' },
      { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    ]);
    expect(page.entries[1]?.change).toEqual({
      type: 'menu_item.availability_changed',
      item: 'Cola 0,33 l (erfunden)',
      available: false,
    });
    expect(page.next).toBeNull();
  });

  it('carries no customer data, no order and nothing of another restaurant', async () => {
    const res = await get('/api/owner-log', ownerA.cookie);
    const text = res.body;
    for (const forbidden of [CONTACT_NAME, CONTACT_PHONE, '23125', orderA, itemB, 'Fremd']) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).not.toContain('order.');
    expect(text).not.toContain('signed_in');
  });

  it('logs only the id of a broken event, never a value', async () => {
    logLines.length = 0;
    await log('/api/owner-log');
    const lines = logLines.filter((line) => line.includes(broken));
    expect(lines).toHaveLength(1);
    // Die gemessene Antwortzeit kann zufaellig Ziffernfolgen enthalten; sie bleibt aus der Suche.
    const scanned = logLines
      .map((line) => line.replace(/"responseTime":[0-9.e+-]+/g, ''))
      .join('\n');
    for (const forbidden of ['acht Euro', 'Sven', 'Jana', 'Cola', CONTACT_NAME, '23125']) {
      expect(scanned).not.toContain(forbidden);
    }
  });

  it('filters by area and by the role annahme', async () => {
    expect((await log('/api/owner-log?area=menu')).entries.map((e) => e.change.type)).toEqual([
      'menu_item.availability_changed',
    ]);
    expect((await log('/api/owner-log?area=ki_stop')).entries).toEqual([]);
    expect(
      (await log('/api/owner-log?role=annahme&limit=3')).entries.map((e) => e.change.type),
    ).toEqual(['menu_item.availability_changed']);
  });

  it('pages backwards with the cursor', async () => {
    const first = await log('/api/owner-log?limit=1');
    expect(first.entries.map((e) => e.change.type)).toEqual(['closure.added']);
    expect(first.next).not.toBeNull();
    const cursor = first.next;
    if (cursor === null) return;
    const query = new URLSearchParams({ limit: '1', before_at: cursor.at, before_id: cursor.id });
    const second = await log(`/api/owner-log?${query.toString()}`);
    expect(second.entries.map((e) => e.change.type)).toEqual(['menu_item.availability_changed']);
  });

  it('answers 400 for an invalid query', async () => {
    for (const query of [
      'limit=51',
      'area=orders',
      `before_id=${randomUUID()}`,
      `tenant_id=${ownerB.tenantId}`,
    ]) {
      const res = await get(`/api/owner-log?${query}`, ownerA.cookie);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(ownerB.tenantId);
    }
  });

  it('two-tenant: B sees only B, by its own session', async () => {
    const page = await log('/api/owner-log', ownerB.cookie);
    expect(page.entries.map((e) => e.change)).toEqual([
      { type: 'menu_item.archived', item: 'Fremde Pizza (erfunden)' },
    ]);
    expect(JSON.stringify(page)).not.toContain(itemA);
  });

  it('answers 403 for the annahme role and 401 without a session', async () => {
    expect((await get('/api/owner-log', annahmeA.cookie)).statusCode).toBe(403);
    expect((await get('/api/owner-log')).statusCode).toBe(401);
  });
});
