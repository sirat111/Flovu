import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitation, createMenuCategory } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { createTenant } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  CreateMenuCategoryResponseSchema,
  CreateMenuItemResponseSchema,
  MenuMaintenanceSchema,
  RedeemInvitationResponseSchema,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { SESSION_COOKIE } from './helpers/auth-fixture.js';

// Ein echtes Restaurant ohne Testdaten bis zur ersten Pflege der Karte (ADR 0026 Teilentscheidung 6-A):
// Betreiber legt es an und stellt die Erst-Einladung aus → Inhaber loest ein und meldet sich an → leere
// Karte → erste Kategorie und erstes Gericht. Ein zweites Restaurant bleibt fuer diese Sitzung
// unsichtbar. Erfundene Namen, feste Uhr.

const NOW = new Date('2026-11-11T09:00:00.000Z');
const PIN = '8642';
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000bb';

const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size) => randomBytes(size),
};

type App = ReturnType<typeof buildApp>;

function sessionCookieOf(setCookie: string | string[] | undefined): string {
  const all = Array.isArray(setCookie) ? setCookie : setCookie === undefined ? [] : [setCookie];
  for (const cookie of all) {
    const pair = cookie.split(';')[0];
    if (pair?.startsWith(`${SESSION_COOKIE}=`)) return pair;
  }
  throw new Error('sign-in returned no session');
}

describe('a fresh tenant from the operator script up to the first dish', () => {
  let migrator: DbClient;
  let app: App;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = buildApp({ deps });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function newTenant(): Promise<string> {
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: 'Testlokal Start (erfunden)',
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 904',
      },
      deps,
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    return created.tenantId;
  }

  // Betreiber: Erst-Einladung ohne Person und ohne E-Mail → Inhaber loest ein → meldet sich an.
  async function onboardOwner(tenantId: string): Promise<string> {
    const invitation = await createInvitation({ tenantId, purpose: 'owner_setup' }, deps);
    if (!invitation.ok) throw new Error(`createInvitation: ${invitation.error}`);

    const redeemed = await app.inject({
      method: 'POST',
      url: '/api/invitations/redeem',
      payload: { token: invitation.token, pin: PIN },
    });
    expect(redeemed.statusCode).toBe(200);
    const device = RedeemInvitationResponseSchema.parse(redeemed.json());
    expect(device.user_id).toBe(invitation.user_id);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { device_token: device.device_token, user_id: device.user_id, pin: PIN },
    });
    expect(login.statusCode).toBe(200);
    return sessionCookieOf(login.headers['set-cookie']);
  }

  it('lets the owner sign in, see an empty menu and add the first category and dish', async () => {
    const tenantId = await newTenant();
    const cookie = await onboardOwner(tenantId);

    const empty = await app.inject({
      method: 'GET',
      url: '/api/menu/maintenance',
      headers: { cookie },
    });
    expect(empty.statusCode).toBe(200);
    expect(MenuMaintenanceSchema.parse(empty.json())).toEqual({
      categories: [],
      archived: [],
      items: [],
    });

    const category = await app.inject({
      method: 'POST',
      url: '/api/menu/categories',
      headers: { cookie },
      payload: { name: 'Pizza (erfunden)', idempotency_key: randomUUID() },
    });
    expect(category.statusCode).toBe(201);
    const { categoryId } = CreateMenuCategoryResponseSchema.parse(category.json());

    const dish = await app.inject({
      method: 'POST',
      url: '/api/menu/items',
      headers: { cookie },
      payload: {
        category_id: categoryId,
        name: 'Pizza Erstling (erfunden)',
        tax_rate: 'reduced',
        prices: [],
        default_price_cents: 950,
        idempotency_key: randomUUID(),
      },
    });
    expect(dish.statusCode).toBe(201);
    const { itemId } = CreateMenuItemResponseSchema.parse(dish.json());

    const filled = MenuMaintenanceSchema.parse(
      (
        await app.inject({ method: 'GET', url: '/api/menu/maintenance', headers: { cookie } })
      ).json(),
    );
    expect(filled.categories.map((c) => c.id)).toEqual([categoryId]);
    expect(filled.items.map((i) => i.id)).toContain(itemId);
  });

  it('refuses a second first-time invitation once the owner exists', async () => {
    const tenantId = await newTenant();
    await onboardOwner(tenantId);
    expect(await createInvitation({ tenantId, purpose: 'owner_setup' }, deps)).toEqual({
      ok: false,
      error: 'owner_exists',
    });
  });

  it("keeps a second restaurant out of reach of the first owner's session (404)", async () => {
    const tenantA = await newTenant();
    const tenantB = await newTenant();
    const cookieA = await onboardOwner(tenantA);
    const ownCategory = await app.inject({
      method: 'POST',
      url: '/api/menu/categories',
      headers: { cookie: cookieA },
      payload: { name: 'Salate A (erfunden)', idempotency_key: randomUUID() },
    });
    expect(ownCategory.statusCode).toBe(201);
    const categoryA = CreateMenuCategoryResponseSchema.parse(ownCategory.json()).categoryId;
    const categoryB = await withTenant(tenantB, (tx) =>
      createMenuCategory(
        tx,
        { role: 'owner', actor: OWNER_ACTOR, name: 'Pasta B (erfunden)' },
        deps,
      ),
    );
    if (!categoryB.ok) throw new Error(`createMenuCategory: ${categoryB.error}`);

    const rename = await app.inject({
      method: 'POST',
      url: `/api/menu/categories/${categoryB.categoryId}/name`,
      headers: { cookie: cookieA },
      payload: { name: 'Fremd (erfunden)' },
    });
    expect(rename.statusCode).toBe(404);
    expect(rename.json()).toEqual({ error: 'not_found' });

    // Gegenprobe: Dieselbe Route aendert A's eigene Kategorie. Die 404 oben kommt also vom Befehl unter
    // A's Tenant, nicht von einer unbekannten Route (die antwortet genauso).
    const renameOwn = await app.inject({
      method: 'POST',
      url: `/api/menu/categories/${categoryA}/name`,
      headers: { cookie: cookieA },
      payload: { name: 'Salate A neu (erfunden)' },
    });
    expect(renameOwn.statusCode).toBe(200);

    const readA = MenuMaintenanceSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/menu/maintenance',
          headers: { cookie: cookieA },
        })
      ).json(),
    );
    expect(readA.categories.map((c) => [c.id, c.name])).toEqual([
      [categoryA, 'Salate A neu (erfunden)'],
    ]);

    const namesInB = await withTenant(tenantB, async (tx) => {
      // Die Kategorie von B traegt nach dem Versuch von A noch ihren Namen.
      const res = await tx.execute<{ name: string }>(
        sql`select name from menu_categories where id = ${categoryB.categoryId}`,
      );
      return res.rows.map((r) => r.name);
    });
    expect(namesInB).toEqual(['Pasta B (erfunden)']);
  });
});
