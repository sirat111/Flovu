import { randomBytes, randomUUID } from 'node:crypto';
import { resolveTenantByHost, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeSiteLabel,
  seedDeliveryZone,
  seedIntakeTablet,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedSiteHost,
  seedTenant,
  setLastSeenAt,
  type DbClient,
  type OrderableItem,
  type SeededTenant,
} from '@fluvo/db/testing';
import { MAX_CHOICE_GROUPS, MAX_ORDER_POSITIONS, MAX_POSITION_OPTIONS } from '@fluvo/schemas';
import { WebsitePreviewResultSchema } from '@fluvo/schemas/site';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { GUEST_ADDRESS_HEADER, SITE_KEY_HEADER } from '../src/site-key.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';

// `POST /api/public/site/preview?host=<Rechnername>`: Summe, Gebuehr und Zeit fuer den Gast der Website (ADR 0081 Punkte
// 2, 3, 5 und 6). Das Restaurant folgt allein aus dem mitgegebenen Rechnernamen, nie aus Sitzung, `Host` oder Body.
// Fehlender, ungueltiger und unbekannter Name bekommen dieselbe neutrale Antwort wie ein unbekannter Weg. Gebremst wird
// je Anschluss des Gastes, vor jeder Abfrage. Ein fachliches Nein ist eine Antwort (200 mit `ok: false`), kein Fehler.
// Gegen echtes PostgreSQL als Laufzeitrolle; die Doppel zaehlen nur mit. Erfundene Restaurants und Adressen aus den
// Dokumentationsbereichen, Schluessel entstehen im Test.

vi.mock('@fluvo/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluvo/db')>();
  return {
    ...original,
    resolveTenantByHost: vi.fn(original.resolveTenantByHost),
    withTenant: vi.fn(original.withTenant),
  };
});

const lookups = vi.mocked(resolveTenantByHost);
const tenantReads = vi.mocked(withTenant);

const PATH = '/api/public/site/preview';
// Dienstag 12:00 in Berlin, im Oeffnungsfenster beider Restaurants.
const START = new Date('2026-10-06T10:00:00.000Z');
const KEY = randomBytes(32).toString('base64url');
const GUEST = '203.0.113.41';
const NEUTRAL = JSON.stringify({ error: 'not_found' });

interface Shop {
  readonly tenant: SeededTenant;
  readonly tenantId: string;
  readonly tabletId: string;
  readonly host: string;
  readonly pizza: OrderableItem;
  readonly postalCode: string;
}

async function seedShop(
  migrator: DbClient,
  label: string,
  spec: { readonly priceCents: number; readonly feeCents: number; readonly postalCode: string },
): Promise<Shop> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  const tenantId = tenant.id;
  const tree = await seedMenuTree(migrator, tenantId);
  // In beiden Restaurants derselbe Name: Eine Verwechslung faellt am Preis auf.
  const pizza = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Pizza Vorschau (erfunden)',
    priceCents: spec.priceCents,
  });
  await seedDeliveryZone(migrator, tenantId, {
    name: `Testviertel ${label} (erfunden)`,
    postalCode: spec.postalCode,
    deliveryFeeCents: spec.feeCents,
    minOrderCents: 500,
    deliveryTimeMinutes: 35,
  });
  await seedOpeningHours(migrator, tenantId, { weekday: 2, openTime: '11:00', closeTime: '22:00' });
  const tabletId = await seedIntakeTablet(migrator, tenantId);
  await setLastSeenAt(migrator, tenantId, tabletId, START);
  const host = `${fakeSiteLabel('beispiel-vorschau')}.localhost`;
  await seedSiteHost(migrator, tenantId, host);
  return { tenant, tenantId, tabletId, host, pizza, postalCode: spec.postalCode };
}

let migrator: DbClient;
let a: Shop;
let b: Shop;
const apps: FastifyInstance[] = [];

function app(options: BuildAppOptions = {}): FastifyInstance {
  const built = buildApp({ deps: movableClock(START).deps, site: { keys: [KEY] }, ...options });
  apps.push(built);
  return built;
}

const pickup = (shop: Shop, quantity = 1) => ({
  order_type: 'pickup',
  items: [{ item_id: shop.pizza.itemId, variant_id: shop.pizza.variantId, quantity }],
});
const delivery = (shop: Shop, postalCode = shop.postalCode) => ({
  ...pickup(shop),
  order_type: 'delivery',
  delivery_address: { postal_code: postalCode },
});

interface Call {
  // Die rohe Abfrage hinter dem Pfad, damit sich auch kaputte Formen senden lassen.
  readonly query?: string;
  readonly host?: string;
  readonly body?: unknown;
  // Der fertige Text statt `body`, fuer Faelle an der Groessengrenze.
  readonly raw?: string;
  readonly guest?: string;
  readonly headers?: Record<string, string>;
}

function send(target: FastifyInstance, call: Call): Promise<LightMyRequestResponse> {
  const query =
    call.query ??
    (call.host === undefined ? '' : `?${new URLSearchParams({ host: call.host }).toString()}`);
  return target.inject({
    method: 'POST',
    url: `${PATH}${query}`,
    headers: {
      'content-type': 'application/json',
      [SITE_KEY_HEADER]: KEY,
      [GUEST_ADDRESS_HEADER]: call.guest ?? GUEST,
      ...call.headers,
    },
    payload: call.raw ?? JSON.stringify(call.body ?? pickup(a)),
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await seedShop(migrator, 'Aue', { priceCents: 1100, feeCents: 250, postalCode: '99911' });
  b = await seedShop(migrator, 'Berg', { priceCents: 1900, feeCents: 400, postalCode: '99912' });
});

beforeEach(() => {
  lookups.mockClear();
  tenantReads.mockClear();
});

afterEach(async () => {
  for (const built of apps.splice(0)) await built.close();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/public/site/preview — the answer', () => {
  it('names goods, fee, total and time and nothing internal', async () => {
    const res = await send(app(), { host: a.host, body: delivery(a) });
    expect(res.statusCode).toBe(200);
    expect(WebsitePreviewResultSchema.parse(res.json())).toMatchObject({
      ok: true,
      order_type: 'delivery',
      subtotal_cents: 1100,
      delivery_fee_cents: 250,
      total_cents: 1350,
      promised_minutes: 35,
    });
    for (const internal of [a.tenantId, a.tabletId, 'zone', 'tenant', 'tax']) {
      expect(res.body).not.toContain(internal);
    }
  });

  it('accepts the host with a port, as the site passes it on', async () => {
    const res = await send(app(), { host: `${a.host}:4321` });
    expect(res.json()).toMatchObject({ ok: true, total_cents: 1100 });
  });

  it('answers a refusal of the restaurant with 200 and its reason', async () => {
    const res = await send(app(), { host: a.host, body: delivery(a, '99999') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  it('refuses while the tablet of this restaurant is silent, by the clock of the app', async () => {
    const clock = movableClock(START);
    const target = app({ deps: clock.deps });
    expect((await send(target, { host: a.host })).json()).toMatchObject({ ok: true });
    clock.advance(120_000);
    const res = await send(target, { host: a.host });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: false, error: 'intake_unreachable' });
  });

  it('refuses a body with personal data or an amount without naming it', async () => {
    const target = app();
    for (const extra of [
      { contact_phone: '+49 30 23125 611' },
      { expected_total_cents: 1 },
      { tenant_id: b.tenantId },
    ]) {
      const res = await send(target, { host: a.host, body: { ...pickup(a), ...extra } });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_input' });
      for (const value of Object.values(extra)) expect(res.body).not.toContain(String(value));
    }
    // Abgelehnt, bevor die Datenbank gefragt wird.
    expect(lookups).not.toHaveBeenCalled();
    expect(tenantReads).not.toHaveBeenCalled();
  });
});

describe('POST /api/public/site/preview — the size of a body', () => {
  // Der groesste Warenkorb, den die Form zulaesst: 50 Positionen mit je 10 Extras und 5 Wahlen.
  const largest = () => ({
    order_type: 'delivery',
    items: Array.from({ length: MAX_ORDER_POSITIONS }, () => ({
      item_id: a.pizza.itemId,
      variant_id: a.pizza.variantId,
      quantity: 99,
      option_ids: Array.from({ length: MAX_POSITION_OPTIONS }, () => randomUUID()),
      choice_ids: Array.from({ length: MAX_CHOICE_GROUPS }, () => randomUUID()),
    })),
    delivery_address: { postal_code: a.postalCode },
  });

  it('reads the largest basket the form allows', async () => {
    const res = await send(app(), { host: a.host, body: largest() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: false, error: 'large_order' });
  });

  it('refuses one byte more than 64 KiB before reading it, and asks the database nothing', async () => {
    const target = app();
    const base = JSON.stringify(pickup(a));
    const atLimit = `${base}${' '.repeat(65_536 - base.length)}`;
    expect((await send(target, { host: a.host, raw: atLimit })).statusCode).toBe(200);
    lookups.mockClear();
    const res = await send(target, { host: a.host, raw: `${atLimit} ` });
    expect(res.statusCode).toBe(413);
    expect(lookups).not.toHaveBeenCalled();
  });
});

describe('POST /api/public/site/preview — which restaurant', () => {
  it('prices each restaurant by its own menu and never a dish of the other', async () => {
    const target = app();
    expect((await send(target, { host: a.host, body: pickup(a) })).json()).toMatchObject({
      total_cents: 1100,
    });
    expect((await send(target, { host: b.host, body: pickup(b) })).json()).toMatchObject({
      total_cents: 1900,
    });
    const unknown = { ok: false, error: 'not_found', item_index: 0 };
    expect((await send(target, { host: a.host, body: pickup(b) })).json()).toEqual(unknown);
    expect((await send(target, { host: b.host, body: pickup(a) })).json()).toEqual(unknown);
    // Das Gebiet des anderen Restaurants gibt es hier nicht.
    expect((await send(target, { host: a.host, body: delivery(a, b.postalCode) })).json()).toEqual({
      ok: false,
      error: 'outside_delivery_area',
    });
  });

  it('follows only the parameter, not a session, a header or a further parameter', async () => {
    const session = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: b.tenant,
      now: START,
    });
    const res = await send(app(), {
      query: `?${new URLSearchParams({ host: a.host, tenant_id: b.tenantId }).toString()}`,
      headers: {
        host: b.host,
        'x-forwarded-host': b.host,
        cookie: session.cookie,
      },
    });
    expect(res.json()).toMatchObject({ ok: true, total_cents: 1100 });
    expect(tenantReads.mock.calls.map(([tenantId]) => tenantId)).toEqual([a.tenantId]);
  });

  it('answers a missing, broken and unknown host like an unknown path, without an echo', async () => {
    const target = app();
    const reference = await target.inject({ method: 'POST', url: '/api/gibt-es-nicht' });
    expect(reference.body).toBe(NEUTRAL);
    const stranger = `${fakeSiteLabel('beispiel-fremd')}.localhost`;
    for (const query of [
      '',
      '?host=',
      '?host=%20',
      `?host=${a.host}&host=${a.host}`,
      `?host=${encodeURIComponent(`https://${a.host}`)}`,
      `?host=${'x'.repeat(400)}`,
      `?host=${stranger}`,
    ]) {
      const res = await send(target, { query });
      expect(res.statusCode, query).toBe(404);
      expect(res.body, query).toBe(NEUTRAL);
    }
    expect(tenantReads).not.toHaveBeenCalled();
  });
});

describe('POST /api/public/site/preview — door and brake', () => {
  it('asks the database nothing without the key', async () => {
    const res = await send(app(), { host: a.host, headers: { [SITE_KEY_HEADER]: 'falsch' } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
    expect(lookups).not.toHaveBeenCalled();
  });

  it('does not exist without configured keys', async () => {
    const res = await send(app({ site: { keys: [] } }), { host: a.host });
    expect(res.statusCode).toBe(404);
    expect(res.body).toBe(NEUTRAL);
  });

  it('slows down one guest before any query, not the next one, and lets go after the window', async () => {
    const clock = movableClock(START);
    const target = app({
      deps: clock.deps,
      sitePreviewGuestThrottle: { limit: 2, windowMs: 60_000, maxKeys: 100 },
    });
    // Auch ein unbekannter Name kostet Budget, sonst liesse sich frei durchprobieren.
    expect((await send(target, { host: 'unbekannt.localhost' })).statusCode).toBe(404);
    expect((await send(target, { host: a.host })).statusCode).toBe(200);
    lookups.mockClear();
    const slowed = await send(target, { host: a.host });
    expect(slowed.statusCode).toBe(429);
    expect(slowed.json()).toEqual({ error: 'too_many_requests' });
    expect(slowed.headers['retry-after']).toMatch(/^\d+$/);
    expect(lookups).not.toHaveBeenCalled();
    expect((await send(target, { host: a.host, guest: '203.0.113.42' })).statusCode).toBe(200);
    clock.advance(60_000);
    expect((await send(target, { host: a.host })).statusCode).toBe(200);
  });

  it('writes no host, place, dish, key or guest address into the log', async () => {
    const lines: string[] = [];
    const target = app({
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
      sitePreviewGuestThrottle: { limit: 3, windowMs: 60_000, maxKeys: 100 },
    });
    const body = {
      ...delivery(a),
      delivery_address: { postal_code: a.postalCode, city_district: 'Testviertel Aue (erfunden)' },
    };
    const statuses = [
      await send(target, { host: a.host, body }),
      await send(target, { host: a.host, body: { ...body, contact_phone: '+49 30 23125 611' } }),
      await send(target, { host: 'unbekannt.localhost', body }),
      await send(target, { host: a.host, body }),
    ].map((res) => res.statusCode);
    expect(statuses).toEqual([200, 400, 404, 429]);
    expect(lines.some((line) => line.includes('throttle.site_preview'))).toBe(true);
    const log = lines.join('\n');
    for (const secret of [
      a.host,
      'unbekannt.localhost',
      a.postalCode,
      'Testviertel',
      'Pizza',
      '23125',
      KEY,
      GUEST,
    ]) {
      expect(log).not.toContain(secret);
    }
  });
});
