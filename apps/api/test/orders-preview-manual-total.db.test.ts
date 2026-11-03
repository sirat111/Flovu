import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { CreateOrderResultSchema, OrderPreviewResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import {
  clockAt,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// `POST /api/orders/preview` mit `manual_total_cents` (ADR 0048 §7): Die Annahme und der Inhaber sehen
// vor dem Anlegen vom Server, was berechnet und was gesetzt ist. Die Rechnung nennt die berechnete
// Summe `computed_total_cents`; `manual_total` traegt zahlbaren und berechneten Betrag oder `null`.
// Ein gesetzter Preis ueber der Summengrenze ist eine Ablehnung im Urteil (200), kein Fehler. Ein
// ungueltiger Betrag ist 400. Akteur und Tenant kommen nur aus der Sitzung; nichts wird geschrieben.

const LIMIT_CENTS = 1_000_000;

describe('POST /api/orders/preview — a manually set total', () => {
  let migrator: DbClient;
  // Nachlesen nur mit der Laufzeitrolle, damit RLS greift; gesaet wird als Eigentuemer.
  let reader: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;
  let ownerOfA: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedPreviewFixture(migrator, 'Vorschau Preis A', TUESDAY_NOON_BERLIN);
    b = await seedPreviewFixture(migrator, 'Vorschau Preis B', TUESDAY_NOON_BERLIN);
    ownerOfA = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: a.session.tenant,
      now: TUESDAY_NOON_BERLIN,
    });
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Eine Pizza zu 1200 Cent.
  function pickup(f: PreviewFixture, manualTotalCents?: unknown): Record<string, unknown> {
    return {
      order_type: 'pickup',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
      ...(manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents }),
    };
  }

  // Zwei Pizzen (2400 Cent) in die Zone Mitte, Gebuehr 250 → berechnet 2650.
  function delivery(f: PreviewFixture, manualTotalCents?: number): Record<string, unknown> {
    return {
      order_type: 'delivery',
      items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
      delivery_address: { postal_code: PREVIEW_POSTAL.centre },
      ...(manualTotalCents === undefined ? {} : { manual_total_cents: manualTotalCents }),
    };
  }

  async function preview(
    cookie: string,
    payload: Record<string, unknown>,
  ): Promise<{ readonly statusCode: number; readonly json: unknown; readonly body: string }> {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie },
        payload,
      });
      return { statusCode: res.statusCode, json: res.json(), body: res.body };
    } finally {
      await app.close();
    }
  }

  it('without a set total: manual_total null, the charge names the computed total', async () => {
    const res = await preview(a.session.cookie, pickup(a));
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({
      quote: { charge: { kind: 'collect', computed_total_cents: 1200 } },
      verdict: { ok: true },
      manual_total: null,
    });
    expect(res.json).not.toHaveProperty(['quote', 'charge', 'total_cents']);
    expect(OrderPreviewResponseSchema.safeParse(res.json).success).toBe(true);
  });

  it('reception: a delivery with a set total shows the payable and the computed total', async () => {
    const before = await writeState(migrator, a.tenantId);
    const res = await preview(a.session.cookie, delivery(a, 2000));
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({
      quote: { charge: { kind: 'delivery', computed_total_cents: 2650 } },
      verdict: { ok: true },
      manual_total: { total_cents: 2000, computed_total_cents: 2650 },
    });
    expect(OrderPreviewResponseSchema.safeParse(res.json).success).toBe(true);
    expect(await writeState(migrator, a.tenantId)).toEqual(before);
  });

  it('owner: the same manual total', async () => {
    const res = await preview(ownerOfA.cookie, pickup(a, 1000));
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({
      verdict: { ok: true },
      manual_total: { total_cents: 1000, computed_total_cents: 1200 },
    });
  });

  it('a set total equal to the computed total: manual_total null', async () => {
    const res = await preview(a.session.cookie, pickup(a, 1200));
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({ verdict: { ok: true }, manual_total: null });
  });

  it('a set total above the limit: 200 with the rejection in the verdict, nothing written', async () => {
    const before = await writeState(migrator, a.tenantId);
    const res = await preview(a.session.cookie, pickup(a, LIMIT_CENTS + 1));
    expect(res.statusCode).toBe(200);
    expect(res.json).toMatchObject({
      verdict: { ok: false, error: 'manual_total_exceeds_limit' },
      manual_total: null,
    });
    expect(OrderPreviewResponseSchema.safeParse(res.json).success).toBe(true);
    expect(await writeState(migrator, a.tenantId)).toEqual(before);
  });

  it.each([
    ['a negative amount', -1],
    ['fractional cents', 12.5],
    ['a euro string', '12,50'],
  ])('%s is 400 invalid_input', async (_name, value) => {
    const res = await preview(a.session.cookie, pickup(a, value));
    expect(res.statusCode).toBe(400);
    expect(res.json).toMatchObject({ error: 'invalid_input' });
  });

  it('still rejects an actor from the body next to a set total', async () => {
    const res = await preview(a.session.cookie, { ...pickup(a, 1000), actor: 'voice' });
    expect(res.statusCode).toBe(400);
  });

  it('the preview shows what POST /api/orders then stores', async () => {
    const shown = await preview(a.session.cookie, delivery(a, 2000));
    const parsed = OrderPreviewResponseSchema.parse(shown.json);

    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: a.session.cookie },
        payload: {
          ...delivery(a, 2000),
          idempotency_key: `preview-manual-${randomUUID()}`,
          delivery_address: {
            street: 'Erfundene Gasse',
            house_number: '3',
            postal_code: PREVIEW_POSTAL.centre,
          },
        },
      });
      expect(created.statusCode).toBe(201);
      const result = CreateOrderResultSchema.parse(created.json());
      if (!result.ok) throw new Error('test: order expected to be created');
      const stored = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ total_cents: number; computed: number }>(
          `select total_cents::int as total_cents,
                  (subtotal_cents + coalesce(delivery_fee_cents, 0))::int as computed
             from orders where id = $1`,
          [result.order_id],
        );
        return res.rows[0];
      });
      expect(parsed).toMatchObject({
        manual_total: { total_cents: stored?.total_cents, computed_total_cents: stored?.computed },
      });
    } finally {
      await app.close();
    }
  });

  describe('two tenants', () => {
    it('B with the items of A: not_found, no manual total, nothing of A in the answer', async () => {
      const aBefore = await writeState(migrator, a.tenantId);
      const bBefore = await writeState(migrator, b.tenantId);
      const res = await preview(b.session.cookie, pickup(a, 1000));
      expect(res.statusCode).toBe(200);
      expect(res.json).toMatchObject({
        quote: { goods: { ok: false, error: 'not_found' }, charge: null },
        verdict: { ok: false, error: 'not_found' },
        manual_total: null,
      });
      expect(res.body).not.toContain(a.tenantId);
      expect(await writeState(migrator, a.tenantId)).toEqual(aBefore);
      expect(await writeState(migrator, b.tenantId)).toEqual(bBefore);
    });

    it('B with its own items gets its own manual total', async () => {
      const res = await preview(b.session.cookie, pickup(b, 900));
      expect(res.statusCode).toBe(200);
      expect(res.json).toMatchObject({
        verdict: { ok: true },
        manual_total: { total_cents: 900, computed_total_cents: 1200 },
      });
    });
  });
});
