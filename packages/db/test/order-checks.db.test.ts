import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// CHECK-Invarianten der Bestell-Tabellen: Geld ist Ganzzahl in Cent und nie negativ,
// Fassungs-/Positionszaehler sind positiv — am DB-Boden, nicht nur im Kern (23514 = check_violation).
// Gesaet wird als Eigentuemer (`fluvo_migrator`) unter Tenant-Kontext (FORCE RLS bleibt aktiv).
// Erfundene, erkennbar unechte Testdaten.

// pg liefert Fehler untypisiert; gelesen werden nur SQLSTATE und der Name der verletzten Bedingung,
// beide ohne Cast eingeengt.
function pgErrorFields(e: unknown): { readonly code?: string; readonly constraint?: string } {
  if (typeof e !== 'object' || e === null) return {};
  return {
    ...('code' in e && typeof e.code === 'string' ? { code: e.code } : {}),
    ...('constraint' in e && typeof e.constraint === 'string' ? { constraint: e.constraint } : {}),
  };
}

async function insertErrorCode(
  migrator: Client,
  tenantId: string,
  run: () => Promise<unknown>,
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, run).then(
    () => undefined,
    (e: unknown) => pgErrorFields(e).code,
  );
}

// Code und Name der verletzten Bedingung, damit die Ablehnung genau diese Bedingung ist. Verletzt eine
// Zeile mehrere CHECKs, meldet PostgreSQL die erste nach Namen; die Faelle sind so gewaehlt, dass die
// gemeinte Bedingung entweder allein oder als erste verletzt ist.
async function violation(
  migrator: Client,
  tenantId: string,
  run: () => Promise<unknown>,
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, run).then(
    () => undefined,
    (e: unknown) => {
      const error = pgErrorFields(e);
      return `${error.code ?? '?'}:${error.constraint ?? '?'}`;
    },
  );
}

describe('order tables reject negative money and non-positive counters (CHECK 23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Pruef (erfunden)' });
    // Eine gueltige Bestellung als Anker fuer die order_items-Faelle (zusammengesetzter FK).
    orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 795, 795, now())`,
        [orderId, tenant.id, `anker-${randomUUID()}`],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Mit 1 Cent Gebuehr bleibt `total = subtotal + fee` erfuellt: nur der Warenwert-CHECK greift.
  it('orders.subtotal_cents = -1 is rejected', async () => {
    const result = await violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, delivery_fee_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', -1, 1, 0, now())`,
        [randomUUID(), tenant.id, `neg-sub-${randomUUID()}`],
      ),
    );
    expect(result).toBe('23514:orders_subtotal_cents_ck');
  });

  // Ein negativer Gesamtbetrag verletzt zwangslaeufig noch eine zweite Bedingung (Summe oder gesetzter
  // Preis); `orders_total_cents_ck` ist nach Namen die erste und wird gemeldet.
  it('orders.total_cents = -1 is rejected', async () => {
    const result = await violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 0, -1, now())`,
        [randomUUID(), tenant.id, `neg-tot-${randomUUID()}`],
      ),
    );
    expect(result).toBe('23514:orders_total_cents_ck');
  });

  it('orders.current_revision = 0 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 0, '2026-10-06', 'manual', 0, 0, now())`,
        [randomUUID(), tenant.id, `rev0-${randomUUID()}`],
      ),
    );
    expect(code).toBe('23514');
  });

  it('order_items.unit_price_cents = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_items
           (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
            quantity, unit_price_cents, tax_rate, line_total_cents)
         values ($1, $2, $3, 1, 1, 'Pizza (erfunden)', 1, -1, 'standard', 0)`,
        [randomUUID(), tenant.id, orderId],
      ),
    );
    expect(code).toBe('23514');
  });

  it('order_items.line_total_cents = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_items
           (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
            quantity, unit_price_cents, tax_rate, line_total_cents)
         values ($1, $2, $3, 1, 2, 'Pizza (erfunden)', 1, 0, 'standard', -1)`,
        [randomUUID(), tenant.id, orderId],
      ),
    );
    expect(code).toBe('23514');
  });

  it('order_items.revision = 0 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_items
           (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
            quantity, unit_price_cents, tax_rate, line_total_cents)
         values ($1, $2, $3, 0, 3, 'Pizza (erfunden)', 1, 0, 'standard', 0)`,
        [randomUUID(), tenant.id, orderId],
      ),
    );
    expect(code).toBe('23514');
  });

  it('order_items.position_no = 0 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_items
           (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
            quantity, unit_price_cents, tax_rate, line_total_cents)
         values ($1, $2, $3, 1, 0, 'Pizza (erfunden)', 1, 0, 'standard', 0)`,
        [randomUUID(), tenant.id, orderId],
      ),
    );
    expect(code).toBe('23514');
  });
});

// Gesamtpreis von Hand (ADR 0046): `total_cents` ist der zahlbare Betrag, `manual_total_cents` der
// gesetzte. Ist er gesetzt, muss er nicht negativ sein und genau dem zahlbaren Betrag entsprechen —
// an Kopf und Fassung, am DB-Boden, nicht nur im Kern.
describe('manual_total_cents is non-negative and equals the payable total (CHECK 23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;
  let nextRevision = 1;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Preis Pruef (erfunden)' });
    orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 1200, 1200, now())`,
        [orderId, tenant.id, `anker-preis-${randomUUID()}`],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function insertOrder(totalCents: number, manualTotalCents: number | null) {
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, manual_total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 1200, $4, $5, now())`,
        [randomUUID(), tenant.id, `preis-${randomUUID()}`, totalCents, manualTotalCents],
      ),
    );
  }

  function insertRevision(totalCents: number, manualTotalCents: number | null) {
    const revision = nextRevision;
    nextRevision += 1;
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_revisions
           (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
            total_cents, manual_total_cents, delivery_zone_id, created_by, created_at)
         values ($1, $2, $3, $4, 'pickup', 1200, null, $5, $6, null,
                 'user:0a11ce00-0000-4000-8000-000000000079', now())`,
        [randomUUID(), tenant.id, orderId, revision, totalCents, manualTotalCents],
      ),
    );
  }

  it('orders: a set total equal to the payable total is accepted', async () => {
    expect(await insertOrder(1000, 1000)).toBeUndefined();
  });

  it('orders: a set total of 0 is accepted', async () => {
    expect(await insertOrder(0, 0)).toBeUndefined();
  });

  it('orders: no set total is accepted', async () => {
    expect(await insertOrder(1200, null)).toBeUndefined();
  });

  it('orders.manual_total_cents = -1 is rejected', async () => {
    // Zugleich ungleich dem zahlbaren Betrag; nach Namen meldet PostgreSQL den Vorzeichen-CHECK.
    expect(await insertOrder(0, -1)).toBe('23514:orders_manual_total_cents_ck');
  });

  it('orders: a set total other than the payable total is rejected', async () => {
    expect(await insertOrder(1200, 1000)).toBe('23514:orders_manual_total_payable_ck');
  });

  it('order_revisions: a set total equal to the payable total is accepted', async () => {
    expect(await insertRevision(1000, 1000)).toBeUndefined();
  });

  it('order_revisions: no set total is accepted', async () => {
    expect(await insertRevision(1200, null)).toBeUndefined();
  });

  it('order_revisions.manual_total_cents = -1 is rejected', async () => {
    // Zugleich ungleich dem zahlbaren Betrag; nach Namen meldet PostgreSQL den Vorzeichen-CHECK.
    expect(await insertRevision(0, -1)).toBe('23514:order_revisions_manual_total_cents_ck');
  });

  it('order_revisions: a set total other than the payable total is rejected', async () => {
    expect(await insertRevision(1200, 1000)).toBe('23514:order_revisions_manual_total_payable_ck');
  });
});

// Ohne gesetzten Preis ist der zahlbare Betrag genau die berechnete Summe: Warenwert plus
// Liefergebuehr (ADR 0046). So kann keine Bestellung einen abweichenden Betrag tragen, ohne dass der
// gesetzte Preis daneben steht — an Kopf und Fassung.
describe('without a set total the payable total equals subtotal plus fee (CHECK 23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;
  let nextRevision = 1;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Summen Pruef (erfunden)' });
    orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 1200, 1200, now())`,
        [orderId, tenant.id, `anker-summe-${randomUUID()}`],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function insertOrder(subtotal: number, fee: number | null, total: number) {
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, delivery_fee_cents, total_cents, created_at)
         values ($1, $2, $3, 'delivery', 'received', 1, '2026-10-06', 'manual', $4, $5, $6, now())`,
        [randomUUID(), tenant.id, `summe-${randomUUID()}`, subtotal, fee, total],
      ),
    );
  }

  function insertRevision(subtotal: number, fee: number | null, total: number) {
    const revision = nextRevision;
    nextRevision += 1;
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_revisions
           (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
            total_cents, delivery_zone_id, created_by, created_at)
         values ($1, $2, $3, $4, 'delivery', $5, $6, $7, null,
                 'user:0a11ce00-0000-4000-8000-000000000079', now())`,
        [randomUUID(), tenant.id, orderId, revision, subtotal, fee, total],
      ),
    );
  }

  it('orders: subtotal plus fee is accepted', async () => {
    expect(await insertOrder(2400, 250, 2650)).toBeUndefined();
  });

  it('orders: a total other than subtotal plus fee without a set total is rejected', async () => {
    expect(await insertOrder(1500, null, 1750)).toBe('23514:orders_total_cents_computed_ck');
  });

  it('order_revisions: subtotal plus fee is accepted', async () => {
    expect(await insertRevision(2400, 250, 2650)).toBeUndefined();
  });

  it('order_revisions: a total other than subtotal plus fee without a set total is rejected', async () => {
    expect(await insertRevision(1500, null, 1750)).toBe(
      '23514:order_revisions_total_cents_computed_ck',
    );
  });
});

// Ein gesetzter Preis gleich der berechneten Summe ist keine Ausnahme (ADR 0048): der Kern schreibt ihn
// nie, und die Leseform lehnt ihn ab. Die DB laesst ihn darum gar nicht erst zu — an Kopf und Fassung,
// mit und ohne Liefergebuehr (Migration 0018).
describe('a set total never equals subtotal plus fee (CHECK 23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;
  let nextRevision = 1;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Preis Gleich Pruef (erfunden)' });
    orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 1200, 1200, now())`,
        [orderId, tenant.id, `anker-gleich-${randomUUID()}`],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Zahlbarer Betrag = gesetzter Betrag, damit nur die neue Bedingung entscheidet.
  function insertOrder(subtotal: number, fee: number | null, manual: number) {
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision, business_date,
            channel, subtotal_cents, delivery_fee_cents, total_cents, manual_total_cents, created_at)
         values ($1, $2, $3, $4, 'received', 1, '2026-10-06', 'manual', $5, $6, $7, $7, now())`,
        [
          randomUUID(),
          tenant.id,
          `gleich-${randomUUID()}`,
          fee === null ? 'pickup' : 'delivery',
          subtotal,
          fee,
          manual,
        ],
      ),
    );
  }

  function insertRevision(subtotal: number, fee: number | null, manual: number) {
    const revision = nextRevision;
    nextRevision += 1;
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_revisions
           (id, tenant_id, order_id, revision, order_type, subtotal_cents, delivery_fee_cents,
            total_cents, manual_total_cents, delivery_zone_id, created_by, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8, null,
                 'user:0a11ce00-0000-4000-8000-000000000079', now())`,
        [
          randomUUID(),
          tenant.id,
          orderId,
          revision,
          fee === null ? 'pickup' : 'delivery',
          subtotal,
          fee,
          manual,
        ],
      ),
    );
  }

  it('orders: a set total other than subtotal plus fee is accepted', async () => {
    expect(await insertOrder(2400, 250, 2000)).toBeUndefined();
    expect(await insertOrder(1200, null, 0)).toBeUndefined();
  });

  it('orders: a set total equal to subtotal plus fee is rejected', async () => {
    expect(await insertOrder(2400, 250, 2650)).toBe('23514:orders_manual_total_differs_ck');
  });

  it('orders: a set total equal to the subtotal without a fee is rejected', async () => {
    expect(await insertOrder(1200, null, 1200)).toBe('23514:orders_manual_total_differs_ck');
  });

  it('order_revisions: a set total other than subtotal plus fee is accepted', async () => {
    expect(await insertRevision(2400, 250, 2000)).toBeUndefined();
  });

  it('order_revisions: a set total equal to subtotal plus fee is rejected', async () => {
    expect(await insertRevision(2400, 250, 2650)).toBe(
      '23514:order_revisions_manual_total_differs_ck',
    );
    expect(await insertRevision(1200, null, 1200)).toBe(
      '23514:order_revisions_manual_total_differs_ck',
    );
  });
});

// Der Kanal ist am DB-Boden auf die bekannten Eingaenge begrenzt: Telefon-KI, Hand und Website (ADR 0081 Punkt 1).
describe('orders.channel takes only the known channels (CHECK 23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Kanal Pruef (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function insertOrder(channel: string) {
    return violation(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', $4, 795, 795, now())`,
        [randomUUID(), tenant.id, `kanal-${randomUUID()}`, channel],
      ),
    );
  }

  it.each(['voice', 'manual', 'website'])('accepts the channel %s', async (channel) => {
    expect(await insertOrder(channel)).toBeUndefined();
  });

  it.each(['sms', 'Website', ''])('rejects the unknown channel %j', async (channel) => {
    expect(await insertOrder(channel)).toBe('23514:orders_channel_ck');
  });
});
