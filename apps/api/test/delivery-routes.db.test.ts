import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeliveryPlacesResponseSchema, StreetSearchResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import {
  DELIVERY_VILLAGE,
  DELIVERY_WEST,
  seedDeliveryFixture,
  seedDeliveryStreets,
  type DeliveryFixture,
} from './helpers/delivery-fixture.js';

// `GET /api/delivery-places` liefert der Annahme die Orte ihres Liefergebiets — je Lieferzone einen, unter dem
// Namen der Zone (ADR 0053) —, `POST /api/streets/search` schlägt Straßen aus den eigenen PLZ vor (Präfix nur im
// Body, ADR 0038). Tenant kommt nur aus der Sitzung; die Antwort wird vor dem Senden geprüft.

describe('delivery place routes', () => {
  let migrator: DbClient;
  let a: DeliveryFixture;
  let b: DeliveryFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    await seedDeliveryStreets(migrator);
    a = await seedDeliveryFixture(migrator, 'Orte A');
    // B liefert in eine eigene PLZ und in dieselbe PLZ wie A unter anderem Namen.
    b = await seedDeliveryFixture(migrator, 'Orte B', [
      { postalCode: '98789' },
      { postalCode: '98781', name: 'Fremdteil (erfunden)' },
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
        ['98782', DELIVERY_VILLAGE, DELIVERY_VILLAGE],
      ]);
      // Je Zone ein Ort, mit der ID der Zone.
      expect(places.map((p) => p.zone_id).sort()).toEqual([...a.zoneIds].sort());
      expect(places.every((p) => p.place_id === p.zone_id)).toBe(true);
      expect(res.body).not.toContain('Fremdteil');
      expect(res.body).not.toContain('98789');
      for (const zoneId of b.zoneIds) expect(res.body).not.toContain(zoneId);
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

  it('leaves an ambiguous zone out with its reason and warns once with ids only', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Mehrdeutig', [{ postalCode: '98783' }]);
    // Zwei Zonen derselben PLZ, deren Namen nur in der Unicode-Form verschieden sind: Der Unique-Index laesst sie
    // durch, die Zuordnung waere mehrdeutig (Fehlpflege, Q47).
    const name = 'Süd-Ecke (erfunden)';
    await seedDeliveryZone(migrator, f.tenantId, { name, postalCode: '98784' });
    await seedDeliveryZone(migrator, f.tenantId, {
      name: name.normalize('NFD'),
      postalCode: '98784',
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

  it('logs an invalid zone once with field paths and caps the notes per tenant', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Fehlpflege', [{ postalCode: '98785' }]);
    // Fehlpflege, die die Datenbank zulässt: Steuerzeichen im Namen der Zone.
    for (const name of ['Kaputt\u0007eins (erfunden)', 'Kaputt\u0007zwei (erfunden)']) {
      await seedDeliveryZone(migrator, f.tenantId, { name, postalCode: '98786' });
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
        issues: [
          { path: 'district', code: 'invalid_format' },
          { path: 'display_name', code: 'invalid_format' },
        ],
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

  it('names a place after its zone, whatever towns the street list knows for the postal code', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Ortsname', [
      { postalCode: '98780', name: 'Bruchweg-Viertel (erfunden)' },
    ]);
    // Ein Bidi-Steuerzeichen im Ort der gemeinsamen Liste: Er gibt dem Ort keinen Namen mehr.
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
      expect(body.places.map((p) => [p.postal_code, p.display_name])).toEqual([
        ['98780', 'Bruchweg-Viertel (erfunden)'],
      ]);
      expect(body.incomplete).toEqual([]);
      expect(res.body).not.toContain('Bruch\u202E');
    } finally {
      await app.close();
    }
    expect(lines.join('\n')).not.toContain('Bruch\u202E');
  });

  it('logs a new reason for the same zone again', async () => {
    const f = await seedDeliveryFixture(migrator, 'Orte Neuer Grund', [{ postalCode: '98790' }]);
    const broken = await seedDeliveryZone(migrator, f.tenantId, {
      name: 'Kaputt\u0007drei (erfunden)',
      postalCode: '98790',
    });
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
      const longName = `Kaputt\u0007 ${'x'.repeat(102)}`;
      await runAsTenant(migrator, f.tenantId, () =>
        migrator.query(`update delivery_zones set name = $2 where id = $1`, [broken, longName]),
      );
      await read();
      await read();
    } finally {
      await app.close();
    }
    expect(warnings(lines, 'delivery places: area skipped', f.tenantId)).toEqual([
      expect.objectContaining({
        place_id: broken,
        issues: [
          { path: 'district', code: 'invalid_format' },
          { path: 'display_name', code: 'invalid_format' },
        ],
      }),
      expect.objectContaining({
        place_id: broken,
        // Der neue Grund: zu lang.
        issues: expect.arrayContaining([{ path: 'district', code: 'too_big' }]),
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
      expect(places.map((p) => p.zone_id).sort()).toEqual([...b.zoneIds].sort());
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
