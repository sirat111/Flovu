import { randomUUID } from 'node:crypto';
import { advanceOrder, beginShift, createOrder, recordCollection, settleShift } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { connectOrFail } from '../../../../packages/db/test/helpers/db-clients.js';
import {
  seedMenuTree,
  seedOrderableItem,
} from '../../../../packages/db/test/helpers/seed-order.js';

// Baut Bestell-/Schicht-/Abschluss-Zustand fuer die B5-Routen-Tests ueber die ECHTEN Kern-Befehle
// (nicht ueber rohe Inserts) — so bleibt der Zustand gueltig und der Test prueft Verhalten, nicht die
// Tabellenform. Wird vor allem fuer die Zwei-Tenant-Tests gebraucht: eine ECHTE Ressource von Tenant B,
// auf die Sitzung A dann 404 bekommt. Erfundene Testdaten; Akteur serverseitig als `system`/`user:<id>`.
//
// ROT AUS DEM RICHTIGEN GRUND: In Phase 2 sind die Kern-Befehle teils Stubs bzw. die Routen fehlen; die
// Builder laufen erst in Phase 3 durch. Sie werfen laut, wenn ein Schritt scheitert (kein stilles Gruen).

type Migrator = Awaited<ReturnType<typeof connectOrFail>>;

const SEED_NOW = new Date('2026-10-13T10:00:00.000Z');
const deps = { now: () => SEED_NOW, newId: (): string => randomUUID() };

// Eine bestellbare Karte je Tenant anlegen und eine Position liefern.
async function orderableItem(
  migrator: Migrator,
  tenantId: string,
): Promise<{ itemId: string; variantId: string }> {
  const tree = await seedMenuTree(migrator, tenantId);
  return seedOrderableItem(migrator, tenantId, tree.categoryId);
}

export interface ReceivedOrder {
  readonly orderId: string;
  readonly itemId: string;
  readonly variantId: string;
}

// Eine Bestellung im Zustand `received` (Tresen/takeaway) anlegen; liefert die Bestell- UND die Artikel-/
// Varianten-id (fuer amendOrder, das eine neue Fassung mit Positionen desselben Tenants braucht).
export async function buildReceivedOrderWithItem(
  migrator: Migrator,
  tenantId: string,
  actor = 'system',
): Promise<ReceivedOrder> {
  const { itemId, variantId } = await orderableItem(migrator, tenantId);
  const res = await withTenant(tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'takeaway',
        channel: 'manual',
        actor,
        idempotency_key: `seed-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
      deps,
    ),
  );
  if (!res.ok) throw new Error(`buildReceivedOrderWithItem: createOrder scheiterte (${res.error})`);
  return { orderId: res.order_id, itemId, variantId };
}

// Eine Bestellung im Zustand `received` (Tresen/takeaway) anlegen und nur die id zurueckgeben.
export async function buildReceivedOrder(
  migrator: Migrator,
  tenantId: string,
  actor = 'system',
): Promise<string> {
  const order = await buildReceivedOrderWithItem(migrator, tenantId, actor);
  return order.orderId;
}

// Eine Bestellung bis in einen Endzustand (`handed_over`) bringen — fuer den Rollen-Gate-Test des Stornos
// aus dem Endzustand (nur `owner` darf).
export async function buildTerminalOrder(
  migrator: Migrator,
  tenantId: string,
  actor = 'system',
): Promise<string> {
  const orderId = await buildReceivedOrder(migrator, tenantId, actor);
  const res = await withTenant(tenantId, (tx) =>
    advanceOrder(tx, { order_id: orderId, role: 'annahme', actor, to: 'handed_over' }, deps),
  );
  if (!res.ok) throw new Error(`buildTerminalOrder: advanceOrder scheiterte (${res.error})`);
  return orderId;
}

// Eine offene Schicht fuer eine Person eroeffnen und die Schicht-id zurueckgeben.
export async function buildOpenShift(
  tenantId: string,
  userId: string,
  actor: string,
): Promise<string> {
  const res = await withTenant(tenantId, (tx) => beginShift(tx, { user_id: userId, actor }, deps));
  if (!res.ok) throw new Error(`buildOpenShift: beginShift scheiterte (${res.error})`);
  return res.shift_id;
}

export interface SettlementState {
  readonly settlementId: string;
  readonly shiftId: string;
  readonly orderId: string;
}

// Vollstaendiger Abschluss-Zustand: offene Schicht → Tresen-Bestellung kassieren → Schicht abschliessen.
// Liefert settlement_id fuer den confirmSettlement-Pfad. `userId` ist die Person der Schicht (kassiert und
// meldet), `actor` deren Audit-ID.
export async function buildSettlement(
  migrator: Migrator,
  tenantId: string,
  userId: string,
  actor: string,
): Promise<SettlementState> {
  const shiftId = await buildOpenShift(tenantId, userId, actor);
  const { itemId, variantId } = await orderableItem(migrator, tenantId);
  const order = await withTenant(tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'takeaway',
        channel: 'manual',
        actor,
        idempotency_key: `seed-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
      deps,
    ),
  );
  if (!order.ok) throw new Error(`buildSettlement: createOrder scheiterte (${order.error})`);

  const CASH = 500;
  const collect = await withTenant(tenantId, (tx) =>
    recordCollection(
      tx,
      {
        order_id: order.order_id,
        shift_id: shiftId,
        collected_by: userId,
        cash_cents: CASH,
        voucher_cents: 0,
        actor,
      },
      deps,
    ),
  );
  if (!collect.ok)
    throw new Error(`buildSettlement: recordCollection scheiterte (${collect.error})`);

  const settle = await withTenant(tenantId, (tx) =>
    settleShift(
      tx,
      { shift_id: shiftId, reported_cash_cents: CASH, reported_by: userId, actor },
      deps,
    ),
  );
  if (!settle.ok) throw new Error(`buildSettlement: settleShift scheiterte (${settle.error})`);

  return { settlementId: settle.settlement_id, shiftId, orderId: order.order_id };
}
