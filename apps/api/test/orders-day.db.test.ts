import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { DayOrdersResponseSchema, PhoneSuffixSearchResponseSchema } from '@fluvo/schemas';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// Lese-Routen der Seite „Heute" (ADR 0025/0035/0037, hinter der Sitzung):
//   GET  /api/orders?view=day      — alle Bestellungen des Geschaeftstags (DayOrdersResponse).
//   POST /api/orders/search        — Body `{ phone_suffix }` (nur Ziffern, 3–15, strict) →
//                                    `{ order_ids }`. Die Rufnummer steht nur im Body, nie in der URL;
//                                    die Antwort traegt nur IDs.
// Ohne Sitzung 401; ungueltiger Body 400 ohne Echo der Eingabe; fremde Herkunft 403 wie bei den
// uebrigen POST-Routen. Zwei-Tenant auf Routenebene: Sitzung A sieht B nie, in Liste und Suche.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschaeftstag 2026-10-06
const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const OWN_HOST = 'tablet.erfunden';
const OWN_ORIGIN = `https://${OWN_HOST}`;
const FOREIGN_ORIGIN = 'https://angreifer.erfunden';

const PHONE_074 = '+49 30 23125 074';
const SAME_NAME = 'Testkunde Gleichname (erfunden)';

describe('GET /api/orders?view=day and POST /api/orders/search', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Legt eine Mitnahme-Bestellung des Geschaeftstags mit Kundenzeile roh an (Eigentuemer-Rolle unter
  // Tenant-Kontext); offen, wenn kein Endereignis angegeben ist.
  async function insertOrder(
    tenantId: string,
    opts: {
      readonly businessDate?: string;
      readonly createdAt?: string;
      readonly phone?: string | null;
      readonly name?: string;
      readonly handedOverAt?: string;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    const status = opts.handedOverAt === undefined ? 'received' : 'handed_over';
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795, $6::timestamptz)`,
        [
          id,
          tenantId,
          id,
          status,
          opts.businessDate ?? '2026-10-06',
          opts.createdAt ?? '2026-10-06T09:00:00.000Z',
        ],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
         values ($1, $2, $3, $4)`,
        [id, tenantId, opts.name ?? 'Testkunde (erfunden)', opts.phone ?? null],
      );
      if (opts.handedOverAt !== undefined) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.handed_over', '{"to":"handed_over"}'::jsonb, 'user:test',
                   $3::timestamptz)`,
          [tenantId, id, opts.handedOverAt],
        );
      }
    });
    return id;
  }

  function signedIn(role: 'owner' | 'annahme' = 'annahme') {
    return seedSignedInSession(migrator, { role, now: FIXED_NOW });
  }

  it('view=day returns the day list for an annahme session and matches the schema', async () => {
    const s = await signedIn('annahme');
    const open = await insertOrder(s.tenantId, { createdAt: '2026-10-06T09:00:00.000Z' });
    const endedToday = await insertOrder(s.tenantId, {
      businessDate: '2026-10-05',
      createdAt: '2026-10-05T19:00:00.000Z',
      handedOverAt: '2026-10-06T08:00:00.000Z',
    });
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = DayOrdersResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data.business_date).toBe('2026-10-06');
      expect(parsed.data.orders.map((o) => o.id)).toEqual([open, endedToday]);
      expect(parsed.data.orders.find((o) => o.id === endedToday)?.status).toBe('handed_over');
    } finally {
      await app.close();
    }
  });

  it('owner reads the same day list', async () => {
    const s = await signedIn('owner');
    const order = await insertOrder(s.tenantId);
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = DayOrdersResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data.orders.map((o) => o.id)).toEqual([order]);
    } finally {
      await app.close();
    }
  });

  it('the day list response never contains the phone number', async () => {
    const s = await signedIn();
    const order = await insertOrder(s.tenantId, { phone: PHONE_074 });
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      // Die Bestellung mit Rufnummer steht in der Liste — nur ohne die Nummer.
      expect(DayOrdersResponseSchema.parse(res.json()).orders.map((o) => o.id)).toEqual([order]);
      expect(res.body).not.toContain('contact_phone');
      expect(res.body).not.toContain(PHONE_074);
      expect(searchableFor(res.body, '23125')).not.toContain('23125');
    } finally {
      await app.close();
    }
  });

  it('without a session both routes answer 401; with a session they answer', async () => {
    const s = await signedIn();
    const order = await insertOrder(s.tenantId, { phone: PHONE_074 });
    const app = buildApp({ deps });
    try {
      for (const cookie of [undefined, unknownSessionCookie()]) {
        const headers = cookie === undefined ? {} : { cookie };
        const list = await app.inject({ method: 'GET', url: '/api/orders?view=day', headers });
        expect(list.statusCode).toBe(401);
        expect(list.body).not.toContain(order);
        const found = await app.inject({
          method: 'POST',
          url: '/api/orders/search',
          headers,
          payload: { phone_suffix: '074' },
        });
        expect(found.statusCode).toBe(401);
        expect(found.body).not.toContain(order);
      }
      // Positivkontrolle: mit Sitzung liefern beide Routen die Bestellung.
      const list = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: s.cookie },
      });
      expect(list.statusCode).toBe(200);
      const found = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(found.statusCode).toBe(200);
      expect(found.json()).toEqual({ order_ids: [order], truncated: false });
    } finally {
      await app.close();
    }
  });

  it('search returns only the ids of day orders whose phone ends with the suffix', async () => {
    const s = await signedIn();
    const hit = await insertOrder(s.tenantId, { phone: PHONE_074 });
    const hitWithSeparators = await insertOrder(s.tenantId, {
      createdAt: '2026-10-06T09:10:00.000Z',
      phone: '0 30 / 23125-074',
    });
    await insertOrder(s.tenantId, { phone: '+49 30 23125 075' });
    // Gestern, gleiche Endung, gestern beendet → nicht in der Tagesmenge.
    await insertOrder(s.tenantId, {
      businessDate: '2026-10-05',
      createdAt: '2026-10-05T18:00:00.000Z',
      handedOverAt: '2026-10-05T18:30:00.000Z',
      phone: PHONE_074,
    });
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(res.statusCode).toBe(200);
      const parsed = PhoneSuffixSearchResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect([...parsed.data.order_ids].sort()).toEqual([hit, hitWithSeparators].sort());
      // Nur IDs — kein Name, keine Rufnummer.
      expect(res.body).not.toContain('Testkunde');
      expect(searchableFor(res.body, '23125')).not.toContain('23125');

      const none = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '999' },
      });
      expect(none.statusCode).toBe(200);
      expect(none.json()).toEqual({ order_ids: [], truncated: false });
    } finally {
      await app.close();
    }
  });

  it('an invalid search body is 400 and the answer echoes no input', async () => {
    const s = await signedIn();
    const app = buildApp({ deps });
    try {
      const letters = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: 'ab' },
      });
      expect(letters.statusCode).toBe(400);
      expect(letters.json()).toMatchObject({ error: 'invalid_input' });
      expect(letters.body).not.toContain('ab');

      const extraField = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '1234', extra: 1 },
      });
      expect(extraField.statusCode).toBe(400);
      expect(extraField.json()).toMatchObject({ error: 'invalid_input' });
      expect(searchableFor(extraField.body, '1234')).not.toContain('1234');

      const tenantField = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '074', tenant_id: s.tenantId },
      });
      expect(tenantField.statusCode).toBe(400);
      expect(tenantField.body).not.toContain(s.tenantId);

      const tooShort = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '12' },
      });
      expect(tooShort.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('the suffix in the query string is not accepted; it belongs in the body', async () => {
    const s = await signedIn();
    await insertOrder(s.tenantId, { phone: PHONE_074 });
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/search?phone_suffix=074',
        headers: { cookie: s.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_input' });
      expect(searchableFor(res.body, '074')).not.toContain('074');
    } finally {
      await app.close();
    }
  });

  it('ADR 0037: a foreign Origin or Sec-Fetch-Site cross-site is 403 even with a valid session; same origin passes', async () => {
    const s = await signedIn();
    const order = await insertOrder(s.tenantId, { phone: PHONE_074 });
    const app = buildApp({ deps });
    try {
      const foreignOrigin = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { host: OWN_HOST, origin: FOREIGN_ORIGIN, cookie: s.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(foreignOrigin.statusCode).toBe(403);
      expect(foreignOrigin.body).not.toContain(order);

      const crossSite = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { host: OWN_HOST, 'sec-fetch-site': 'cross-site', cookie: s.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(crossSite.statusCode).toBe(403);
      expect(crossSite.body).not.toContain(order);

      // Positivkontrolle: gleiche Herkunft geht durch und findet die Bestellung.
      const sameOrigin = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { host: OWN_HOST, origin: OWN_ORIGIN, cookie: s.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(sameOrigin.statusCode).toBe(200);
      expect(sameOrigin.json()).toEqual({ order_ids: [order], truncated: false });
    } finally {
      await app.close();
    }
  });

  it('two-tenant: session A never sees an order of B with the same name and phone ending', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const aOrder = await insertOrder(a.tenantId, { name: SAME_NAME, phone: PHONE_074 });
    const bOrder = await insertOrder(b.tenantId, {
      createdAt: '2026-10-06T09:30:00.000Z',
      name: SAME_NAME,
      phone: PHONE_074,
    });
    const app = buildApp({ deps });
    try {
      const aList = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: a.cookie },
      });
      expect(aList.statusCode).toBe(200);
      const aParsed = DayOrdersResponseSchema.parse(aList.json());
      expect(aParsed.orders.map((o) => o.id)).toEqual([aOrder]);
      expect(aList.body).not.toContain(bOrder);

      const aSearch = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: a.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(aSearch.statusCode).toBe(200);
      expect(aSearch.json()).toEqual({ order_ids: [aOrder], truncated: false });

      // Gegenprobe unter B.
      const bList = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: b.cookie },
      });
      expect(bList.statusCode).toBe(200);
      expect(DayOrdersResponseSchema.parse(bList.json()).orders.map((o) => o.id)).toEqual([bOrder]);
      const bSearch = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: b.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(bSearch.statusCode).toBe(200);
      expect(bSearch.json()).toEqual({ order_ids: [bOrder], truncated: false });
    } finally {
      await app.close();
    }
  });

  it('the route passes its list limit to list and search; both report truncation', async () => {
    const s = await signedIn();
    const older = await insertOrder(s.tenantId, {
      createdAt: '2026-10-06T08:00:00.000Z',
      phone: PHONE_074,
    });
    const newer = await insertOrder(s.tenantId, {
      createdAt: '2026-10-06T08:30:00.000Z',
      phone: PHONE_074,
    });
    const app = buildApp({ deps, orderListLimit: 1 });
    try {
      const list = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: s.cookie },
      });
      expect(list.statusCode).toBe(200);
      const parsed = DayOrdersResponseSchema.parse(list.json());
      expect(parsed.truncated).toBe(true);
      expect(parsed.orders.map((o) => o.id)).toEqual([newer]);

      const found = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: s.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(found.statusCode).toBe(200);
      expect(found.json()).toEqual({ order_ids: [newer], truncated: true });
      expect(found.body).not.toContain(older);
    } finally {
      await app.close();
    }
  });
});
