import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveTenantByHost, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeSiteLabel,
  runAsTenant,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedDeliveryZone,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedSiteHost,
  seedTenant,
  seedVariant,
  siteHostsOf,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { PublicMenuSchema, type PublicMenu } from '@fluvo/schemas/site';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { CONTENT_SECURITY_POLICY } from '../src/plugins/security-headers.js';
import { DEFAULT_PUBLIC_MENU_IP_THROTTLE } from '../src/routes/public-menu.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { parseLine } from './helpers/log-capture.js';

// `GET /api/public/menu?host=<Rechnername>` liefert der Website die oeffentliche Karte des Restaurants, dem der
// mitgegebene Rechnername gehoert (ADR 0078 Punkte 2, 5 und 6): ohne Anmeldung, nur lesend. Das Restaurant kommt
// allein aus diesem Parameter, nie aus Sitzung, `Host`, `X-Forwarded-Host` oder einem weiteren Parameter. Fehlender,
// ungueltiger und unbekannter Name bekommen dieselbe neutrale Antwort ohne Echo. Erst wird der Name nachgeschlagen,
// dann wird unter `withTenant` gelesen. Die Karte traegt, was eine Bestellung braucht (ADR 0081 Punkt 4): Kennungen,
// Liefergebiete und den Oeffnungszustand zur Uhr der App. Gegen echtes PostgreSQL als Laufzeitrolle.
//
// Nachschlagen und Lesen bleiben echt; die Doppel zaehlen nur mit, damit sich „ohne Nachschlagen“ und die
// Reihenfolge beobachten lassen, und ein Fall laesst das Nachschlagen scheitern. Erfundene Namen unter `.localhost`
// und `.example`, erfundene Gerichte, Adressen aus den Dokumentationsbereichen.

vi.mock('@fluvo/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluvo/db')>();
  return {
    ...original,
    resolveTenantByHost: vi.fn(original.resolveTenantByHost),
    withTenant: vi.fn(original.withTenant),
  };
});

const PATH = '/api/public/menu';
// Donnerstag 11:00 in Berlin; Nord hat donnerstags und freitags von 10:00 bis 22:00 geoeffnet.
const START = new Date('2026-12-24T10:00:00.000Z');
const TWELVE_HOURS = 12 * 60 * 60 * 1000;
// Freitag 10:00 in Berlin.
const NORTH_REOPENS = '2026-12-25T09:00:00.000Z';
const NEUTRAL_BODY = { error: 'not_found' };
const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const ARCHIVED = '2026-10-01T00:00:00.000Z';

interface Site {
  readonly tenant: SeededTenant;
  readonly tenantId: string;
  readonly label: string;
  readonly host: string;
  readonly menu: PublicMenu;
  // Interne Kennungen, die nie in einer Antwort stehen duerfen.
  readonly internalIds: readonly string[];
  // Kennungen, die eine Bestellung braucht: nur in der Antwort des eigenen Restaurants.
  readonly orderIds: readonly string[];
  // Texte, an denen die Karte erkennbar ist.
  readonly marks: readonly string[];
}

async function seedNorth(migrator: DbClient): Promise<Site> {
  const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Nordlicht (erfunden)' });
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
  const north = await seedItem(migrator, t, pizza, {
    name: 'Pizza Nordlicht (erfunden)',
    itemNumber: '11',
    allergens: ['gluten', 'milk'],
  });
  const northStandard = await seedVariant(migrator, t, north, {
    name: 'Standard',
    priceCents: 870,
  });
  // Pflicht-Auswahl mit unterschiedlichem Aufpreis; nur Restaurant A hat eine.
  const crust = await seedChoiceGroup(migrator, t, north, { name: 'Rand (erfunden)' });
  const thinCrust = await seedChoice(migrator, t, {
    itemId: north,
    groupId: crust,
    name: 'Dünner Rand (erfunden)',
    sortOrder: 0,
  });
  const cheeseCrust = await seedChoice(migrator, t, {
    itemId: north,
    groupId: crust,
    name: 'Käserand (erfunden)',
    surchargeCents: 150,
    sortOrder: 1,
  });
  const paused = await seedItem(migrator, t, pizza, {
    name: 'Pizza Pause (erfunden)',
    allergens: ['gluten'],
    available: false,
    sortOrder: 1,
  });
  const pausedStandard = await seedVariant(migrator, t, paused, {
    name: 'Standard',
    priceCents: 920,
  });
  const archived = await seedItem(migrator, t, pizza, {
    name: 'Pizza Gestern (erfunden)',
    archivedAt: ARCHIVED,
    sortOrder: 2,
  });
  await seedVariant(migrator, t, archived, { name: 'Standard', priceCents: 800 });
  for (const weekday of [4, 5]) {
    await seedOpeningHours(migrator, t, { weekday, openTime: '10:00', closeTime: '22:00' });
  }
  const shore = await seedDeliveryZone(migrator, t, {
    name: 'Nordufer (erfunden)',
    postalCode: '99971',
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  const incompleteZone = await seedDeliveryZone(migrator, t, {
    name: 'Nordwald ohne Gebühr (erfunden)',
    postalCode: '99972',
    deliveryFeeCents: null,
  });
  const archivedZone = await seedDeliveryZone(migrator, t, {
    name: 'Altes Nordufer (erfunden)',
    postalCode: '99973',
  });
  await runAsTenant(migrator, t, async () => {
    await migrator.query(`update delivery_zones set archived_at = $1 where id = $2`, [
      ARCHIVED,
      archivedZone,
    ]);
  });
  const label = fakeSiteLabel('beispiel-nord');
  const host = `${label}.localhost`;
  await seedSiteHost(migrator, t, host);
  return {
    tenant,
    tenantId: t,
    label,
    host,
    menu: {
      categories: [
        {
          name: 'Pizza (erfunden)',
          items: [
            {
              id: north,
              name: 'Pizza Nordlicht (erfunden)',
              item_number: '11',
              description: null,
              allergens: ['gluten', 'milk'],
              available: true,
              variants: [{ id: northStandard, name: 'Standard', price_cents: 870 }],
              options: [],
              choice_groups: [
                {
                  id: crust,
                  name: 'Rand (erfunden)',
                  choices: [
                    { id: thinCrust, name: 'Dünner Rand (erfunden)', surcharge_cents: 0 },
                    { id: cheeseCrust, name: 'Käserand (erfunden)', surcharge_cents: 150 },
                  ],
                },
              ],
            },
            {
              id: paused,
              name: 'Pizza Pause (erfunden)',
              item_number: null,
              description: null,
              allergens: ['gluten'],
              available: false,
              variants: [{ id: pausedStandard, name: 'Standard', price_cents: 920 }],
              options: [],
              choice_groups: [],
            },
          ],
        },
      ],
      delivery_areas: [
        {
          name: 'Nordufer (erfunden)',
          postal_code: '99971',
          delivery_fee_cents: 250,
          min_order_cents: 1500,
        },
      ],
      opening: { open: true, open_until: '22:00' },
      timezone: 'Europe/Berlin',
    },
    internalIds: [t, menuId, pizza, archived, shore, incompleteZone, archivedZone],
    orderIds: [north, northStandard, crust, thinCrust, cheeseCrust, paused, pausedStandard],
    marks: [
      'Pizza (erfunden)',
      'Pizza Nordlicht (erfunden)',
      'Pizza Pause (erfunden)',
      'Rand (erfunden)',
      'Dünner Rand (erfunden)',
      'Käserand (erfunden)',
      'Nordufer (erfunden)',
    ],
  };
}

async function seedSouth(migrator: DbClient): Promise<Site> {
  // Andere Zeitzone, keine Oeffnungszeiten: geschlossen ohne naechste Oeffnung.
  const tenant = await seedTenant(migrator, {
    name: 'Test-Trattoria Südwind (erfunden)',
    timezone: 'Europe/London',
  });
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  const pasta = await seedCategory(migrator, t, menuId, { name: 'Pasta (erfunden)' });
  const penne = await seedItem(migrator, t, pasta, {
    name: 'Penne Südwind (erfunden)',
    allergens: ['gluten', 'eggs'],
  });
  const penneStandard = await seedVariant(migrator, t, penne, {
    name: 'Standard',
    priceCents: 990,
  });
  const harbour = await seedDeliveryZone(migrator, t, {
    name: 'Südhafen (erfunden)',
    postalCode: '99981',
    deliveryFeeCents: 400,
    minOrderCents: 2000,
  });
  const label = fakeSiteLabel('beispiel-sued');
  const host = `${label}.example`;
  await seedSiteHost(migrator, t, host);
  return {
    tenant,
    tenantId: t,
    label,
    host,
    menu: {
      categories: [
        {
          name: 'Pasta (erfunden)',
          items: [
            {
              id: penne,
              name: 'Penne Südwind (erfunden)',
              item_number: null,
              description: null,
              allergens: ['gluten', 'eggs'],
              available: true,
              variants: [{ id: penneStandard, name: 'Standard', price_cents: 990 }],
              options: [],
              choice_groups: [],
            },
          ],
        },
      ],
      delivery_areas: [
        {
          name: 'Südhafen (erfunden)',
          postal_code: '99981',
          delivery_fee_cents: 400,
          min_order_cents: 2000,
        },
      ],
      opening: { open: false, reopens_at: null },
      timezone: 'Europe/London',
    },
    internalIds: [t, menuId, pasta, harbour],
    orderIds: [penne, penneStandard],
    marks: ['Pasta (erfunden)', 'Penne Südwind (erfunden)', penneStandard, 'Südhafen (erfunden)'],
  };
}

interface GetOptions {
  readonly headers?: Record<string, string>;
  readonly remoteAddress?: string;
}

// `query` ist die rohe Abfrage hinter dem Pfad (mit `?`), damit auch kaputte Formen gesendet werden koennen.
function getRaw(
  app: FastifyInstance,
  query: string,
  options: GetOptions = {},
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'GET',
    url: `${PATH}${query}`,
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.remoteAddress === undefined ? {} : { remoteAddress: options.remoteAddress }),
  });
}

function getFor(
  app: FastifyInstance,
  host: string,
  options: GetOptions = {},
): Promise<LightMyRequestResponse> {
  return getRaw(app, `?${new URLSearchParams({ host }).toString()}`, options);
}

// Status, Koerper und Kopfzeilen einer Antwort. Die Uhrzeit der Antwort ist keine Auskunft ueber den Namen.
function shapeOf(res: LightMyRequestResponse): unknown {
  const headers = Object.fromEntries(Object.entries(res.headers).filter(([key]) => key !== 'date'));
  return { status: res.statusCode, body: res.body, headers };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new Error('kein Objekt');
  return Object.fromEntries(Object.entries(value));
}

function expectNoEcho(res: LightMyRequestResponse, ...names: readonly string[]): void {
  const text = `${res.body}\n${JSON.stringify(res.headers)}`.toLowerCase();
  for (const name of names) expect(text).not.toContain(name.toLowerCase());
}

const lookups = vi.mocked(resolveTenantByHost);
const tenantReads = vi.mocked(withTenant);

describe('GET /api/public/menu', () => {
  let migrator: DbClient;
  let north: Site;
  let south: Site;

  beforeAll(async () => {
    migrator = await connectMigrator();
    north = await seedNorth(migrator);
    south = await seedSouth(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(() => {
    lookups.mockClear();
    tenantReads.mockClear();
  });

  function app(options: BuildAppOptions = {}): FastifyInstance {
    return buildApp({ deps: movableClock(START).deps, ...options });
  }

  describe('menu per host name, two restaurants', () => {
    it('serves only menu A under the name of A and only menu B under the name of B, in alternating order', async () => {
      const api = app();
      try {
        for (const site of [north, south, south, north, south, north, north]) {
          const other = site === north ? south : north;
          const res = await getFor(api, site.host);
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual(site.menu);
          for (const own of site.orderIds) expect(res.body).toContain(own);
          for (const mark of [...other.marks, ...other.internalIds, ...other.orderIds]) {
            expect(res.body).not.toContain(mark);
          }
        }
      } finally {
        await api.close();
      }
    });

    it('keeps both menus apart under concurrent requests to the same app', async () => {
      const api = app();
      try {
        const sites = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? south : north));
        const responses = await Promise.all(sites.map((site) => getFor(api, site.host)));
        responses.forEach((res, i) => {
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual(sites[i]?.menu);
        });
      } finally {
        await api.close();
      }
    });

    it('answers 200 without sign-in with a menu in the public schema and no internal ids', async () => {
      const api = app();
      try {
        const res = await getFor(api, north.host);
        expect(res.statusCode).toBe(200);
        const parsed = PublicMenuSchema.safeParse(res.json());
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual(north.menu);
        for (const key of ['tenant_id', 'zone_id', 'category_id', 'tax_rate', 'archived_at']) {
          expect(res.body).not.toContain(key);
        }
        for (const id of north.internalIds) expect(res.body).not.toContain(id);
      } finally {
        await api.close();
      }
    });

    it('leaves out archived items and shows a switched-off item as such', async () => {
      const api = app();
      try {
        const res = await getFor(api, north.host);
        expect(res.statusCode).toBe(200);
        expect(res.body).not.toContain('Pizza Gestern (erfunden)');
        const items = PublicMenuSchema.parse(res.json()).categories.flatMap((c) => c.items);
        expect(items.map((item) => [item.name, item.available])).toEqual([
          ['Pizza Nordlicht (erfunden)', true],
          ['Pizza Pause (erfunden)', false],
        ]);
      } finally {
        await api.close();
      }
    });
  });

  describe('opening state at the clock of the app', () => {
    it('follows the clock of the app: open until the end of the window, later closed until the next opening', async () => {
      const clock = movableClock(START);
      const api = buildApp({ deps: clock.deps });
      try {
        const morning = await getFor(api, north.host);
        expect(morning.statusCode).toBe(200);
        expect(PublicMenuSchema.parse(morning.json()).opening).toEqual({
          open: true,
          open_until: '22:00',
        });

        // 23:00 in Berlin: Das Fenster ist vorbei, die naechste Oeffnung ist Freitag 10:00.
        clock.advance(TWELVE_HOURS);
        const night = await getFor(api, north.host);
        expect(night.statusCode).toBe(200);
        expect(night.json()).toEqual({
          ...north.menu,
          opening: { open: false, reopens_at: NORTH_REOPENS },
        });
        // Das andere Restaurant behaelt seinen eigenen Zustand und seine Zeitzone.
        const other = await getFor(api, south.host);
        expect(other.json()).toEqual(south.menu);
      } finally {
        await api.close();
      }
    });
  });

  describe('host name: letter case and port', () => {
    it.each([
      ['in upper case', (host: string) => host.toUpperCase()],
      ['in mixed case', (host: string) => `${host.slice(0, 4).toUpperCase()}${host.slice(4)}`],
      ['with a port', (host: string) => `${host}:4321`],
      ['in upper case with a port', (host: string) => `${host.toUpperCase()}:4321`],
    ])('finds the restaurant %s', async (_label, form) => {
      const api = app();
      try {
        const res = await getFor(api, form(north.host));
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual(north.menu);
      } finally {
        await api.close();
      }
    });
  });

  describe('the restaurant comes only from the parameter', () => {
    it('stays with menu A despite the session, `tenant_id`, `Host` and `X-Forwarded-Host` of B', async () => {
      const session = await seedSignedInSession(migrator, {
        role: 'owner',
        tenant: south.tenant,
      });
      const api = app();
      try {
        const variants: readonly {
          readonly query: string;
          readonly headers: Record<string, string>;
        }[] = [
          { query: `?host=${north.host}`, headers: { cookie: session.cookie } },
          { query: `?host=${north.host}&tenant_id=${south.tenantId}`, headers: {} },
          { query: `?tenant_id=${south.tenantId}&host=${north.host}`, headers: {} },
          { query: `?host=${north.host}`, headers: { host: south.host } },
          { query: `?host=${north.host}`, headers: { 'x-forwarded-host': south.host } },
          {
            query: `?host=${north.host}&tenant_id=${south.tenantId}`,
            headers: { cookie: session.cookie, host: south.host, 'x-forwarded-host': south.host },
          },
        ];
        for (const variant of variants) {
          const res = await getRaw(api, variant.query, { headers: variant.headers });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual(north.menu);
          for (const mark of south.marks) expect(res.body).not.toContain(mark);
        }
      } finally {
        await api.close();
      }
    });

    it('takes neither `Host` nor `X-Forwarded-Host` as the host name when the parameter is missing', async () => {
      const api = app();
      try {
        const named = await getFor(api, north.host);
        expect(named.statusCode).toBe(200);

        const missing = shapeOf(await getRaw(api, ''));
        for (const headers of [
          { host: north.host },
          { 'x-forwarded-host': north.host },
          { host: north.host, 'x-forwarded-host': north.host },
        ]) {
          const res = await getRaw(api, '', { headers });
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual(NEUTRAL_BODY);
          expect(shapeOf(res)).toEqual(missing);
          for (const mark of north.marks) expect(res.body).not.toContain(mark);
        }
      } finally {
        await api.close();
      }
    });
  });

  describe('one neutral answer for everything unknown', () => {
    it('answers missing, invalid and unknown alike: 404, fixed body, same headers, no echo', async () => {
      const unknown = `${fakeSiteLabel('unknown')}.localhost`;
      const tooLong = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}`;
      const cases: readonly (readonly [string, string, readonly string[]])[] = [
        ['without parameter', '', []],
        ['with an empty parameter', '?host=', []],
        [
          'with the parameter twice',
          `?host=${north.host}&host=${south.host}`,
          [north.label, south.label],
        ],
        ['unknown', `?host=${unknown}`, [unknown]],
        ['unknown with a port', `?host=${unknown}:4321`, [unknown]],
        ['with a space', `?host=${encodeURIComponent(`${north.label} .localhost`)}`, [north.label]],
        ['as an IP address', '?host=192.0.2.1', ['192.0.2.1']],
        ['with a trailing dot', `?host=${north.host}.`, [north.label]],
        ['with a double dot', `?host=${north.label}..localhost`, [north.label]],
        ['with a single label', `?host=${north.label}`, [north.label]],
        ['too long', `?host=${tooLong}`, ['a'.repeat(63)]],
        [
          'with scheme and path',
          `?host=${encodeURIComponent(`https://${north.host}/karte`)}`,
          [north.label],
        ],
        ['with a user part', `?host=${encodeURIComponent(`gast@${north.host}`)}`, [north.label]],
        ['with a word instead of a port', `?host=${north.host}:port`, [north.label]],
        ['with two ports', `?host=${north.host}:4321:1`, [north.label]],
        ['with an empty port', `?host=${north.host}:`, [north.label]],
      ];
      const api = app();
      try {
        const known = await getFor(api, north.host);
        expect(known.statusCode).toBe(200);
        expect(known.json()).toEqual(north.menu);

        const reference = shapeOf(await getRaw(api, ''));
        for (const [label, query, names] of cases) {
          const res = await getRaw(api, query);
          expect(res.statusCode, label).toBe(404);
          expect(res.json(), label).toEqual(NEUTRAL_BODY);
          expect(shapeOf(res), label).toEqual(reference);
          expectNoEcho(res, ...names);
        }
      } finally {
        await api.close();
      }
    });

    it('reads no menu for an unknown or missing name', async () => {
      const api = app();
      try {
        const known = await getFor(api, north.host);
        expect(known.statusCode).toBe(200);
        expect(tenantReads).toHaveBeenCalledTimes(1);

        tenantReads.mockClear();
        await getFor(api, `${fakeSiteLabel('unknown')}.example`);
        await getRaw(api, '');
        await getRaw(api, '?host=192.0.2.1');
        expect(tenantReads).not.toHaveBeenCalled();
      } finally {
        await api.close();
      }
    });

    it('answers a value longer than name and port neutrally without looking it up', async () => {
      // Laengster zulaessiger Wert: 253 Zeichen Name, Doppelpunkt, 5 Ziffern Port.
      const name253 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;
      const name260 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.eeee`;
      expect(name253).toHaveLength(253);
      expect(name260).toHaveLength(260);
      const tooLong = [name260, `${name253}x.de:4321`, `${'a.'.repeat(5_000)}de`];
      const api = app();
      try {
        const reference = shapeOf(await getRaw(api, ''));

        lookups.mockClear();
        const longest = await getFor(api, `${name253}:65535`);
        expect(shapeOf(longest)).toEqual(reference);
        expect(lookups).toHaveBeenCalledTimes(1);

        for (const value of tooLong) {
          lookups.mockClear();
          const res = await getFor(api, value);
          expect(shapeOf(res)).toEqual(reference);
          expect(lookups).not.toHaveBeenCalled();
        }
      } finally {
        await api.close();
      }
    });
  });

  describe('HEAD', () => {
    it('answers HEAD with the status of GET, no body, the same headers, and counts against the throttle', async () => {
      const api = buildApp({
        deps: movableClock(START).deps,
        publicMenuIpThrottle: { limit: 3, windowMs: 60_000, maxKeys: 1_000 },
      });
      const source = { remoteAddress: '192.0.2.46' };
      try {
        const get = await getFor(api, north.host, source);
        const head = await api.inject({
          method: 'HEAD',
          url: `${PATH}?host=${north.host}`,
          ...source,
        });
        expect(get.statusCode).toBe(200);
        expect(head.statusCode).toBe(200);
        expect(head.body).toBe('');
        expect(shapeOf(head)).toEqual({ ...asRecord(shapeOf(get)), body: '' });

        const neutralHead = await api.inject({
          method: 'HEAD',
          url: `${PATH}?host=${fakeSiteLabel('unknown')}.localhost`,
          ...source,
        });
        expect(neutralHead.statusCode).toBe(404);
        expect(neutralHead.body).toBe('');

        // GET, HEAD und HEAD haben das Budget von drei verbraucht.
        const limited = await getFor(api, north.host, source);
        expect(limited.statusCode).toBe(429);
      } finally {
        await api.close();
      }
    });
  });

  describe('look up first, then read under the tenant', () => {
    it('looks up the name without port, then reads exactly once under the restaurant found', async () => {
      const api = app();
      try {
        const res = await getFor(api, `${north.host.toUpperCase()}:4321`);
        expect(res.statusCode).toBe(200);
        expect(lookups).toHaveBeenCalledTimes(1);
        expect(String(lookups.mock.calls[0]?.[0]).toLowerCase()).toBe(north.host);
        expect(tenantReads).toHaveBeenCalledTimes(1);
        expect(tenantReads.mock.calls[0]?.[0]).toBe(north.tenantId);
        // Zwei getrennte Schritte: das Nachschlagen ist beendet, bevor der Tenant-Kontext beginnt.
        const lookedUp = lookups.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
        const readAt = tenantReads.mock.invocationCallOrder[0] ?? Number.NEGATIVE_INFINITY;
        expect(lookedUp).toBeLessThan(readAt);
      } finally {
        await api.close();
      }
    });
  });

  describe('headers', () => {
    it('forbids caching on success and neutral answer and sets the security headers', async () => {
      const api = app();
      try {
        const ok = await getFor(api, north.host);
        const neutral = await getFor(api, `${fakeSiteLabel('unknown')}.localhost`);
        expect(ok.statusCode).toBe(200);
        expect(neutral.statusCode).toBe(404);
        for (const res of [ok, neutral]) {
          expect(res.headers['cache-control']).toBe('no-store');
          expect(res.headers['x-content-type-options']).toBe('nosniff');
          expect(res.headers['x-frame-options']).toBe('DENY');
          expect(res.headers['referrer-policy']).toBe('no-referrer');
          expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
        }
      } finally {
        await api.close();
      }
    });

    it('gives a foreign origin no CORS grant, neither on GET nor on a preflight', async () => {
      const origin = 'https://fremd.example';
      const api = app();
      try {
        const res = await getFor(api, north.host, { headers: { origin } });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual(north.menu);
        const preflight = await api.inject({
          method: 'OPTIONS',
          url: `${PATH}?host=${north.host}`,
          headers: { origin, 'access-control-request-method': 'GET' },
        });
        for (const answer of [res, preflight]) {
          expect(answer.headers['access-control-allow-origin']).toBeUndefined();
          expect(answer.headers['access-control-allow-credentials']).toBeUndefined();
          expect(answer.headers['access-control-allow-methods']).toBeUndefined();
        }
      } finally {
        await api.close();
      }
    });
  });

  describe('no write path', () => {
    it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
      'answers %s like an unknown path and changes nothing',
      async (method) => {
        const api = app();
        try {
          const before = await getFor(api, north.host);
          expect(before.statusCode).toBe(200);

          const res = await api.inject({
            method,
            url: `${PATH}?host=${north.host}`,
            headers: { 'content-type': 'application/json' },
            payload: JSON.stringify({ host: south.host, tenant_id: south.tenantId }),
          });
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual(NEUTRAL_BODY);
          for (const mark of north.marks) expect(res.body).not.toContain(mark);

          const after = await getFor(api, north.host);
          expect(after.statusCode).toBe(200);
          expect(after.json()).toEqual(north.menu);
          expect(await siteHostsOf(migrator, north.tenantId)).toEqual([north.host]);
          expect(await siteHostsOf(migrator, south.tenantId)).toEqual([south.host]);
        } finally {
          await api.close();
        }
      },
    );

    it('has no further path under /api/public', async () => {
      const api = app();
      try {
        const known = await getFor(api, north.host);
        expect(known.statusCode).toBe(200);
        for (const [method, url] of [
          ['POST', `${PATH}/items`],
          ['GET', `${PATH}/items`],
          ['POST', '/api/public'],
          ['GET', '/api/public'],
        ] as const) {
          const res = await api.inject({
            method,
            url: `${url}?host=${north.host}`,
            headers: { 'content-type': 'application/json' },
            ...(method === 'POST' ? { payload: '{}' } : {}),
          });
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual(NEUTRAL_BODY);
        }
      } finally {
        await api.close();
      }
    });
  });

  describe('throttle per source address', () => {
    const LIMIT = { limit: 2, windowMs: 60_000, maxKeys: 1_000 };

    it('rejects above the limit without looking up; another address is not held back; the window expires', async () => {
      const clock = movableClock(START);
      const api = buildApp({ deps: clock.deps, publicMenuIpThrottle: LIMIT });
      try {
        // Auch unbekannte Namen kosten Budget: Durchprobieren wird gebremst.
        const probing = await getFor(api, `${fakeSiteLabel('unknown')}.localhost`, {
          remoteAddress: '192.0.2.40',
        });
        expect(probing.statusCode).toBe(404);
        const allowed = await getFor(api, north.host, { remoteAddress: '192.0.2.40' });
        expect(allowed.statusCode).toBe(200);

        const lookupsBefore = lookups.mock.calls.length;
        const readsBefore = tenantReads.mock.calls.length;
        const limited = await getFor(api, north.host, { remoteAddress: '192.0.2.40' });
        expect(limited.statusCode).toBe(429);
        expect(limited.json()).toEqual({ error: 'too_many_requests' });
        expect(limited.headers['retry-after']).toBe('60');
        expect(limited.headers['cache-control']).toBe('no-store');
        expectNoEcho(limited, north.label);
        expect(lookups.mock.calls.length).toBe(lookupsBefore);
        expect(tenantReads.mock.calls.length).toBe(readsBefore);

        const other = await getFor(api, north.host, { remoteAddress: '192.0.2.41' });
        expect(other.statusCode).toBe(200);
        expect(other.json()).toEqual(north.menu);

        clock.advance(60_000);
        const later = await getFor(api, north.host, { remoteAddress: '192.0.2.40' });
        expect(later.statusCode).toBe(200);
        expect(later.json()).toEqual(north.menu);
      } finally {
        await api.close();
      }
    });

    it('is an instance of its own: other public throttles and this one do not hold each other back', async () => {
      const closed = { limit: 0, windowMs: 60_000, maxKeys: 1_000 };
      const others = app({ healthThrottle: closed, signInIpThrottle: closed });
      try {
        const res = await getFor(others, north.host, { remoteAddress: '192.0.2.42' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual(north.menu);
      } finally {
        await others.close();
      }

      const own = app({ publicMenuIpThrottle: closed });
      try {
        const res = await getFor(own, north.host, { remoteAddress: '192.0.2.43' });
        expect(res.statusCode).toBe(429);
        const health = await own.inject({
          method: 'GET',
          url: '/api/health',
          remoteAddress: '192.0.2.43',
        });
        expect(health.statusCode).toBe(200);
      } finally {
        await own.close();
      }
    });

    it('applies the start values without the option: 120 per minute and address', async () => {
      expect(DEFAULT_PUBLIC_MENU_IP_THROTTLE).toEqual({
        limit: 120,
        windowMs: 60_000,
        maxKeys: 10_000,
      });
      const api = app();
      try {
        // Ohne Namen bleibt jede Anfrage ohne Datenbank; sie kostet trotzdem Budget.
        const codes: number[] = [];
        for (let i = 0; i < DEFAULT_PUBLIC_MENU_IP_THROTTLE.limit; i += 1) {
          codes.push((await getRaw(api, '', { remoteAddress: '192.0.2.44' })).statusCode);
        }
        expect(codes).toEqual(
          Array.from({ length: DEFAULT_PUBLIC_MENU_IP_THROTTLE.limit }, () => 404),
        );
        const limited = await getFor(api, north.host, { remoteAddress: '192.0.2.44' });
        expect(limited.statusCode).toBe(429);
        const other = await getFor(api, north.host, { remoteAddress: '192.0.2.45' });
        expect(other.statusCode).toBe(200);
      } finally {
        await api.close();
      }
    });
  });

  describe('log without host name', () => {
    class FakeDatabaseError extends Error {
      override readonly name = 'FakeDatabaseError';
      readonly code = '57P01';
      readonly detail: string;
      constructor(host: string) {
        super(`lookup failed for ${host}`);
        this.detail = `Key (host)=(${host}) is not reachable`;
      }
    }

    it('writes the name into no log line and no answer on success, unknown name and failing lookup', async () => {
      const unknown = `${fakeSiteLabel('unknown')}.localhost`;
      const failing = `${fakeSiteLabel('stoerung')}.example`;
      const lines: string[] = [];
      const api = app({
        log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      });
      try {
        const ok = await getFor(api, north.host.toUpperCase());
        expect(ok.statusCode).toBe(200);

        const missing = await getFor(api, unknown);
        expect(missing.statusCode).toBe(404);

        lookups.mockRejectedValueOnce(new FakeDatabaseError(failing));
        const lookupsBefore = lookups.mock.calls.length;
        const broken = await getFor(api, failing);
        expect(lookups.mock.calls.length).toBe(lookupsBefore + 1);
        expect(broken.statusCode).toBe(500);
        expect(broken.json()).toEqual({ error: 'internal_error' });

        for (const res of [ok, missing, broken]) {
          expectNoEcho(res, north.label, unknown, failing);
        }
      } finally {
        await api.close();
      }
      // Die Suche laeuft ueber echte Zeilen: Die Anfrage mit dem Fehler steht im Protokoll.
      expect(lines.some((line) => line.includes('"statusCode":500'))).toBe(true);
      const log = lines.join('\n').toLowerCase();
      for (const name of [north.label, unknown, failing]) {
        expect(log).not.toContain(name.toLowerCase());
      }
    });
  });

  describe('badly maintained menu', () => {
    it('logs a left-out item once per entry with ids and still serves the menu', async () => {
      const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Fehlpflege (erfunden)' });
      const t = tenant.id;
      const menuId = await seedMenu(migrator, t);
      const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
      const good = await seedItem(migrator, t, pizza, { name: 'Pizza Gut (erfunden)' });
      const goodStandard = await seedVariant(migrator, t, good, {
        name: 'Standard',
        priceCents: 900,
      });
      const noSize = await seedItem(migrator, t, pizza, {
        name: 'Pizza ohne Preis (erfunden)',
        sortOrder: 1,
      });
      const fantasy = await seedItem(migrator, t, pizza, {
        name: 'Pizza Fantasie-Allergen (erfunden)',
        allergens: ['gluten', 'glitter'],
        sortOrder: 2,
      });
      await seedVariant(migrator, t, fantasy, { name: 'Standard', priceCents: 900 });
      const label = fakeSiteLabel('beispiel-pflege');
      const host = `${label}.localhost`;
      await seedSiteHost(migrator, t, host);

      const lines: string[] = [];
      const api = app({
        log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      });
      try {
        for (let i = 0; i < 2; i += 1) {
          const res = await getFor(api, host);
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual({
            categories: [
              {
                name: 'Pizza (erfunden)',
                items: [
                  {
                    id: good,
                    name: 'Pizza Gut (erfunden)',
                    item_number: null,
                    description: null,
                    allergens: [],
                    available: true,
                    variants: [{ id: goodStandard, name: 'Standard', price_cents: 900 }],
                    options: [],
                    choice_groups: [],
                  },
                ],
              },
            ],
            delivery_areas: [],
            opening: { open: false, reopens_at: null },
            timezone: 'Europe/Berlin',
          });
        }
      } finally {
        await api.close();
      }

      const entries = lines.map(parseLine);
      const about = (itemId: string) => entries.filter((entry) => entry.item_id === itemId);
      expect(about(noSize)).toEqual([
        expect.objectContaining({ level: 40, tenant_id: t, item_id: noSize, problem: 'no_size' }),
      ]);
      expect(about(fantasy)).toEqual([
        expect.objectContaining({
          level: 40,
          tenant_id: t,
          item_id: fantasy,
          problem: 'invalid_item',
          issues: [{ path: 'allergens.1', code: 'invalid_value' }],
        }),
      ]);
      const log = lines.join('\n').toLowerCase();
      for (const value of ['glitter', 'pizza ohne preis', 'fantasie-allergen', label]) {
        expect(log).not.toContain(value);
      }
    });
  });

  describe('area', () => {
    it('answers under the restaurant host name; under the operator host name like an unknown path and without lookup', async () => {
      const api = app({
        operator: { host: OPERATOR_HOST, port: 443, totpKey: Buffer.alloc(32, 0x5a) },
      });
      try {
        const restaurant = await getFor(api, north.host, { headers: { host: RESTAURANT_HOST } });
        expect(restaurant.statusCode).toBe(200);
        expect(restaurant.json()).toEqual(north.menu);

        const lookupsBefore = lookups.mock.calls.length;
        for (const host of [OPERATOR_HOST, `${OPERATOR_HOST}:443`]) {
          const res = await getFor(api, north.host, { headers: { host } });
          expect(res.statusCode).toBe(404);
          expect(res.json()).toEqual(NEUTRAL_BODY);
          for (const mark of north.marks) expect(res.body).not.toContain(mark);
        }
        expect(lookups.mock.calls.length).toBe(lookupsBefore);
      } finally {
        await api.close();
      }
    });
  });
});
