import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { OrderHistoryResponseSchema } from '@fluvo/schemas';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// Lese-Route des Verlaufs (hinter der Sitzung):
//   GET /api/orders/:id/history → 200 OrderHistoryResponse { entries[] }
// Akteur nur als Art, nie mit ID; kein Payload, kein Freitext. Fremd, unbekannt und ungueltig geben
// dasselbe 404 (kein Orakel). Ohne Sitzung 401. Zwei-Tenant auf Routenebene.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const AT = '2026-10-06T08:00:00.000Z';
const NOTE = 'Kunde war sauer (erfunden)';
const PHONE = '+49 30 23125 074';
const NAME = 'Testkunde Verlauf (erfunden)';

describe('GET /api/orders/:id/history', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Stornierte Mitnahme-Bestellung mit Anlage (KI), Quittung und Storno (Mitarbeiter, mit Notiz).
  async function insertCancelledOrder(tenantId: string, staffActor: string): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, '0419', 'pickup', 'cancelled', '2026-10-06'::date, 'voice', 2340, 2340,
                 $3::timestamptz)`,
        [id, tenantId, AT],
      );
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, contact_phone, end_reason_note)
         values ($1, $2, $3, $4, $5)`,
        [id, tenantId, NAME, PHONE, NOTE],
      );
      const events: ReadonlyArray<readonly [number, string, string, Record<string, unknown>]> = [
        [1, 'order.created', 'voice', { channel: 'voice', total_cents: 2340 }],
        [2, 'order.acknowledged', staffActor, {}],
        [
          3,
          'order.cancelled',
          staffActor,
          { from: 'received', to: 'cancelled', reason_code: 'sonstiges' },
        ],
      ];
      for (const [seq, type, actor, payload] of events) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
          [tenantId, seq, id, type, JSON.stringify(payload), actor, AT],
        );
      }
    });
    return id;
  }

  function signedIn(role: 'owner' | 'annahme' = 'annahme') {
    return seedSignedInSession(migrator, { role, now: FIXED_NOW });
  }

  it('returns the history of an own order and matches the schema', async () => {
    const s = await signedIn();
    const order = await insertCancelledOrder(s.tenantId, s.actor);
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${order}/history`,
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = OrderHistoryResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data.entries).toEqual([
        {
          type: 'order.created',
          occurred_at: AT,
          actor_kind: 'voice',
          reason_code: null,
          channel: 'voice',
          manual_total: false,
        },
        { type: 'order.acknowledged', occurred_at: AT, actor_kind: 'staff', reason_code: null },
        { type: 'order.cancelled', occurred_at: AT, actor_kind: 'staff', reason_code: 'sonstiges' },
      ]);
    } finally {
      await app.close();
    }
  });

  it('the owner reads the same history', async () => {
    const s = await signedIn('owner');
    const order = await insertCancelledOrder(s.tenantId, s.actor);
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${order}/history`,
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(OrderHistoryResponseSchema.parse(res.json()).entries).toHaveLength(3);
    } finally {
      await app.close();
    }
  });

  it('the answer carries no actor id, no payload, no note and no customer data', async () => {
    const s = await signedIn();
    const order = await insertCancelledOrder(s.tenantId, s.actor);
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${order}/history`,
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      // Positivkontrolle: die Eintraege sind da, die Antwort ist also nicht nur leer.
      expect(OrderHistoryResponseSchema.parse(res.json()).entries).toHaveLength(3);
      for (const forbidden of [
        s.userId,
        s.deviceId,
        '"actor"',
        'user:',
        'payload',
        'end_reason_note',
        NOTE,
        NAME,
        '23125',
        'total_cents',
        '2340',
      ]) {
        expect(res.body, `Antwort enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    } finally {
      await app.close();
    }
  });

  it('without a valid session the route answers 401', async () => {
    const s = await signedIn();
    const order = await insertCancelledOrder(s.tenantId, s.actor);
    const app = buildApp({ deps });
    try {
      for (const cookie of [undefined, unknownSessionCookie()]) {
        const headers = cookie === undefined ? {} : { cookie };
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${order}/history`,
          headers,
        });
        expect(res.statusCode).toBe(401);
        expect(res.body).not.toContain('order.created');
      }
      // Positivkontrolle: mit Sitzung liefert die Route den Verlauf.
      const withSession = await app.inject({
        method: 'GET',
        url: `/api/orders/${order}/history`,
        headers: { cookie: s.cookie },
      });
      expect(withSession.statusCode).toBe(200);
      expect(OrderHistoryResponseSchema.parse(withSession.json()).entries).toHaveLength(3);
    } finally {
      await app.close();
    }
  });

  it('foreign, unknown and malformed ids give the identical 404', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const bOrder = await insertCancelledOrder(b.tenantId, b.actor);
    const aOrder = await insertCancelledOrder(a.tenantId, a.actor);
    const app = buildApp({ deps });
    try {
      // Positivkontrolle: die Route gibt es, die eigene Bestellung ist lesbar — das 404 unten kommt also
      // aus der Route, nicht aus dem allgemeinen 404 fuer unbekannte Pfade.
      const own = await app.inject({
        method: 'GET',
        url: `/api/orders/${aOrder}/history`,
        headers: { cookie: a.cookie },
      });
      expect(own.statusCode).toBe(200);

      const bodies: string[] = [];
      for (const id of [bOrder, randomUUID(), 'not-a-uuid', '0419']) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/orders/${id}/history`,
          headers: { cookie: a.cookie },
        });
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
        expect(res.body).not.toContain(id);
        bodies.push(res.body);
      }
      expect(new Set(bodies).size).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: session A never reads the history of B; B reads its own', async () => {
    const a = await signedIn();
    const b = await signedIn();
    const aOrder = await insertCancelledOrder(a.tenantId, a.actor);
    const bOrder = await insertCancelledOrder(b.tenantId, b.actor);
    const app = buildApp({ deps });
    try {
      const aForeign = await app.inject({
        method: 'GET',
        url: `/api/orders/${bOrder}/history`,
        headers: { cookie: a.cookie },
      });
      expect(aForeign.statusCode).toBe(404);

      // Positivkontrolle unter A und Gegenprobe unter B.
      const aOwn = await app.inject({
        method: 'GET',
        url: `/api/orders/${aOrder}/history`,
        headers: { cookie: a.cookie },
      });
      expect(aOwn.statusCode).toBe(200);
      expect(OrderHistoryResponseSchema.parse(aOwn.json()).entries).toHaveLength(3);

      const bOwn = await app.inject({
        method: 'GET',
        url: `/api/orders/${bOrder}/history`,
        headers: { cookie: b.cookie },
      });
      expect(bOwn.statusCode).toBe(200);
      expect(OrderHistoryResponseSchema.parse(bOwn.json()).entries).toHaveLength(3);
      const bForeign = await app.inject({
        method: 'GET',
        url: `/api/orders/${aOrder}/history`,
        headers: { cookie: b.cookie },
      });
      expect(bForeign.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('an entry that violates the history form is omitted, counted and logged once without values', async () => {
    const s = await signedIn();
    const id = randomUUID();
    await runAsTenant(migrator, s.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, 'H-1', 'pickup', 'cancelled', '2026-10-06'::date, 'voice', 2340, 2340,
                 $3::timestamptz)`,
        [id, s.tenantId, AT],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.created', '{"channel":"voice"}'::jsonb, 'voice', $3::timestamptz),
                ($1, 2, $2, 'order.cancelled', $4::jsonb, $5, $3::timestamptz)`,
        [
          s.tenantId,
          id,
          AT,
          JSON.stringify({ from: 'received', to: 'cancelled', end_reason_note: NOTE }),
          s.actor,
        ],
      );
    });
    const lines: string[] = [];
    const app = buildApp({
      deps,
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
          url: `/api/orders/${id}/history`,
          headers: { cookie: s.cookie },
        });
        expect(res.statusCode).toBe(200);
        expect(OrderHistoryResponseSchema.parse(res.json())).toEqual({
          entries: [
            {
              type: 'order.created',
              occurred_at: AT,
              actor_kind: 'voice',
              reason_code: null,
              channel: 'voice',
              manual_total: false,
            },
          ],
          omitted: 1,
        });
      }
    } finally {
      await app.close();
    }
    const warnings = lines.filter((line) => line.includes('order history: entry skipped'));
    expect(warnings).toHaveLength(1);
    const warning = warnings[0] ?? '';
    expect(warning).toContain(id);
    expect(warning).toContain('"seq":2');
    expect(warning).toContain('"type":"order.cancelled"');
    expect(warning).toContain('"path":"reason_code"');
    expect(warning).toContain('"code":"invalid_value"');
    for (const forbidden of [NOTE, s.userId, s.actor, '"message"', '"input"']) {
      expect(lines.join('\n'), `Log enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
  });
});
