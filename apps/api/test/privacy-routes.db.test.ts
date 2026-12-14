import { openCallbackTicket } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CustomerDataReportSchema,
  EraseCustomerDataResponseSchema,
  InvalidInputResponseSchema,
  type CustomerDataReport,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  freshToken,
  runAsTenant,
  seedDevice,
  seedSession,
  sha256Hex,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import {
  SESSION_COOKIE,
  seedSignedInSession,
  type SessionFixture,
} from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import {
  createCustomerDataDelivery,
  type CustomerDataShop,
  seedCustomerDataShop,
} from './helpers/customer-data-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// `POST /api/privacy/search` und `POST /api/privacy/erase` (ADR 0066 Abschnitte 3b, 4, 5 und 9; Entscheidung vom
// 2026-11-19): Auskunft und Loeschung per Rufnummer oder Bestellnummer, nur fuer den Inhaber. Der Suchbegriff steht nur
// im Body (ADR 0038). Die Auskunft traegt nur Kundendaten. Geloescht wird ueber die eine Kern-Funktion; offene
// Bestellungen nie. Jedes Restaurant sieht und loescht nur seins. Eigene, strenge Drossel. Weder Rufnummer noch Name
// stehen in Antworten auf Fehler oder in den Logzeilen. Erfundene Daten, Uhr von Hand vorgestellt.

const START = new Date('2026-10-06T10:00:00.000Z');
const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 10;
const NAME = 'Testkundin Auskunft (erfunden)';
const DIGITS = '23125431';

let phoneSeq = 430;
function freshPhone(): string {
  phoneSeq += 1;
  return `+49 30 23125 ${phoneSeq}`;
}

type App = ReturnType<typeof buildApp>;

function post(
  app: App,
  session: SessionFixture | null,
  url: string,
  payload: Record<string, unknown>,
) {
  return app.inject({
    method: 'POST',
    url,
    ...(session === null ? {} : { headers: { cookie: session.cookie } }),
    payload,
  });
}

function search(app: App, session: SessionFixture, payload: Record<string, unknown>) {
  return post(app, session, '/api/privacy/search', payload);
}

function erase(app: App, session: SessionFixture, payload: Record<string, unknown>) {
  return post(app, session, '/api/privacy/erase', payload);
}

async function reportOf(
  app: App,
  session: SessionFixture,
  payload: Record<string, unknown>,
): Promise<CustomerDataReport> {
  const res = await search(app, session, payload);
  expect(res.statusCode).toBe(200);
  return CustomerDataReportSchema.parse(res.json());
}

describe('privacy routes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function ownerShop(): Promise<{ owner: SessionFixture; shop: CustomerDataShop }> {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: START });
    const shop = await seedCustomerDataShop(migrator, owner.tenantId);
    return { owner, shop };
  }

  // Derselbe Inhaber an einem zweiten Geraet: ein Restaurant hat genau einen Inhaber.
  async function onSecondDevice(owner: SessionFixture): Promise<SessionFixture> {
    const deviceId = await seedDevice(migrator, owner.tenantId, {
      kind: 'owner_phone',
      tokenHash: sha256Hex(freshToken()),
      revokedAt: null,
    });
    const sessionToken = freshToken();
    await seedSession(migrator, owner.tenantId, {
      userId: owner.userId,
      deviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: START,
      expiresAt: new Date(START.getTime() + 24 * 60 * 60 * 1000),
      endedAt: null,
      endReason: null,
    });
    return { ...owner, deviceId, sessionToken, cookie: `${SESSION_COOKIE}=${sessionToken}` };
  }

  async function orderStillThere(tenantId: string, orderId: string): Promise<boolean> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query('select 1 from orders where id = $1', [orderId]);
      return res.rowCount === 1;
    });
  }

  it('shows the owner everything stored for a number and for an order number', async () => {
    const { owner, shop } = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    const first = await createCustomerDataDelivery(shop, clock.deps, {
      phone,
      name: NAME,
      remember: 'yes',
      positionNote: 'ohne Oliven (erfunden)',
    });
    const second = await createCustomerDataDelivery(shop, clock.deps, { phone, name: NAME });
    const app = buildApp({ deps: clock.deps });
    try {
      const byPhone = await reportOf(app, owner, {
        by: 'phone',
        phone: phone.replace('+49 ', '0'),
      });
      expect(byPhone.customer).toMatchObject({ phone_display: phone, name: NAME });
      expect(byPhone.orders.map((order) => order.order_id).sort()).toEqual(
        [first.orderId, second.orderId].sort(),
      );
      expect(byPhone.orders.find((order) => order.order_id === first.orderId)).toMatchObject({
        order_number: first.orderNumber,
        order_type: 'delivery',
        contact_name: NAME,
        position_notes: ['ohne Oliven (erfunden)'],
      });

      const byNumber = await reportOf(app, owner, {
        by: 'order_number',
        order_number: `0${second.orderNumber}`,
      });
      expect(byNumber.customer).toBeNull();
      expect(byNumber.orders.map((order) => order.order_id)).toEqual([second.orderId]);
    } finally {
      await app.close();
    }
  });

  // Jeder Versuch hat seine eigene Transaktion: In der abgebrochenen ersten endete der zweite mit 500.
  it('answers 503 and erases nothing while the data stays locked, and erases afterwards', async () => {
    const { owner } = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    const opened = await withTenant(owner.tenantId, (tx) =>
      openCallbackTicket(
        tx,
        { conversation_ref: randomUUID(), reason: 'other', callback_phone: phone },
        clock.deps,
      ),
    );
    if (!opened.ok) throw new Error('Zettel abgelehnt');
    const lines: string[] = [];
    const app = buildApp({
      deps: clock.deps,
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
    });
    const request = { scope: 'all_by_phone', phone };
    try {
      const busy = await withTenant(owner.tenantId, async (tx) => {
        await tx.execute(
          sql`select 1 from callback_tickets where id = ${opened.ticket_id} for update`,
        );
        return erase(app, owner, request);
      });
      expect(busy.statusCode).toBe(503);
      expect(busy.headers['retry-after']).toBeDefined();
      expect(busy.json()).toEqual({ error: 'busy' });
      expect(lines.join('')).toContain('privacy.erase_busy');
      expect(lines.join('').replaceAll(' ', '')).not.toContain(phone.replaceAll(' ', ''));
      expect((await erase(app, owner, request)).json()).toMatchObject({ callback_tickets: 1 });
    } finally {
      await app.close();
    }
  }, 30_000);

  // Wer nur um einen Rueckruf bat, hat weder Bestellung noch Kundeneintrag.
  it('shows and erases a callback ticket that is the only trace of a number', async () => {
    const { owner } = await ownerShop();
    const { owner: other } = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    const opened = await withTenant(owner.tenantId, (tx) =>
      openCallbackTicket(
        tx,
        { conversation_ref: randomUUID(), reason: 'complaint', callback_phone: phone },
        clock.deps,
      ),
    );
    if (!opened.ok) throw new Error('Zettel abgelehnt');
    const app = buildApp({ deps: clock.deps });
    try {
      const lookup = { by: 'phone', phone };
      expect(await reportOf(app, other, lookup)).toEqual({ customer: null, orders: [] });
      const foreign = await erase(app, other, { scope: 'all_by_phone', phone });
      expect(foreign.statusCode).toBe(404);

      expect((await reportOf(app, owner, lookup)).callback_tickets).toEqual([
        expect.objectContaining({ ticket_id: opened.ticket_id, callback_phone: phone }),
      ]);
      const erased = await erase(app, owner, { scope: 'all_by_phone', phone });
      expect(erased.statusCode).toBe(200);
      expect(erased.json()).toEqual({
        ok: true,
        customer_entries: 0,
        orders: 0,
        callback_tickets: 1,
      });
      expect(await reportOf(app, owner, lookup)).toEqual({ customer: null, orders: [] });
    } finally {
      await app.close();
    }
  });

  it('lets only the owner in: annahme is 403 before the body is read, without a session 401', async () => {
    const { owner, shop } = await ownerShop();
    const annahme = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: owner.tenant,
      now: START,
    });
    const clock = movableClock(START);
    const phone = freshPhone();
    const order = await createCustomerDataDelivery(shop, clock.deps, { phone, name: NAME });
    const app = buildApp({ deps: clock.deps });
    try {
      for (const [url, payload] of [
        ['/api/privacy/search', { by: 'phone', phone }],
        ['/api/privacy/erase', { scope: 'order', order_id: order.orderId }],
        ['/api/privacy/erase', {}],
      ] as const) {
        const forbidden = await post(app, annahme, url, payload);
        expect(forbidden.statusCode, url).toBe(403);
        expect(forbidden.json()).toEqual({ error: 'forbidden' });
        const anonymous = await post(app, null, url, payload);
        expect(anonymous.statusCode, url).toBe(401);
      }
      expect((await reportOf(app, owner, { by: 'phone', phone })).orders).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('reads the term only from the body; invalid bodies are 400 with paths and codes, never values', async () => {
    const { owner } = await ownerShop();
    const app = buildApp({ deps: movableClock(START).deps });
    try {
      const viaQuery = await app.inject({
        method: 'POST',
        url: `/api/privacy/search?by=phone&phone=${encodeURIComponent('+49 30 23125 431')}`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(viaQuery.statusCode).toBe(400);
      expect(InvalidInputResponseSchema.parse(viaQuery.json()).error).toBe('invalid_input');

      const invalid = [
        await search(app, owner, {
          by: 'phone',
          phone: '+49 30 23125 431',
          tenant_id: randomUUID(),
        }),
        await search(app, owner, { by: 'order_number', order_number: '04a5' }),
        await search(app, owner, { by: 'name', name: NAME }),
        await erase(app, owner, {
          scope: 'all_by_phone',
          phone: '+49 30 23125 431',
          actor: 'system',
        }),
        await erase(app, owner, { scope: 'order', order_id: 'Testkundin' }),
        await erase(app, owner, {
          scope: 'expired_entry',
          customer_id: randomUUID(),
          expired_before: '2026-10-06T10:00:00.000Z',
        }),
        await erase(app, owner, {
          scope: 'expired_ticket',
          ticket_id: randomUUID(),
          resolved_before: '2026-10-06T10:00:00.000Z',
          opened_before: '2026-10-06T10:00:00.000Z',
        }),
      ];
      for (const res of invalid) {
        expect(res.statusCode).toBe(400);
        expect(searchableFor(res.body, '23125')).not.toContain('23125');
        expect(res.body).not.toContain('Testkundin');
      }
    } finally {
      await app.close();
    }
  });

  it('erases everything for a number: the search is empty afterwards, the receipt stays, a second erase is 404', async () => {
    const { owner, shop } = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    const first = await createCustomerDataDelivery(shop, clock.deps, {
      phone,
      name: NAME,
      remember: 'yes',
      positionNote: 'ohne Oliven (erfunden)',
    });
    const second = await createCustomerDataDelivery(shop, clock.deps, { phone, name: NAME });
    const app = buildApp({ deps: clock.deps });
    try {
      const res = await erase(app, owner, { scope: 'all_by_phone', phone });
      expect(res.statusCode).toBe(200);
      expect(EraseCustomerDataResponseSchema.parse(res.json())).toEqual({
        ok: true,
        customer_entries: 1,
        orders: 2,
      });
      expect(await reportOf(app, owner, { by: 'phone', phone })).toEqual({
        customer: null,
        orders: [],
      });
      expect(await orderStillThere(owner.tenantId, first.orderId)).toBe(true);
      expect(await orderStillThere(owner.tenantId, second.orderId)).toBe(true);

      const again = await erase(app, owner, { scope: 'all_by_phone', phone });
      expect(again.statusCode).toBe(404);
      expect(again.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('erases only the customer entry, or only the customer data of one order', async () => {
    const { owner, shop } = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    const first = await createCustomerDataDelivery(shop, clock.deps, {
      phone,
      name: NAME,
      remember: 'yes',
    });
    const second = await createCustomerDataDelivery(shop, clock.deps, { phone, name: NAME });
    const app = buildApp({ deps: clock.deps });
    try {
      const entry = await erase(app, owner, { scope: 'customer_entry', phone });
      expect(entry.statusCode).toBe(200);
      expect(entry.json()).toEqual({ ok: true, customer_entries: 1, orders: 0 });
      const afterEntry = await reportOf(app, owner, { by: 'phone', phone });
      expect(afterEntry.customer).toBeNull();
      expect(afterEntry.orders).toHaveLength(2);

      const one = await erase(app, owner, { scope: 'order', order_id: first.orderId });
      expect(one.statusCode).toBe(200);
      expect(one.json()).toEqual({ ok: true, customer_entries: 0, orders: 1 });
      const afterOrder = await reportOf(app, owner, { by: 'phone', phone });
      expect(afterOrder.orders.map((order) => order.order_id)).toEqual([second.orderId]);
    } finally {
      await app.close();
    }
  });

  it('refuses while an order is open: 409, nothing erased', async () => {
    const { owner, shop } = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    await createCustomerDataDelivery(shop, clock.deps, { phone, name: NAME, remember: 'yes' });
    const open = await createCustomerDataDelivery(shop, clock.deps, {
      phone,
      name: NAME,
      open: true,
    });
    const app = buildApp({ deps: clock.deps });
    try {
      for (const payload of [
        { scope: 'all_by_phone', phone },
        { scope: 'order', order_id: open.orderId },
      ]) {
        const res = await erase(app, owner, payload);
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual({ error: 'order_open' });
      }
      const report = await reportOf(app, owner, { by: 'phone', phone });
      expect(report.customer).not.toBeNull();
      expect(report.orders).toHaveLength(2);
    } finally {
      await app.close();
    }
  });

  it('keeps restaurants apart: another owner sees nothing of it and cannot erase it', async () => {
    const a = await ownerShop();
    const b = await ownerShop();
    const clock = movableClock(START);
    const phone = freshPhone();
    const ofA = await createCustomerDataDelivery(a.shop, clock.deps, {
      phone,
      name: NAME,
      remember: 'yes',
    });
    const app = buildApp({ deps: clock.deps });
    try {
      expect(await reportOf(app, b.owner, { by: 'phone', phone })).toEqual({
        customer: null,
        orders: [],
      });
      const byNumber = await reportOf(app, b.owner, {
        by: 'order_number',
        order_number: ofA.orderNumber,
      });
      expect(byNumber.orders.map((order) => order.order_id)).not.toContain(ofA.orderId);

      for (const payload of [
        { scope: 'order', order_id: ofA.orderId },
        { scope: 'all_by_phone', phone },
        { scope: 'customer_entry', phone },
      ]) {
        const res = await erase(app, b.owner, payload);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
      }
      const report = await reportOf(app, a.owner, { by: 'phone', phone });
      expect(report.customer).not.toBeNull();
      expect(report.orders).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('allows 10 requests per minute and device across search and erase, counting invalid ones; the window frees it', async () => {
    const { owner } = await ownerShop();
    const clock = movableClock(START);
    const app = buildApp({ deps: clock.deps });
    try {
      const phone = freshPhone();
      expect((await search(app, owner, {})).statusCode).toBe(400);
      expect((await erase(app, owner, { scope: 'all_by_phone', phone })).statusCode).toBe(404);
      for (let i = 2; i < DEFAULT_LIMIT; i += 1) {
        expect((await search(app, owner, { by: 'phone', phone })).statusCode).toBe(200);
      }
      for (const res of [
        await search(app, owner, { by: 'phone', phone }),
        await erase(app, owner, { scope: 'all_by_phone', phone }),
      ]) {
        expect(res.statusCode).toBe(429);
        expect(res.json()).toEqual({ error: 'too_many_requests' });
        expect(res.headers['retry-after']).toBeDefined();
      }
      clock.advance(WINDOW_MS);
      expect((await search(app, owner, { by: 'phone', phone })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('keeps its budget apart from the remembered-customer search and caps the tenant across devices', async () => {
    const { owner } = await ownerShop();
    const second = await onSecondDevice(owner);
    const other = await ownerShop();
    const app = buildApp({
      deps: movableClock(START).deps,
      privacyThrottle: {
        limit: 2,
        tenantLimit: 3,
        windowMs: WINDOW_MS,
        maxKeys: 1_000,
        globalLimit: 1_000,
      },
    });
    try {
      const phone = freshPhone();
      expect((await search(app, owner, { by: 'phone', phone })).statusCode).toBe(200);
      expect((await search(app, owner, { by: 'phone', phone })).statusCode).toBe(200);
      expect((await search(app, owner, { by: 'phone', phone })).statusCode).toBe(429);
      // Die Suche der Annahme nach gemerkten Kunden hat ihr eigenes Budget.
      const remembered = await post(app, owner, '/api/customers/search', { phone });
      expect(remembered.statusCode).toBe(200);
      // Ein zweites Geraet desselben Restaurants: noch einmal, dann ist das Restaurant gedeckelt.
      expect((await search(app, second, { by: 'phone', phone })).statusCode).toBe(200);
      expect((await search(app, second, { by: 'phone', phone })).statusCode).toBe(429);
      // Ein anderes Restaurant sucht weiter.
      expect((await search(app, other.owner, { by: 'phone', phone })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('writes neither number nor name into the log lines', async () => {
    const { owner, shop } = await ownerShop();
    const clock = movableClock(START);
    const phone = `+49 30 ${DIGITS.slice(0, 5)} ${DIGITS.slice(5)}`;
    const order = await createCustomerDataDelivery(shop, clock.deps, {
      phone,
      name: NAME,
      remember: 'yes',
      positionNote: 'Notiz Auskunft (erfunden)',
    });
    const lines: string[] = [];
    const app = buildApp({
      deps: clock.deps,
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
      expect((await search(app, owner, { by: 'phone', phone })).statusCode).toBe(200);
      expect(
        (await search(app, owner, { by: 'order_number', order_number: order.orderNumber }))
          .statusCode,
      ).toBe(200);
      expect((await search(app, owner, { by: 'phone', phone: `${phone} x` })).statusCode).toBe(200);
      expect((await erase(app, owner, { scope: 'all_by_phone', phone })).statusCode).toBe(200);
      expect((await erase(app, owner, { scope: 'all_by_phone', phone })).statusCode).toBe(404);
      expect(lines.length).toBeGreaterThan(0);
      const logged = lines
        .map((line) => {
          // Zeitstempel und Dauer sind Zufallsziffern und koennten eine Ziffernfolge zufaellig treffen.
          const parsed: unknown = JSON.parse(line);
          if (typeof parsed !== 'object' || parsed === null) return line;
          const rest = Object.entries(parsed).filter(
            ([key]) => key !== 'time' && key !== 'responseTime',
          );
          return JSON.stringify(rest);
        })
        .join('\n');
      for (const secret of [DIGITS, '23125', 'Testkundin', 'Auskunftsweg', 'Notiz Auskunft']) {
        expect(logged).not.toContain(secret);
      }
    } finally {
      await app.close();
    }
  });
});
