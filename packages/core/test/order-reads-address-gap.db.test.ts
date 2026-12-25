import { readDayOrders, readOrderDetail, readTodayOrders } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Lesewege einer Lieferung, deren Strasse oder Hausnummer noch fehlt (Nachtrag 2026-11-04 in ADR 0040).
// Zone, Gebuehr und Summe haengen an der PLZ, darum ist eine Lieferung mit PLZ regulaer, auch wenn
// Strasse oder Hausnummer fehlen. Kaputt ist nur noch eine Lieferung ohne PLZ; das schliesst die
// fehlende Kundenzeile ein, weil der Left Join dann ebenfalls NULL liefert. Offene Bestellungen mit
// Luecke tragen `delivery_address_pending: true`, beendete `false`.
// Geprueft in Uebersicht (offen, erledigt), „Heute" und Detail. Gelesen wird als `fluvo_app` ueber
// `withTenant`, damit RLS greift; die Testdaten legt die Eigentuemer-Rolle roh an, weil `createOrder`
// kaputte Belege nie schreibt.

// 12:00 Berlin, Geschaeftstag 2026-10-06.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const TODAY = '2026-10-06';

const CONTACT_NAME = 'Testkunde Lücke (erfunden)';
const STREET = 'Lückenweg (erfunden)';
const HOUSE = '7a';
const DISTRICT = 'Testviertel-Süd (erfunden)';
const FLOOR = '2. OG (erfunden)';
// Kein Hex-Zeichen: Die Suche in der ganzen Antwort kann nicht zufaellig in einer UUID treffen.
const POSTAL_CODE = '99Z01';

interface AddressColumns {
  readonly street: string | null;
  readonly houseNumber: string | null;
  readonly postalCode: string | null;
  readonly cityDistrict: string | null;
  readonly floor?: string | null;
}

const END_EVENTS = {
  delivered: { type: 'order.delivered', reasonCode: null },
  handed_over: { type: 'order.handed_over', reasonCode: null },
  ended_unpaid: { type: 'order.ended_unpaid', reasonCode: 'nicht_zustellbar' },
  cancelled: { type: 'order.cancelled', reasonCode: 'kunde_abgesagt' },
} as const;

type EndedStatus = keyof typeof END_EVENTS;
type Status = 'received' | EndedStatus;

const ENDED_STATES: readonly EndedStatus[] = [
  'delivered',
  'handed_over',
  'ended_unpaid',
  'cancelled',
];

const GAPS = [
  { title: 'neither street nor house number', street: null, houseNumber: null },
  { title: 'only the street', street: STREET, houseNumber: null },
  { title: 'only the house number', street: null, houseNumber: HOUSE },
] as const;

const GAP_WITH_POSTAL_CODE: AddressColumns = {
  street: null,
  houseNumber: null,
  postalCode: POSTAL_CODE,
  cityDistrict: DISTRICT,
};

const COMPLETE: AddressColumns = {
  street: STREET,
  houseNumber: HOUSE,
  postalCode: POSTAL_CODE,
  cityDistrict: DISTRICT,
};

const OPEN_ITEM_KEYS = [
  'acknowledged',
  'business_date',
  'channel',
  'contact_name',
  'delivery_address',
  'delivery_address_pending',
  'due_at',
  'id',
  'is_preorder',
  'manual_total',
  'order_number',
  'order_type',
  'received_at',
  'total_cents',
];
const ENDED_ITEM_KEYS = [...OPEN_ITEM_KEYS, 'ended_at', 'reason_code', 'status'].sort();

// Die drei Listen mit dem Zustand, in dem eine Bestellung dort steht, und ihrem Antwort-Schema. Die
// Listen tragen unterschiedliche Formen; der Test braucht nur, was alle gemeinsam haben.
interface ListPage {
  readonly orders: readonly {
    readonly id: string;
    readonly delivery_address: unknown;
    readonly delivery_address_pending?: unknown;
  }[];
  readonly incomplete: readonly { readonly id: string; readonly problem: string }[];
}

function readOpen(tenantId: string): Promise<ListPage> {
  return withTenant(tenantId, (tx) => readTodayOrders(tx, 'open', NOW));
}

function readDone(tenantId: string): Promise<ListPage> {
  return withTenant(tenantId, (tx) => readTodayOrders(tx, 'done', NOW));
}

function readDay(tenantId: string): Promise<ListPage> {
  return withTenant(tenantId, (tx) => readDayOrders(tx, NOW, { limit: 500 }));
}

const LISTS = [
  {
    list: 'open overview',
    status: 'received',
    pending: true,
    // Die Bestellungen dieser Datei tragen keine Rufnummer; nur die offene Liste sagt das.
    itemKeys: [...OPEN_ITEM_KEYS, 'without_phone'].sort(),
    read: readOpen,
    schema: OpenOrdersResponseSchema,
  },
  {
    list: 'done overview',
    status: 'delivered',
    pending: false,
    itemKeys: ENDED_ITEM_KEYS,
    read: readDone,
    schema: DoneOrdersResponseSchema,
  },
  {
    list: 'day page, open order',
    status: 'received',
    pending: true,
    itemKeys: ENDED_ITEM_KEYS,
    read: readDay,
    schema: DayOrdersResponseSchema,
  },
  {
    list: 'day page, ended order',
    status: 'delivered',
    pending: false,
    itemKeys: ENDED_ITEM_KEYS,
    read: readDay,
    schema: DayOrdersResponseSchema,
  },
] as const;

describe('order read paths — a delivery with a postal code but no street or house number', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function freshTenant(label: string): Promise<{
    readonly tenant: SeededTenant;
    readonly zoneId: string;
  }> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testzone Lücke (erfunden)',
    });
    return { tenant, zoneId };
  }

  async function insertEndEvent(tenantId: string, orderId: string, status: Status): Promise<void> {
    if (status === 'received') return;
    const end = END_EVENTS[status];
    const payload =
      end.reasonCode === null ? { to: status } : { to: status, reason_code: end.reasonCode };
    await migrator.query(
      `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
       values ($1, 1, $2, $3, $4::jsonb, 'user:test', '2026-10-06T09:00:00.000Z'::timestamptz)`,
      [tenantId, orderId, end.type, JSON.stringify(payload)],
    );
  }

  // `address: null` legt die Lieferung ganz ohne Kundenzeile an.
  async function insertDelivery(
    target: { readonly tenant: SeededTenant; readonly zoneId: string },
    status: Status,
    address: AddressColumns | null,
  ): Promise<string> {
    const id = randomUUID();
    const tenantId = target.tenant.id;
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, delivery_zone_id, delivery_fee_cents, created_at)
         values ($1, $2, $3, 'delivery', $4, $5::date, 'manual', 795, 995, $6, 200,
                 '2026-10-06T08:00:00.000Z'::timestamptz)`,
        [id, tenantId, id, status, TODAY, target.zoneId],
      );
      if (address !== null) {
        await migrator.query(
          `insert into order_customer_details
             (order_id, tenant_id, contact_name, delivery_street, delivery_house_number,
              delivery_postal_code, delivery_city_district, delivery_floor)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            tenantId,
            CONTACT_NAME,
            address.street,
            address.houseNumber,
            address.postalCode,
            address.cityDistrict,
            address.floor ?? null,
          ],
        );
      }
      await insertEndEvent(tenantId, id, status);
    });
    return id;
  }

  async function insertCollected(
    tenant: SeededTenant,
    orderType: 'pickup' | 'takeaway',
  ): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, $4, 'received', $5::date, 'manual', 795, 795,
                 '2026-10-06T08:00:00.000Z'::timestamptz)`,
        [id, tenant.id, id, orderType, TODAY],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name)
         values ($1, $2, $3)`,
        [id, tenant.id, CONTACT_NAME],
      );
    });
    return id;
  }

  describe.each(LISTS)('$list', ({ status, pending, read, schema, itemKeys }) => {
    it.each(GAPS)('$title with a postal code is a regular order', async (gap) => {
      const t = await freshTenant('gap');
      const id = await insertDelivery(t, status, {
        street: gap.street,
        houseNumber: gap.houseNumber,
        postalCode: POSTAL_CODE,
        cityDistrict: DISTRICT,
      });

      const page = await read(t.tenant.id);

      expect(page.incomplete).toEqual([]);
      expect(page.orders.map((o) => o.id)).toEqual([id]);
      expect(page.orders[0]?.delivery_address).toEqual({
        street: gap.street,
        house_number: gap.houseNumber,
        city_district: DISTRICT,
      });
      expect(page.orders[0]?.delivery_address_pending).toBe(pending);
      expect(schema.safeParse(page).success).toBe(true);
    });

    it('nothing but a postal code is a regular order with an address object of nulls', async () => {
      const t = await freshTenant('postal-only');
      const id = await insertDelivery(t, status, {
        street: null,
        houseNumber: null,
        postalCode: POSTAL_CODE,
        cityDistrict: null,
      });

      const page = await read(t.tenant.id);

      expect(page.incomplete).toEqual([]);
      expect(page.orders.map((o) => o.id)).toEqual([id]);
      expect(page.orders[0]?.delivery_address).toEqual({
        street: null,
        house_number: null,
        city_district: null,
      });
      expect(page.orders[0]?.delivery_address_pending).toBe(pending);
      expect(schema.safeParse(page).success).toBe(true);
    });

    it('a complete address is regular and not pending', async () => {
      const t = await freshTenant('complete');
      const id = await insertDelivery(t, status, COMPLETE);

      const page = await read(t.tenant.id);

      expect(page.incomplete).toEqual([]);
      expect(page.orders.map((o) => o.id)).toEqual([id]);
      expect(page.orders[0]?.delivery_address_pending).toBe(false);
      expect(schema.safeParse(page).success).toBe(true);
    });

    it('a complete address without a postal code is broken', async () => {
      const t = await freshTenant('no-postal');
      const id = await insertDelivery(t, status, { ...COMPLETE, postalCode: null });

      const page = await read(t.tenant.id);

      expect(page.orders).toEqual([]);
      expect(page.incomplete).toEqual([
        {
          id,
          order_number: id,
          business_date: TODAY,
          problem: 'delivery_without_address',
        },
      ]);
    });

    it('a customer row without any address is broken', async () => {
      const t = await freshTenant('no-address');
      const id = await insertDelivery(t, status, {
        street: null,
        houseNumber: null,
        postalCode: null,
        cityDistrict: null,
      });

      const page = await read(t.tenant.id);

      expect(page.orders).toEqual([]);
      expect(page.incomplete.map((i) => [i.id, i.problem])).toEqual([
        [id, 'delivery_without_address'],
      ]);
    });

    it('a delivery without a customer row is broken', async () => {
      const t = await freshTenant('no-row');
      const id = await insertDelivery(t, status, null);

      const page = await read(t.tenant.id);

      expect(page.orders).toEqual([]);
      expect(page.incomplete.map((i) => [i.id, i.problem])).toEqual([
        [id, 'delivery_without_address'],
      ]);
    });

    it('a broken order never carries personal data into the incomplete entry', async () => {
      const t = await freshTenant('no-pii');
      await insertDelivery(t, status, { ...COMPLETE, postalCode: null });

      const page = await read(t.tenant.id);

      expect(page.incomplete).toHaveLength(1);
      const json = JSON.stringify(page);
      for (const forbidden of [CONTACT_NAME, STREET, DISTRICT]) {
        expect(json).not.toContain(forbidden);
      }
    });

    // Die Abfrage weiss nur, OB eine PLZ da ist; in die Antwort gehoert weder das noch ihr Wert (Decision
    // B: die PLZ steht nur im Detail).
    it('a regular order with a gap carries no postal code and no field about it', async () => {
      const t = await freshTenant('no-postal-leak');
      const id = await insertDelivery(t, status, GAP_WITH_POSTAL_CODE);

      const page = await read(t.tenant.id);

      const item = page.orders.find((o) => o.id === id);
      expect(item).toBeDefined();
      expect(Object.keys(item ?? {}).sort()).toEqual(itemKeys);
      expect(Object.keys(Object(item?.delivery_address)).sort()).toEqual([
        'city_district',
        'house_number',
        'street',
      ]);
      const json = JSON.stringify(page);
      expect(json).not.toContain(POSTAL_CODE);
      expect(json).not.toMatch(/postal/i);
    });

    it('a complete address carries no postal code and no field about it either', async () => {
      const t = await freshTenant('complete-no-postal-leak');
      const id = await insertDelivery(t, status, COMPLETE);

      const page = await read(t.tenant.id);

      const item = page.orders.find((o) => o.id === id);
      expect(Object.keys(item ?? {}).sort()).toEqual(itemKeys);
      expect(item?.delivery_address).toEqual({
        street: STREET,
        house_number: HOUSE,
        city_district: DISTRICT,
      });
      const json = JSON.stringify(page);
      expect(json).not.toContain(POSTAL_CODE);
      expect(json).not.toMatch(/postal/i);
    });

    it('two-tenant: each tenant sees only its own gap and its own broken order', async () => {
      const a = await freshTenant('iso-A');
      const b = await freshTenant('iso-B');
      const aGap = await insertDelivery(a, status, GAP_WITH_POSTAL_CODE);
      const bGap = await insertDelivery(b, status, GAP_WITH_POSTAL_CODE);
      const bBroken = await insertDelivery(b, status, {
        ...GAP_WITH_POSTAL_CODE,
        postalCode: null,
      });

      const aPage = await read(a.tenant.id);
      expect(aPage.orders.map((o) => o.id)).toEqual([aGap]);
      expect(aPage.incomplete).toEqual([]);

      const bPage = await read(b.tenant.id);
      expect(bPage.orders.map((o) => o.id)).toEqual([bGap]);
      expect(bPage.incomplete.map((i) => i.id)).toEqual([bBroken]);
    });

    it('two-tenant: a delivery of tenant B without a customer row is no entry for tenant A', async () => {
      const a = await freshTenant('iso-row-A');
      const b = await freshTenant('iso-row-B');
      const bBroken = await insertDelivery(b, status, null);

      const aPage = await read(a.tenant.id);
      expect(aPage.orders).toEqual([]);
      expect(aPage.incomplete).toEqual([]);

      const bPage = await read(b.tenant.id);
      expect(bPage.incomplete.map((i) => [i.id, i.problem])).toEqual([
        [bBroken, 'delivery_without_address'],
      ]);
    });
  });

  // Der Erledigt-Eintrag entsteht aus dem offenen Eintrag. Ein dort berechnetes Merkmal wuerde er
  // unbemerkt mitnehmen, darum steht das fuer jedes Ende einzeln hier: Bei einer beendeten Bestellung
  // gibt es nichts mehr nachzutragen, die Luecke selbst bleibt sichtbar.
  describe.each(ENDED_STATES)('ended as %s with a gap', (status) => {
    it('the done overview marks it not pending and keeps the gap', async () => {
      const t = await freshTenant('ended-done');
      const id = await insertDelivery(t, status, GAP_WITH_POSTAL_CODE);

      const page = await readDone(t.tenant.id);

      expect(page.incomplete).toEqual([]);
      expect(page.orders.map((o) => o.id)).toEqual([id]);
      expect(page.orders[0]?.delivery_address_pending).toBe(false);
      expect(page.orders[0]?.delivery_address).toEqual({
        street: null,
        house_number: null,
        city_district: DISTRICT,
      });
    });

    it('the day page marks it not pending', async () => {
      const t = await freshTenant('ended-day');
      const id = await insertDelivery(t, status, GAP_WITH_POSTAL_CODE);

      const page = await readDay(t.tenant.id);

      expect(page.orders.map((o) => o.id)).toEqual([id]);
      expect(page.orders[0]?.delivery_address_pending).toBe(false);
    });

    it('the detail marks it not pending', async () => {
      const t = await freshTenant('ended-detail');
      const id = await insertDelivery(t, status, GAP_WITH_POSTAL_CODE);

      const result = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.detail).toMatchObject({ delivery_address_pending: false });
      expect(OrderDetailSchema.safeParse(result.detail).success).toBe(true);
    });
  });

  describe.each(['pickup', 'takeaway'] as const)('a %s', (orderType) => {
    it('is not pending in the open overview, the day page and the detail', async () => {
      const t = await freshTenant('collected');
      const id = await insertCollected(t.tenant, orderType);

      const open = await readOpen(t.tenant.id);
      expect(open.orders.map((o) => o.id)).toEqual([id]);
      expect(open.orders[0]?.delivery_address).toBeNull();
      expect(open.orders[0]?.delivery_address_pending).toBe(false);

      const day = await readDay(t.tenant.id);
      expect(day.orders[0]?.delivery_address_pending).toBe(false);

      const detail = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id));
      expect(detail.ok).toBe(true);
      if (!detail.ok) return;
      expect(detail.detail).toMatchObject({ delivery_address_pending: false });
    });
  });

  describe('order detail', () => {
    it.each(GAPS)('$title with a postal code returns the gap and does not throw', async (gap) => {
      const t = await freshTenant('detail-gap');
      const id = await insertDelivery(t, 'received', {
        street: gap.street,
        houseNumber: gap.houseNumber,
        postalCode: POSTAL_CODE,
        cityDistrict: DISTRICT,
        floor: FLOOR,
      });

      const result = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.detail.customer?.contact_name).toBe(CONTACT_NAME);
      expect(result.detail.customer?.address).toEqual({
        street: gap.street,
        house_number: gap.houseNumber,
        postal_code: POSTAL_CODE,
        city_district: DISTRICT,
        floor: FLOOR,
      });
      expect(result.detail).toMatchObject({ delivery_address_pending: true });
      expect(OrderDetailSchema.safeParse(result.detail).success).toBe(true);
    });

    it('an ended order with a gap returns the gap as well', async () => {
      const t = await freshTenant('detail-ended');
      const id = await insertDelivery(t, 'delivered', {
        street: null,
        houseNumber: null,
        postalCode: POSTAL_CODE,
        cityDistrict: null,
      });

      const result = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.detail.customer?.address).toEqual({
        street: null,
        house_number: null,
        postal_code: POSTAL_CODE,
        city_district: null,
        floor: null,
      });
      expect(OrderDetailSchema.safeParse(result.detail).success).toBe(true);
    });

    it('a complete address is not pending', async () => {
      const t = await freshTenant('detail-complete');
      const id = await insertDelivery(t, 'received', COMPLETE);

      const result = await withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.detail).toMatchObject({ delivery_address_pending: false });
    });

    it('a complete address without a postal code still throws, without personal data', async () => {
      const t = await freshTenant('detail-no-postal');
      const id = await insertDelivery(t, 'received', { ...COMPLETE, postalCode: null });

      const failure = withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id));

      await expect(failure).rejects.toThrow();
      await expect(failure).rejects.not.toThrow(STREET);
      await expect(failure).rejects.not.toThrow(CONTACT_NAME);
    });

    it('a gap without a postal code still throws', async () => {
      const t = await freshTenant('detail-nothing');
      const id = await insertDelivery(t, 'received', {
        ...GAP_WITH_POSTAL_CODE,
        postalCode: null,
      });

      await expect(withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id))).rejects.toThrow();
    });

    it('a delivery without a customer row still throws', async () => {
      const t = await freshTenant('detail-no-row');
      const id = await insertDelivery(t, 'received', null);

      await expect(withTenant(t.tenant.id, (tx) => readOrderDetail(tx, id))).rejects.toThrow();
    });

    // Kein Orakel: Dass der Beleg bei B kaputt ist, darf A nicht am Fehler erkennen.
    it('two-tenant: a broken order of tenant B is not_found for tenant A, only tenant B gets the failure', async () => {
      const a = await freshTenant('detail-oracle-A');
      const b = await freshTenant('detail-oracle-B');
      const bBroken = await insertDelivery(b, 'received', { ...COMPLETE, postalCode: null });

      const foreign = await withTenant(a.tenant.id, (tx) => readOrderDetail(tx, bBroken));
      expect(foreign).toEqual({ ok: false, reason: 'not_found' });

      await expect(withTenant(b.tenant.id, (tx) => readOrderDetail(tx, bBroken))).rejects.toThrow();
    });

    it('two-tenant: a delivery of tenant B without a customer row is not_found for tenant A like an unknown ID, only tenant B gets the failure', async () => {
      const a = await freshTenant('detail-oracle-row-A');
      const b = await freshTenant('detail-oracle-row-B');
      const bBroken = await insertDelivery(b, 'received', null);

      const foreign = await withTenant(a.tenant.id, (tx) => readOrderDetail(tx, bBroken));
      const unknown = await withTenant(a.tenant.id, (tx) => readOrderDetail(tx, randomUUID()));
      expect(foreign).toEqual({ ok: false, reason: 'not_found' });
      expect(foreign).toEqual(unknown);

      await expect(withTenant(b.tenant.id, (tx) => readOrderDetail(tx, bBroken))).rejects.toThrow();
    });

    it('two-tenant: the gap of tenant B is not_found for tenant A, tenant B reads it', async () => {
      const a = await freshTenant('detail-iso-A');
      const b = await freshTenant('detail-iso-B');
      const bOrder = await insertDelivery(b, 'received', GAP_WITH_POSTAL_CODE);

      const foreign = await withTenant(a.tenant.id, (tx) => readOrderDetail(tx, bOrder));
      expect(foreign).toEqual({ ok: false, reason: 'not_found' });

      const own = await withTenant(b.tenant.id, (tx) => readOrderDetail(tx, bOrder));
      expect(own.ok).toBe(true);
    });
  });

  describe('row-level security under the runtime role', () => {
    it('the customer row of a gap in tenant B is invisible for tenant A, whatever the query', async () => {
      const a = await freshTenant('rls-A');
      const b = await freshTenant('rls-B');
      const aOrder = await insertDelivery(a, 'received', GAP_WITH_POSTAL_CODE);
      const bOrder = await insertDelivery(b, 'received', GAP_WITH_POSTAL_CODE);

      const seen = await withTenant(a.tenant.id, async (tx) => {
        const role = await tx.execute<{ role: string }>(sql`select current_user as role`);
        const rows = await tx.execute<{ order_id: string }>(
          sql`select order_id from order_customer_details
               where delivery_postal_code = ${POSTAL_CODE}`,
        );
        const byId = await tx.execute<{ order_id: string }>(
          sql`select order_id from order_customer_details where order_id = ${bOrder}`,
        );
        return {
          role: role.rows[0]?.role,
          ids: rows.rows.map((row) => row.order_id),
          foreign: byId.rows,
        };
      });

      expect(seen.role).toBe('fluvo_app');
      expect(seen.ids).toEqual([aOrder]);
      expect(seen.foreign).toEqual([]);
    });
  });
});
