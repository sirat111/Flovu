import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeliveryPlacesResponseSchema, StreetSearchResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import {
  DELIVERY_WEST,
  seedDeliveryFixture,
  seedDeliveryStreets,
  type DeliveryFixture,
} from './helpers/delivery-fixture.js';

// `GET /api/delivery-places` liefert der Annahme die Orte ihres Liefergebiets mit abgeleitetem Namen,
// `POST /api/streets/search` schlägt Straßen aus den eigenen PLZ vor (Präfix nur im Body,
// ADR 0038). Tenant kommt nur aus der Sitzung; die Antwort wird vor dem Senden geprüft.

describe('delivery place routes', () => {
  let migrator: DbClient;
  let a: DeliveryFixture;
  let b: DeliveryFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    await seedDeliveryStreets(migrator);
    a = await seedDeliveryFixture(migrator, 'Orte A');
    // B liefert in eine eigene PLZ und in dieselbe PLZ wie A mit anderem Ortsteil.
    b = await seedDeliveryFixture(migrator, 'Orte B', [
      { postalCode: '98789' },
      { postalCode: '98781', district: 'Fremdteil (erfunden)' },
    ]);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function search(
    app: ReturnType<typeof buildApp>,
    cookie: string,
    payload: Record<string, unknown>,
  ) {
    return app.inject({ method: 'POST', url: '/api/streets/search', headers: { cookie }, payload });
  }

  it('lists the own places in the schema form', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: a.session.cookie },
      });
      expect(res.statusCode).toBe(200);
      const { places } = DeliveryPlacesResponseSchema.parse(res.json());
      expect(places.map((p) => [p.postal_code, p.district, p.display_name]).sort()).toEqual([
        ['98781', DELIVERY_WEST, DELIVERY_WEST],
        ['98782', null, 'Testdorf (erfunden)'],
      ]);
      expect(places.every((p) => p.zone_id === a.zoneId)).toBe(true);
      expect(res.body).not.toContain('Fremdteil');
      expect(res.body).not.toContain('98789');
      expect(res.body).not.toContain(b.zoneId);
    } finally {
      await app.close();
    }
  });

  it('works the same for the owner', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: a.session.tenant });
    const app = buildApp();
    try {
      const places = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: owner.cookie },
      });
      expect(places.statusCode).toBe(200);
      expect((await search(app, owner.cookie, { prefix: 'linden' })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('answers 401 without a session on both routes', async () => {
    const app = buildApp();
    try {
      expect((await app.inject({ method: 'GET', url: '/api/delivery-places' })).statusCode).toBe(
        401,
      );
      const res = await app.inject({
        method: 'POST',
        url: '/api/streets/search',
        payload: { prefix: 'linden' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('suggests streets of the own postal codes with their place', async () => {
    const app = buildApp();
    try {
      const places = DeliveryPlacesResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: '/api/delivery-places',
            headers: { cookie: a.session.cookie },
          })
        ).json(),
      ).places;
      const res = await search(app, a.session.cookie, { prefix: 'Linden' });
      expect(res.statusCode).toBe(200);
      const { suggestions } = StreetSearchResponseSchema.parse(res.json());
      expect(suggestions.map((s) => s.postal_code).sort()).toEqual(['98781', '98782']);
      for (const s of suggestions) {
        const place = places.find((p) => p.place_id === s.place_id);
        expect(place?.postal_code).toBe(s.postal_code);
      }
      // Die PLZ von B wird A nie vorgeschlagen.
      expect(res.body).not.toContain('98789');
      expect(res.body).not.toContain('Fremdort');
    } finally {
      await app.close();
    }
  });

  it('answers a prefix below two characters with an empty list', async () => {
    const app = buildApp();
    try {
      for (const prefix of ['', 'L', '  L  ']) {
        const res = await search(app, a.session.cookie, { prefix });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ suggestions: [] });
      }
    } finally {
      await app.close();
    }
  });

  it.each([
    ['a foreign field', { prefix: 'linden', postal_code: '98789' }],
    ['a control character', { prefix: 'lin\u0007den' }],
    ['an invisible hangul filler', { prefix: 'lin\u3164den' }],
    ['a missing prefix', {}],
  ])('answers 400 for %s without echoing the prefix', async (_name, payload) => {
    const app = buildApp();
    try {
      const res = await search(app, a.session.cookie, payload);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('linden');
      // Auch kein Teil des Begriffs (vor und nach dem Steuerzeichen).
      expect(res.body).not.toContain('lin');
      expect(res.body).not.toContain('den');
      expect(res.body).not.toContain('98789');
    } finally {
      await app.close();
    }
  });

  it('ignores a prefix in the URL', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/streets/search?prefix=linden',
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
        url: '/api/streets/search',
        headers: {
          cookie: a.session.cookie,
          host: 'tablet.erfunden',
          origin: 'https://angreifer.erfunden',
        },
        payload: { prefix: 'linden' },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('leaves an ambiguous area out with its reason and warns once with ids only', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Mehrdeutig', [{ postalCode: '98783' }]);
    // Derselbe Ortsteil in zwei Zonen, nur in der Unicode-Form verschieden (Fehlpflege, Q47).
    const district = 'Süd-Ecke (erfunden)';
    await seedDeliveryZoneArea(migrator, f.tenantId, f.zoneId, { postalCode: '98784', district });
    const second = await seedDeliveryZone(migrator, f.tenantId, { name: 'Zone Zwei (erfunden)' });
    await seedDeliveryZoneArea(migrator, f.tenantId, second, {
      postalCode: '98784',
      district: district.normalize('NFD'),
    });
    const lines: string[] = [];
    const app = buildApp({
      log: {
        level: 'info',
        stream: {
          write(line: string): void {
            lines.push(line);
          },
        },
      },
    });
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/delivery-places',
          headers: { cookie: f.session.cookie },
        });
        expect(res.statusCode).toBe(200);
        const body = DeliveryPlacesResponseSchema.parse(res.json());
        expect(body.places.map((p) => p.postal_code)).toEqual(['98783']);
        expect(body.incomplete.map((e) => e.problem)).toEqual(['ambiguous_area', 'ambiguous_area']);
      }
    } finally {
      await app.close();
    }
    const warnings = lines
      .map((line): unknown => JSON.parse(line))
      .filter(
        (entry) =>
          typeof entry === 'object' &&
          entry !== null &&
          'msg' in entry &&
          entry.msg === 'delivery places: area skipped',
      );
    expect(warnings).toHaveLength(2);
    for (const entry of warnings) {
      expect(entry).toMatchObject({
        tenant_id: f.tenantId,
        place_id: expect.any(String),
        problem: 'ambiguous_area',
      });
    }
    expect(lines.join('\n')).not.toContain('Süd-Ecke');
  });

  function collect(lines: string[]) {
    return {
      level: 'info',
      stream: {
        write(line: string): void {
          lines.push(line);
        },
      },
    };
  }

  function warnings(lines: readonly string[], message: string, tenantId: string): unknown[] {
    return lines
      .map((line): unknown => JSON.parse(line))
      .filter(
        (entry) =>
          typeof entry === 'object' &&
          entry !== null &&
          'msg' in entry &&
          entry.msg === message &&
          'tenant_id' in entry &&
          entry.tenant_id === tenantId,
      );
  }

  it('logs an invalid area once with field paths and caps the notes per tenant', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Fehlpflege', [{ postalCode: '98785' }]);
    // Fehlpflege, die die Datenbank zulässt: Steuerzeichen im Ortsteil.
    for (const district of ['Kaputt\u0007eins (erfunden)', 'Kaputt\u0007zwei (erfunden)']) {
      await seedDeliveryZoneArea(migrator, f.tenantId, f.zoneId, { postalCode: '98786', district });
    }
    const lines: string[] = [];
    const app = buildApp({ log: collect(lines), maintenanceNotesPerTenant: 1 });
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/delivery-places',
          headers: { cookie: f.session.cookie },
        });
        expect(res.statusCode).toBe(200);
        const body = DeliveryPlacesResponseSchema.parse(res.json());
        expect(body.incomplete.map((e) => e.problem)).toEqual(['invalid_area', 'invalid_area']);
        expect(res.body).not.toContain('Kaputt');
      }
    } finally {
      await app.close();
    }
    expect(warnings(lines, 'delivery places: area skipped', f.tenantId)).toEqual([
      expect.objectContaining({
        problem: 'invalid_area',
        place_id: expect.any(String),
        issues: [{ path: 'district', code: 'invalid_format' }],
      }),
    ]);
    expect(
      warnings(lines, 'delivery places: further maintenance notes suppressed', f.tenantId),
    ).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('Kaputt');
  });

  // Fehlpflege in der gemeinsamen Liste, die der Import nie zulassen würde.
  async function insertRawStreet(street: string, city: string, postalCode: string): Promise<void> {
    await migrator.query(
      `insert into streets (street, city, district, postal_code, street_norm, city_norm,
                            district_norm, postal_code_norm)
       values ($1, $2, null, $3, $4, $5, '', $3)
       on conflict do nothing`,
      [street, city, postalCode, street.toLowerCase(), city.toLowerCase()],
    );
  }

  it('answers 200 with the postal code as name when a town of the street list breaks its form', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Ortsname', [
      { postalCode: '98780' },
      { postalCode: '98781', district: DELIVERY_WEST },
    ]);
    // Ein Bidi-Steuerzeichen im Ort, der sonst zum Namen des Gebiets der ganzen PLZ würde.
    await insertRawStreet('Eschenweg (erfunden)', 'Bruch\u202Eort (erfunden)', '98780');
    const lines: string[] = [];
    const app = buildApp({ log: collect(lines) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: f.session.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = DeliveryPlacesResponseSchema.parse(res.json());
      expect(body.places.map((p) => [p.postal_code, p.display_name]).sort()).toEqual([
        ['98780', 'PLZ 98780'],
        ['98781', DELIVERY_WEST],
      ]);
      expect(body.incomplete).toEqual([]);
      expect(res.body).not.toContain('Bruch');
    } finally {
      await app.close();
    }
    expect(warnings(lines, 'delivery places: town name not used', f.tenantId)).toEqual([
      expect.objectContaining({
        place_id: expect.any(String),
        problem: 'invalid_town',
        issues: [{ path: 'city', code: 'invalid_format' }],
      }),
    ]);
    expect(lines.join('\n')).not.toContain('Bruch');
  });

  it('logs a new reason for the same place again', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Neuer Grund', [{ postalCode: '98790' }]);
    await insertRawStreet('Eschenweg (erfunden)', 'Bruch\u202Eort (erfunden)', '98790');
    const lines: string[] = [];
    const app = buildApp({ log: collect(lines) });
    const read = async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: f.session.cookie },
      });
      expect(res.statusCode).toBe(200);
    };
    try {
      await read();
      const longTown = `Langort (erfunden) ${'x'.repeat(201 - 'Langort (erfunden) '.length)}`;
      await insertRawStreet('Eschenweg (erfunden)', longTown, '98790');
      await read();
      await read();
    } finally {
      await app.close();
    }
    expect(warnings(lines, 'delivery places: town name not used', f.tenantId)).toEqual([
      expect.objectContaining({
        issues: [{ path: 'city', code: 'invalid_format' }],
      }),
      expect.objectContaining({
        issues: [
          { path: 'city', code: 'invalid_format' },
          { path: 'city', code: 'too_big' },
        ],
      }),
    ]);
  });

  it('leaves an invalid street suggestion out and warns once with field paths only', async () => {
    const f = await seedDeliveryFixture(migrator, 'Strassen Fehlpflege', [{ postalCode: '98787' }]);
    // Fehlpflege in der gemeinsamen Liste, die der Import nie zulassen würde.
    await migrator.query(
      `insert into streets (street, city, district, postal_code, street_norm, city_norm,
                            district_norm, postal_code_norm)
       values ($1, null, null, '98787', $2, '', '', '98787')
       on conflict do nothing`,
      ['Ulmenhof\u0007 (erfunden)', 'ulmenhof\u0007 (erfunden)'],
    );
    const lines: string[] = [];
    const app = buildApp({ log: collect(lines) });
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await search(app, f.session.cookie, { prefix: 'Ulmenhof' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ suggestions: [] });
      }
    } finally {
      await app.close();
    }
    expect(warnings(lines, 'streets: suggestion skipped', f.tenantId)).toEqual([
      expect.objectContaining({ issues: [{ path: 'street', code: 'invalid_format' }] }),
    ]);
    expect(lines.join('\n')).not.toContain('Ulmenhof');
  });

  it('lets the other tenant see its own places and streets', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/delivery-places',
        headers: { cookie: b.session.cookie },
      });
      const { places } = DeliveryPlacesResponseSchema.parse(res.json());
      expect(places.map((p) => p.postal_code).sort()).toEqual(['98781', '98789']);
      expect(places.every((p) => p.zone_id === b.zoneId)).toBe(true);
      const found = StreetSearchResponseSchema.parse(
        (await search(app, b.session.cookie, { prefix: 'Linden' })).json(),
      ).suggestions;
      const own = found.find((s) => s.postal_code === '98789');
      expect(own).toBeDefined();
      expect(own?.place_id).toBe(places.find((p) => p.postal_code === '98789')?.place_id);
    } finally {
      await app.close();
    }
  });
});
