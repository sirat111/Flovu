import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MenuSearchResponseSchema, OrderingMenuSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedItem,
  seedOption,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// `GET /api/menu` liefert der Annahme die Karte zum Bestellen, `POST /api/menu/search` schlaegt Artikel
// per Nummer oder Name vor (Begriff nur im Body, ADR 0038). Tenant kommt nur aus der Sitzung; die
// Antwort wird vor dem Senden gegen ihr Schema geprueft.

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

describe('menu routes', () => {
  let migrator: DbClient;
  let a: MenuFixture;
  let b: MenuFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Karte A');
    // B fuehrt dieselbe Artikelnummer 23.
    b = await seedMenuFixture(migrator, 'Karte B', { itemName: 'Pizza Fremd (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function search(
    app: ReturnType<typeof buildApp>,
    cookie: string,
    payload: Record<string, unknown>,
  ) {
    return app.inject({ method: 'POST', url: '/api/menu/search', headers: { cookie }, payload });
  }

  it('returns the own menu in the schema form', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: a.session.cookie },
      });
      expect(res.statusCode).toBe(200);
      const menu = OrderingMenuSchema.parse(res.json());
      const items = menu.categories.flatMap((c) => c.items);
      expect(items.map((i) => i.id)).toEqual([a.margherita, a.byName]);
      expect(res.body).not.toContain(b.margherita);
      expect(res.body).not.toContain('Pizza Fremd');
      // Ueber IDs, denn die Namen von Kategorie, Groesse und Extra sind bei A und B gleich.
      for (const hidden of [b.categoryId, b.small, b.cheese, b.byName]) {
        expect(res.body).not.toContain(hidden);
      }
      expect(menu.incomplete).toEqual([{ item_id: a.noSize, problem: 'no_size' }]);
    } finally {
      await app.close();
    }
  });

  it('works the same for the owner', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: owner.cookie },
      });
      expect(res.statusCode).toBe(200);
      const search200 = await search(app, owner.cookie, { query: 'marg' });
      expect(search200.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('answers 401 without a session on both routes', async () => {
    const app = buildApp();
    try {
      expect((await app.inject({ method: 'GET', url: '/api/menu' })).statusCode).toBe(401);
      const res = await app.inject({
        method: 'POST',
        url: '/api/menu/search',
        payload: { query: 'marg' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('lists a number match before a name match', async () => {
    const app = buildApp();
    try {
      const res = await search(app, a.session.cookie, { query: '23' });
      expect(res.statusCode).toBe(200);
      const { suggestions } = MenuSearchResponseSchema.parse(res.json());
      // Die „230" ohne Groesse steht nicht auf der Karte und wird deshalb nicht vorgeschlagen.
      expect(suggestions.map((s) => s.item_id)).toEqual([a.margherita, a.byName]);
    } finally {
      await app.close();
    }
  });

  it('never suggests an item of another tenant with the same number', async () => {
    const app = buildApp();
    try {
      const res = await search(app, a.session.cookie, { query: '23' });
      expect(res.body).not.toContain(b.margherita);
      expect(res.body).not.toContain('Pizza Fremd');
    } finally {
      await app.close();
    }
  });

  it.each([
    ['a foreign field', { query: 'marg', tenant_id: '00000000-0000-4000-8000-000000000001' }],
    ['an empty query', { query: '  ' }],
    ['a missing query', {}],
  ])('answers 400 for %s without echoing the query', async (_name, payload) => {
    const app = buildApp();
    try {
      const res = await search(app, a.session.cookie, payload);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('marg');
    } finally {
      await app.close();
    }
  });

  it('ignores a query in the URL', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/menu/search?query=marg',
        headers: { cookie: a.session.cookie, 'content-type': 'application/json' },
        payload: '{}',
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('rejects a foreign Origin like the other state-changing POST routes', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/menu/search',
        headers: {
          cookie: a.session.cookie,
          host: 'tablet.erfunden',
          origin: 'https://angreifer.erfunden',
        },
        payload: { query: 'marg' },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('leaves a badly maintained item out on its own and logs it once with id and reason', async () => {
    // Fehlpflege, die die Datenbank zulaesst: ein Artikel ohne Namen und einer mit negativem Preis.
    const broken = await seedMenuFixture(migrator, 'Karte Fehlpflege');
    const unnamed = await seedItem(migrator, broken.tenantId, broken.categoryId, {
      name: '',
      sortOrder: 5,
    });
    await seedVariant(migrator, broken.tenantId, unnamed, { name: 'Standard', priceCents: 900 });
    const negative = await seedItem(migrator, broken.tenantId, broken.categoryId, {
      name: 'Pizza Kaputt (erfunden)',
      sortOrder: 6,
    });
    await seedVariant(migrator, broken.tenantId, negative, {
      name: 'Standard',
      priceCents: -424242,
    });
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    const bodies: string[] = [];
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { cookie: broken.session.cookie },
        });
        expect(res.statusCode).toBe(200);
        bodies.push(res.body);
        const menu = OrderingMenuSchema.parse(res.json());
        expect(menu.categories.flatMap((c) => c.items).map((item) => item.id)).toEqual([
          broken.margherita,
          broken.byName,
        ]);
        expect(menu.incomplete).toEqual([
          { item_id: broken.noSize, problem: 'no_size' },
          { item_id: unnamed, problem: 'invalid_item' },
          { item_id: negative, problem: 'invalid_item' },
        ]);
      }
      const found = await search(app, broken.session.cookie, { query: 'pizza' });
      bodies.push(found.body);
      expect(
        MenuSearchResponseSchema.parse(found.json()).suggestions.map((x) => x.item_id),
      ).toEqual([broken.margherita]);
    } finally {
      await app.close();
    }
    const entries = lines.map((line): unknown => JSON.parse(line));
    const skipped = entries.filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'msg' in entry &&
        entry.msg === 'menu: item skipped',
    );
    // Je Artikel und Grund genau einmal, auch beim zweiten Abruf nicht erneut.
    expect(skipped).toHaveLength(3);
    for (const entry of skipped) {
      expect(entry).toMatchObject({
        tenant_id: broken.tenantId,
        item_id: expect.any(String),
        problem: expect.any(String),
      });
    }
    // Zeitstempel und Antwortdauer sind Zufallsziffern und duerfen die Suche nicht zufaellig treffen.
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    for (const forbidden of ['424242', 'Pizza Kaputt', broken.session.sessionToken]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
    for (const body of bodies) expect(searchableFor(body, '424242')).not.toContain('424242');
  });

  function warnings(lines: readonly string[], message: string): unknown[] {
    return lines
      .map((line): unknown => JSON.parse(line))
      .filter(
        (entry) =>
          typeof entry === 'object' && entry !== null && 'msg' in entry && entry.msg === message,
      );
  }

  it('keeps the menu when a category has no name and warns once with paths and codes', async () => {
    const broken = await seedMenuFixture(migrator, 'Karte Kategorie');
    const menuId = await runAsTenant(migrator, broken.tenantId, async () => {
      const res = await migrator.query<{ id: string }>(`select id from menus`);
      return res.rows[0]?.id ?? '';
    });
    const unnamed = await seedCategory(migrator, broken.tenantId, menuId, {
      name: '',
      sortOrder: 9,
    });
    const hidden = await seedItem(migrator, broken.tenantId, unnamed, {
      name: 'Pizza Versteckt (erfunden)',
    });
    await seedVariant(migrator, broken.tenantId, hidden, { name: 'Standard', priceCents: 900 });
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { cookie: broken.session.cookie },
        });
        expect(res.statusCode).toBe(200);
        expect(OrderingMenuSchema.parse(res.json()).incomplete).toContainEqual({
          item_id: hidden,
          category_id: unnamed,
          problem: 'invalid_category',
        });
      }
    } finally {
      await app.close();
    }
    const found = warnings(lines, 'menu: item skipped').filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'item_id' in entry &&
        entry.item_id === hidden,
    );
    expect(found).toEqual([
      expect.objectContaining({
        tenant_id: broken.tenantId,
        item_id: hidden,
        category_id: unnamed,
        problem: 'invalid_category',
        issues: [{ path: 'name', code: 'too_small' }],
      }),
    ]);
  });

  it('warns once about an extra without a surcharge for a size, with its id', async () => {
    const f = await seedMenuFixture(migrator, 'Karte Aufpreis');
    const large = await seedVariant(migrator, f.tenantId, f.margherita, {
      name: 'groß',
      priceCents: 1050,
      sortOrder: 1,
    });
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { cookie: f.session.cookie },
        });
        expect(res.statusCode).toBe(200);
        const item = OrderingMenuSchema.parse(res.json())
          .categories.flatMap((c) => c.items)
          .find((x) => x.id === f.margherita);
        // Das Extra bleibt bei „klein" waehlbar, bei „groß" fehlt der Aufpreis.
        expect(item?.options[0]?.surcharges.map((x) => x.variant_id)).toEqual([f.small]);
        expect(item?.variants.map((v) => v.id)).toEqual([f.small, large]);
      }
    } finally {
      await app.close();
    }
    expect(warnings(lines, 'menu: extra without surcharge for a size')).toEqual([
      expect.objectContaining({
        tenant_id: f.tenantId,
        item_id: f.margherita,
        option_id: f.cheese,
        problem: 'surcharge_missing',
      }),
    ]);
  });

  it('marks a suggestion that is switched off', async () => {
    const f = await seedMenuFixture(migrator, 'Karte Aus');
    const off = await seedItem(migrator, f.tenantId, f.categoryId, {
      name: 'Pizza Aus (erfunden)',
      available: false,
      sortOrder: 3,
    });
    await seedVariant(migrator, f.tenantId, off, { name: 'Standard', priceCents: 900 });
    const app = buildApp();
    try {
      const res = await search(app, f.session.cookie, { query: 'pizza' });
      const { suggestions } = MenuSearchResponseSchema.parse(res.json());
      expect(suggestions.map((x) => [x.item_id, x.available])).toEqual([
        [off, false],
        [f.margherita, true],
      ]);
    } finally {
      await app.close();
    }
  });

  it('serves a menu whose ids carry no RFC version', async () => {
    const f = await seedMenuFixture(migrator, 'Karte Alte IDs');
    const raw = randomUUID();
    const plain = `${raw.slice(0, 14)}0${raw.slice(15, 19)}0${raw.slice(20)}`;
    const item = await seedItem(migrator, f.tenantId, f.categoryId, {
      id: plain,
      name: 'Pizza Alt (erfunden)',
      sortOrder: 4,
    });
    await seedVariant(migrator, f.tenantId, item, { name: 'Standard', priceCents: 900 });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: f.session.cookie },
      });
      expect(res.statusCode).toBe(200);
      const items = OrderingMenuSchema.parse(res.json()).categories.flatMap((c) => c.items);
      expect(items.map((x) => x.id)).toContain(plain);
      const found = await search(app, f.session.cookie, { query: 'pizza alt' });
      expect(found.statusCode).toBe(200);
      expect(
        MenuSearchResponseSchema.parse(found.json()).suggestions.map((x) => x.item_id),
      ).toEqual([plain]);
    } finally {
      await app.close();
    }
  });

  it('caps the maintenance notes per tenant without crowding out another tenant', async () => {
    const crowded = await seedMenuFixture(migrator, 'Karte Viele Hinweise');
    for (let i = 0; i < 3; i += 1) {
      await seedItem(migrator, crowded.tenantId, crowded.categoryId, {
        name: `Ohne Größe ${i} (erfunden)`,
        sortOrder: 10 + i,
      });
    }
    const other = await seedMenuFixture(migrator, 'Karte Wenige Hinweise');
    const lines: string[] = [];
    // Zwei Hinweise je Tenant: `crowded` hat vier (die „230" der Vorlage und drei weitere).
    const app = buildApp({ log: collectingLog(lines), maintenanceNotesPerTenant: 2 });
    try {
      for (const cookie of [crowded.session.cookie, crowded.session.cookie, other.session.cookie]) {
        const res = await app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
        expect(res.statusCode).toBe(200);
      }
    } finally {
      await app.close();
    }
    const ofTenant = (tenantId: string, message: string) =>
      warnings(lines, message).filter(
        (entry) =>
          typeof entry === 'object' &&
          entry !== null &&
          'tenant_id' in entry &&
          entry.tenant_id === tenantId,
      );
    expect(ofTenant(crowded.tenantId, 'menu: item skipped')).toHaveLength(2);
    expect(ofTenant(crowded.tenantId, 'menu: further maintenance notes suppressed')).toHaveLength(
      1,
    );
    expect(ofTenant(other.tenantId, 'menu: item skipped')).toHaveLength(1);
    expect(ofTenant(other.tenantId, 'menu: further maintenance notes suppressed')).toHaveLength(0);
  });
});
