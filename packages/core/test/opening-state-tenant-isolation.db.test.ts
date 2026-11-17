import { createOrder, previewOrder, quoteOrder } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedClosure,
  seedOpeningHours,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';

// Mandantentrennung der Oeffnungszeit (Skill fluvo-multi-tenant): Zeiten und Ausnahmen eines Tenants
// schlagen nie auf einen anderen durch. Beide Aufrufe zum selben Zeitpunkt, mit der Laufzeitrolle
// (`withTenant`, RLS auf `opening_hours` und `closures`): A hat offen, B nicht.

const TZ = 'Europe/Berlin';
// Dienstag 2026-10-06, 23:00 Ortszeit: Die Vorlage oeffnet dienstags 11:00–22:00, also bei B zu.
const AT = new Date('2026-10-06T21:00:00.000Z');
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000085';

describe('opening state — tenant isolation', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'A');
    b = await seedQuoteFixture(migrator, 'B');
    // A zusaetzlich bis Mitternacht offen und am Mittwoch ohne Fenster.
    await seedOpeningHours(migrator, a.tenantId, {
      weekday: 2,
      openTime: '22:00',
      closeTime: '23:30',
    });
    // B oeffnet am Donnerstag frueh; am Mittwoch hat B zu. Die Mittwochs-Sperre von A gilt fuer B nicht,
    // eine eigene Sperre von B gilt fuer A nicht.
    await seedOpeningHours(migrator, b.tenantId, {
      weekday: 4,
      openTime: '09:00',
      closeTime: '10:00',
    });
    await seedClosure(migrator, b.tenantId, {
      kind: 'ruhetag',
      dateFrom: '2026-10-06',
      dateTo: '2026-10-06',
    });
    await seedClosure(migrator, a.tenantId, {
      kind: 'ruhetag',
      dateFrom: '2026-10-08',
      dateTo: '2026-10-08',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const items = (f: QuoteFixture) => [
    { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
  ];

  function create(f: QuoteFixture) {
    return withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ACTOR,
          idempotency_key: `two-tenant-${randomUUID()}`,
          items: items(f),
        },
        fixedDeps(AT),
      ),
    );
  }

  it('the same call at the same moment: A accepts, B answers closed', async () => {
    expect(await create(a)).toMatchObject({ ok: true });
    expect(await create(b)).toEqual({ ok: false, error: 'closed' });
  });

  it('names the opening of the own tenant, never that of the other one', async () => {
    const forA = await withTenant(a.tenantId, (tx) =>
      previewOrder(tx, { order_type: 'pickup', items: items(a) }, AT),
    );
    const forB = await withTenant(b.tenantId, (tx) =>
      previewOrder(tx, { order_type: 'pickup', items: items(b) }, AT),
    );

    expect(forA.quote).toMatchObject({ open: true });
    expect(forA.verdict).toEqual({ ok: true });
    expect(forA.quote).not.toHaveProperty('reopens_at');

    // Donnerstag 2026-10-08, 09:00 Ortszeit, das Fenster nur von B.
    expect(forB.quote).toMatchObject({ open: false, reopens_at: '2026-10-08T07:00:00.000Z' });
    expect(forB.verdict).toEqual({ ok: false, error: 'closed' });
  });

  it('the opening hours of B do not open A when A is closed', async () => {
    // Donnerstag 09:30: Nur B hat ein Fenster; A ist zu, dazu mit eigener Sperre.
    const thursday = new Date('2026-10-08T07:30:00.000Z');
    const forA = await withTenant(a.tenantId, (tx) =>
      quoteOrder(tx, { order_type: 'pickup', items: items(a) }, TZ, thursday, '04:00'),
    );
    const forB = await withTenant(b.tenantId, (tx) =>
      quoteOrder(tx, { order_type: 'pickup', items: items(b) }, TZ, thursday, '04:00'),
    );
    expect(forA).toMatchObject({ open: false, reopens_at: '2026-10-13T09:00:00.000Z' });
    expect(forB).toMatchObject({ open: true });
  });

  it('reads no opening hours without a tenant context and fails loudly instead', async () => {
    await expect(
      withTenant(a.tenantId, async (tx) => {
        await tx.execute(sql`select set_config('app.tenant_id', '', true)`);
        return quoteOrder(tx, { order_type: 'pickup', items: items(a) }, TZ, AT, '04:00');
      }),
    ).rejects.toMatchObject({ cause: { code: '22P02' } });
  });
});
