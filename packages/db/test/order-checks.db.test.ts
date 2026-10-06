import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// CHECK-Invarianten der Bestell-Tabellen (Pruefrunde 1, Blocker): Geld ist Ganzzahl in Cent und nie
// negativ, Fassungs-/Positionszaehler sind positiv. ROT erwartet — Migration 0002 kennt diese CHECKs
// noch nicht (nur `quantity > 0` und die Literal-Unions sind vorhanden), ein Insert mit -1 bzw. 0
// geht heute durch. Der Durchstich braucht sie am DB-Boden, nicht nur im Kern. Verhaltensaenderung →
// zuerst rot (23514 = check_violation). Gesaet wird als Eigentuemer (`fluvo_migrator`) unter
// Tenant-Kontext (FORCE RLS bleibt aktiv). Erfundene, erkennbar unechte Testdaten.

async function insertErrorCode(
  migrator: Client,
  tenantId: string,
  run: () => Promise<unknown>,
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, run).then(
    () => undefined,
    (e: unknown) => (e as { code?: string }).code,
  );
}

describe('order tables reject negative money and non-positive counters (CHECK 23514)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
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
    if (migrator) await migrator.end().catch(() => {});
  });

  it('orders.subtotal_cents = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', -1, 0, now())`,
        [randomUUID(), tenant.id, `neg-sub-${randomUUID()}`],
      ),
    );
    expect(code).toBe('23514');
  });

  it('orders.total_cents = -1 is rejected', async () => {
    const code = await insertErrorCode(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 0, -1, now())`,
        [randomUUID(), tenant.id, `neg-tot-${randomUUID()}`],
      ),
    );
    expect(code).toBe('23514');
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
