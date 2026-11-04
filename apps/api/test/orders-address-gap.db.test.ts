import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Lese-Routen fuer eine Lieferung, deren Strasse oder Hausnummer noch fehlt (Nachtrag 2026-11-04 in
// ADR 0040): Mit PLZ steht sie in den Listen und im Detail wie jede andere Bestellung, offen mit
// `delivery_address_pending: true`, beendet mit `false`. Die Antwort haelt das Lese-Schema, und im Log
// steht keine Warnung. Ohne PLZ bleibt sie markiert, und das Detail bleibt 500. Die Route prueft jede
// Antwort gegen das Lese-Schema, darum faellt hier auf, wenn Kern und Schema auseinanderlaufen.
// Zwei Tenants auf Routenebene.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const LEVEL_WARN = 40;

const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const CONTACT_NAME = 'Testkunde Lücke (erfunden)';
const DISTRICT = 'Testviertel-Süd (erfunden)';
const STREET = 'Lückenweg (erfunden)';
const HOUSE = '7Z';
// Kein Hex-Zeichen: Die Suche in der ganzen Antwort kann nicht zufaellig in einer UUID treffen.
const POSTAL_CODE = '99Z01';

interface AddressColumns {
  readonly street: string | null;
  readonly houseNumber: string | null;
  readonly postalCode: string | null;
}

const GAP: AddressColumns = { street: null, houseNumber: null, postalCode: POSTAL_CODE };
// Strasse und Hausnummer sind da: Kaputt ist sie allein wegen der fehlenden PLZ.
const NO_POSTAL_CODE: AddressColumns = { street: STREET, houseNumber: HOUSE, postalCode: null };
// Die zwei Wege zum kaputten Beleg: Der Left Join liefert ohne Kundenzeile ebenfalls keine PLZ.
const BROKEN = [
  { title: 'a delivery without a postal code', address: NO_POSTAL_CODE },
  { title: 'a delivery without a customer row', address: null },
] as const;

const LISTS = [
  { view: 'open', status: 'received', pending: true, schema: OpenOrdersResponseSchema },
  { view: 'done', status: 'delivered', pending: false, schema: DoneOrdersResponseSchema },
  { view: 'day', status: 'received', pending: true, schema: DayOrdersResponseSchema },
  { view: 'day', status: 'delivered', pending: false, schema: DayOrdersResponseSchema },
] as const;

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

function entriesFor(lines: readonly string[], orderId: string): Record<string, unknown>[] {
  return lines
    .map((line): Record<string, unknown> => {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null) throw new Error('Logzeile: kein Objekt');
      return Object.fromEntries(Object.entries(parsed));
    })
    .filter((entry) => entry['order_id'] === orderId);
}

function expectNoAddressInLog(lines: readonly string[]): void {
  expect(lines.length).toBeGreaterThan(0);
  const log = lines.join('\n');
  for (const forbidden of [POSTAL_CODE, STREET, HOUSE, DISTRICT, CONTACT_NAME]) {
    expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
  }
}

describe('GET /api/orders and /api/orders/:id — a delivery with a gap in the address', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function session(): Promise<SessionFixture> {
    return seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
  }

  // `address: null` legt die Lieferung ganz ohne Kundenzeile an.
  async function insertDelivery(
    s: SessionFixture,
    status: 'received' | 'delivered',
    address: AddressColumns | null,
    opts: { readonly withoutZone?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    const zoneId =
      opts.withoutZone === true
        ? null
        : await seedDeliveryZone(migrator, s.tenantId, { name: `Testzone ${id} (erfunden)` });
    await runAsTenant(migrator, s.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, delivery_zone_id, delivery_fee_cents, created_at)
         values ($1, $2, $3, 'delivery', $4, '2026-10-06'::date, 'manual', 795, $6, $5, $7,
                 '2026-10-06T08:00:00.000Z'::timestamptz)`,
        [
          id,
          s.tenantId,
          id,
          status,
          zoneId,
          zoneId === null ? 795 : 995,
          zoneId === null ? null : 200,
        ],
      );
      if (address !== null) {
        await migrator.query(
          `insert into order_customer_details
             (order_id, tenant_id, contact_name, delivery_street, delivery_house_number,
              delivery_postal_code, delivery_city_district)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            s.tenantId,
            CONTACT_NAME,
            address.street,
            address.houseNumber,
            address.postalCode,
            DISTRICT,
          ],
        );
      }
      if (status === 'delivered') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.delivered', '{"to":"delivered"}'::jsonb, 'user:test',
                   '2026-10-06T09:00:00.000Z'::timestamptz)`,
          [s.tenantId, id],
        );
      }
    });
    return id;
  }

  describe.each(LISTS)('view=$view, order $status', ({ view, status, pending, schema }) => {
    it('lists the gap as a regular order and the response matches the schema', async () => {
      const s = await session();
      const id = await insertDelivery(s, status, GAP);
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        const parsed = schema.safeParse(res.json());
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        expect(parsed.data.incomplete).toEqual([]);
        expect(parsed.data.orders.map((o) => o.id)).toEqual([id]);
        expect(parsed.data.orders[0]).toMatchObject({
          delivery_address: { street: null, house_number: null, city_district: DISTRICT },
          delivery_address_pending: pending,
        });
      } finally {
        await app.close();
      }
    });

    it('never answers with the postal code or a field about it', async () => {
      const s = await session();
      const id = await insertDelivery(s, status, GAP);
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        expect(schema.parse(res.json()).orders.map((o) => o.id)).toEqual([id]);
        expect(res.body).not.toContain(POSTAL_CODE);
        expect(res.body).not.toMatch(/postal/i);
      } finally {
        await app.close();
      }
    });

    it('logs no incomplete-order warning for the gap', async () => {
      const s = await session();
      const id = await insertDelivery(s, status, GAP);
      const lines: string[] = [];
      const app = buildApp({ deps, log: collectingLog(lines) });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
      } finally {
        await app.close();
      }
      expect(lines.length).toBeGreaterThan(0);
      expect(entriesFor(lines, id)).toEqual([]);
    });

    // Bewusst ueber alle Logzeilen, nicht nur die mit `order_id`: auch die Anfragezeilen zaehlen.
    it('never logs the postal code or any other address part', async () => {
      const s = await session();
      await insertDelivery(s, status, GAP);
      await insertDelivery(s, status, {
        street: STREET,
        houseNumber: HOUSE,
        postalCode: POSTAL_CODE,
      });
      const lines: string[] = [];
      const app = buildApp({ deps, log: collectingLog(lines) });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
      } finally {
        await app.close();
      }
      expectNoAddressInLog(lines);
    });

    it('marks a delivery without a postal code as incomplete and warns without personal data', async () => {
      const s = await session();
      const id = await insertDelivery(s, status, NO_POSTAL_CODE);
      const lines: string[] = [];
      const app = buildApp({ deps, log: collectingLog(lines) });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        const parsed = schema.safeParse(res.json());
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        expect(parsed.data.orders).toEqual([]);
        expect(parsed.data.incomplete.map((i) => [i.id, i.problem])).toEqual([
          [id, 'delivery_without_address'],
        ]);
      } finally {
        await app.close();
      }
      const entries = entriesFor(lines, id);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.['level']).toBe(LEVEL_WARN);
      const log = lines.join('\n');
      for (const forbidden of [CONTACT_NAME, STREET, DISTRICT]) {
        expect(log).not.toContain(forbidden);
      }
    });

    it('two-tenant: the gap of tenant B never shows for tenant A', async () => {
      const a = await session();
      const b = await session();
      const aOrder = await insertDelivery(a, status, GAP);
      const bOrder = await insertDelivery(b, status, GAP);
      const app = buildApp({ deps });
      try {
        const aRes = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: a.cookie },
        });
        expect(aRes.statusCode).toBe(200);
        expect(schema.parse(aRes.json()).orders.map((o) => o.id)).toEqual([aOrder]);
        expect(aRes.body).not.toContain(bOrder);
        const bRes = await app.inject({
          method: 'GET',
          url: `/api/orders?view=${view}`,
          headers: { cookie: b.cookie },
        });
        expect(bRes.statusCode).toBe(200);
        expect(schema.parse(bRes.json()).orders.map((o) => o.id)).toEqual([bOrder]);
        expect(bRes.body).not.toContain(aOrder);
      } finally {
        await app.close();
      }
    });

    it.each(BROKEN)(
      'two-tenant: the entry for $title of tenant B is missing from the answer for tenant A',
      async ({ address }) => {
        const a = await session();
        const b = await session();
        const bBroken = await insertDelivery(b, status, address);
        const app = buildApp({ deps });
        try {
          const aRes = await app.inject({
            method: 'GET',
            url: `/api/orders?view=${view}`,
            headers: { cookie: a.cookie },
          });
          expect(aRes.statusCode).toBe(200);
          const aPage = schema.parse(aRes.json());
          expect(aPage.incomplete).toEqual([]);
          expect(aPage.orders).toEqual([]);
          expect(aRes.body).not.toContain(bBroken);
          const bRes = await app.inject({
            method: 'GET',
            url: `/api/orders?view=${view}`,
            headers: { cookie: b.cookie },
          });
          expect(bRes.statusCode).toBe(200);
          expect(schema.parse(bRes.json()).incomplete.map((i) => [i.id, i.problem])).toEqual([
            [bBroken, 'delivery_without_address'],
          ]);
        } finally {
          await app.close();
        }
      },
    );
  });

  describe('detail', () => {
    it('answers 200 with the gap and the postal code, the response matches the schema', async () => {
      const s = await session();
      const id = await insertDelivery(s, 'received', GAP);
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${id}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        const parsed = OrderDetailSchema.safeParse(res.json());
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        expect(parsed.data.customer?.address).toEqual({
          street: null,
          house_number: null,
          postal_code: POSTAL_CODE,
          city_district: DISTRICT,
          floor: null,
        });
        expect(parsed.data).toMatchObject({ delivery_address_pending: true });
      } finally {
        await app.close();
      }
    });

    it('answers with the gap but not pending once the order has ended', async () => {
      const s = await session();
      const id = await insertDelivery(s, 'delivered', GAP);
      const app = buildApp({ deps });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${id}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        expect(OrderDetailSchema.parse(res.json())).toMatchObject({
          delivery_address_pending: false,
        });
      } finally {
        await app.close();
      }
    });

    it('answers 200 with the postal code, the log stays free of it and every other address part', async () => {
      const s = await session();
      const id = await insertDelivery(s, 'received', {
        street: STREET,
        houseNumber: HOUSE,
        postalCode: POSTAL_CODE,
      });
      const lines: string[] = [];
      const app = buildApp({ deps, log: collectingLog(lines) });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${id}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        expect(res.body).toContain(POSTAL_CODE);
      } finally {
        await app.close();
      }
      expectNoAddressInLog(lines);
    });

    // Der Beleg ist nicht wegen der Adresse kaputt: Die Lieferung hat keine Zone. Die PLZ war also gelesen,
    // als das Detail scheitert.
    it('stays free of the postal code when the detail fails although it is there', async () => {
      const s = await session();
      const id = await insertDelivery(
        s,
        'received',
        { street: STREET, houseNumber: HOUSE, postalCode: POSTAL_CODE },
        { withoutZone: true },
      );
      const lines: string[] = [];
      const app = buildApp({ deps, log: collectingLog(lines) });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${id}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(500);
        expect(res.body).not.toContain(POSTAL_CODE);
      } finally {
        await app.close();
      }
      expectNoAddressInLog(lines);
    });

    // Kein Orakel: Dass der Beleg bei B kaputt ist, darf A nicht am Status erkennen.
    it.each(BROKEN)(
      'two-tenant: $title of tenant B answers 404 for tenant A like an unknown ID, only tenant B gets the 500',
      async ({ address }) => {
        const a = await session();
        const b = await session();
        const bBroken = await insertDelivery(b, 'received', address);
        const app = buildApp({ deps });
        try {
          const foreign = await app.inject({
            method: 'GET',
            url: `/api/orders/${bBroken}`,
            headers: { cookie: a.cookie },
          });
          const unknown = await app.inject({
            method: 'GET',
            url: `/api/orders/${randomUUID()}`,
            headers: { cookie: a.cookie },
          });
          expect(foreign.statusCode).toBe(404);
          expect(foreign.body).toBe(unknown.body);
          const own = await app.inject({
            method: 'GET',
            url: `/api/orders/${bBroken}`,
            headers: { cookie: b.cookie },
          });
          expect(own.statusCode).toBe(500);
        } finally {
          await app.close();
        }
      },
    );

    it('stays 500 without a postal code and names nothing personal', async () => {
      const s = await session();
      const id = await insertDelivery(s, 'received', NO_POSTAL_CODE);
      const lines: string[] = [];
      const app = buildApp({ deps, log: collectingLog(lines) });
      try {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${id}`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(500);
        for (const forbidden of [CONTACT_NAME, STREET, DISTRICT]) {
          expect(res.body).not.toContain(forbidden);
          expect(lines.join('\n')).not.toContain(forbidden);
        }
      } finally {
        await app.close();
      }
    });

    it('two-tenant: the gap of tenant B answers 404 for tenant A and 200 for tenant B', async () => {
      const a = await session();
      const b = await session();
      const bOrder = await insertDelivery(b, 'received', GAP);
      const app = buildApp({ deps });
      try {
        const foreign = await app.inject({
          method: 'GET',
          url: `/api/orders/${bOrder}`,
          headers: { cookie: a.cookie },
        });
        expect(foreign.statusCode).toBe(404);
        expect(foreign.body).not.toContain(POSTAL_CODE);
        const own = await app.inject({
          method: 'GET',
          url: `/api/orders/${bOrder}`,
          headers: { cookie: b.cookie },
        });
        expect(own.statusCode).toBe(200);
      } finally {
        await app.close();
      }
    });
  });
});
