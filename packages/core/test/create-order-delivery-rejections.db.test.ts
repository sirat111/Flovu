import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import {
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedOpeningHours,
} from '../../db/test/helpers/seed-delivery.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Typisierte Liefer-Ablehnungen (AP-020; FA-17-T2/T3/T9/T11/T11b, FA-18): keine/mehrdeutige Zone →
// `outside_delivery_area`; Zone ohne Gebuehr/Mindestbestellwert → `delivery_unavailable`; geschlossen
// → `closed`; Warenwert unter Mindestbestellwert → `below_minimum_order` (Gebuehr zaehlt NICHT mit,
// exakt gleich → ok); fehlender Name bei Lieferung → `name_required`. Geprueft wird jeweils nur das
// ERGEBNIS; jede Lage loest genau eine Bedingung aus (Reihenfolge nicht festgeschrieben). Es wird
// nichts geschrieben. Rot aus dem richtigen Grund, solange der Liefer-Zweig/Tabellen fehlen.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin, Dienstag (im Fenster)
const BEFORE_OPEN = new Date('2026-10-06T06:00:00.000Z'); // 08:00 Europe/Berlin, vor 11:00 → geschlossen
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const depsClosed = { now: () => BEFORE_OPEN, newId: () => randomUUID() };

function address(postalCode: string, cityDistrict?: string) {
  return {
    street: 'Teststraße',
    house_number: '7a',
    postal_code: postalCode,
    ...(cityDistrict === undefined ? {} : { city_district: cityDistrict }),
  };
}

describe('createOrder — delivery rejections (typed results, nothing written)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let item795: string;
  let variant795: string;
  let item1500: string;
  let variant1500: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId: item795, variantId: variant795 } = await seedOrderableItem(
      migrator,
      tenant.id,
      tree.categoryId,
      { name: 'Pizza klein (erfunden)', priceCents: 795 },
    ));
    ({ itemId: item1500, variantId: variant1500 } = await seedOrderableItem(
      migrator,
      tenant.id,
      tree.categoryId,
      { name: 'Familienpizza (erfunden)', priceCents: 1500 },
    ));
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });

    // Vollständige Zone Nord: PLZ 99901, Gebühr 250, Mindestbestellwert 1500.
    const nord = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Nord (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, nord, { postalCode: '99901' });

    // Mehrdeutig (FA-17-T11b, fehlerhafte Pflege): zwei Zonen, deren Ortsteile sich nur in der
    // Unicode-Schreibweise unterscheiden (vorkomponiertes ü vs. u + kombinierendes Trema). Seit
    // Prüfrunde 1 (AP-020) ist der Unique-Index normalisiert (Groß/Klein, Leerzeichen) — Anforderung
    // geändert, der frühere Seed „Nord"/„nord" wird jetzt korrekt mit 23505 abgewiesen. SQL kann NFC
    // nicht; genau diese Lücke lässt der Index durch, die NFC-normalisierte Zuordnung macht den
    // Treffer mehrdeutig.
    const ambA = await seedDeliveryZone(migrator, tenant.id, { name: 'Ambi-A (erfunden)' });
    const ambB = await seedDeliveryZone(migrator, tenant.id, { name: 'Ambi-B (erfunden)' });
    await seedDeliveryZoneArea(migrator, tenant.id, ambA, {
      postalCode: '10200',
      district: 'S\u00fcd',
    });
    await seedDeliveryZoneArea(migrator, tenant.id, ambB, {
      postalCode: '10200',
      district: 'Su\u0308d',
    });

    // Unvollständige Zonen (FA-17 1a): eine ohne Gebühr, eine ohne Mindestbestellwert.
    const noFee = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Ohne-Gebuehr (erfunden)',
      deliveryFeeCents: null,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, noFee, { postalCode: '10300' });
    const noMin = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Ohne-MBW (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: null,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, noMin, { postalCode: '10301' });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function orderCount(): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  function orderDelivery(overrides: {
    readonly postalCode: string;
    readonly cityDistrict?: string;
    readonly itemId: string;
    readonly variantId: string;
    readonly quantity?: number;
    readonly withName?: boolean;
    readonly clock?: typeof deps;
  }): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `call-${randomUUID()}`,
          items: [
            {
              item_id: overrides.itemId,
              variant_id: overrides.variantId,
              quantity: overrides.quantity ?? 1,
            },
          ],
          ...(overrides.withName === false ? {} : { contact_name: 'Testkunde' }),
          delivery_address: address(overrides.postalCode, overrides.cityDistrict),
        },
        overrides.clock ?? deps,
      ),
    );
  }

  it('FA-17-T11: an address outside every zone → outside_delivery_area, nothing written', async () => {
    const before = await orderCount();
    const result = await orderDelivery({
      postalCode: '99999',
      itemId: item1500,
      variantId: variant1500,
    });
    expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });
    expect(await orderCount()).toBe(before);
  });

  it('FA-17-T11b: an ambiguous address (two zones at equal specificity) → outside_delivery_area', async () => {
    const result = await orderDelivery({
      postalCode: '10200',
      cityDistrict: 'Süd',
      itemId: item1500,
      variantId: variant1500,
    });
    expect(result).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  it('a zone without a delivery fee → delivery_unavailable', async () => {
    const result = await orderDelivery({
      postalCode: '10300',
      itemId: item1500,
      variantId: variant1500,
    });
    expect(result).toEqual({ ok: false, error: 'delivery_unavailable' });
  });

  it('a zone without a minimum order value → delivery_unavailable', async () => {
    const result = await orderDelivery({
      postalCode: '10301',
      itemId: item1500,
      variantId: variant1500,
    });
    expect(result).toEqual({ ok: false, error: 'delivery_unavailable' });
  });

  it('closed outside opening hours → closed', async () => {
    const result = await orderDelivery({
      postalCode: '99901',
      itemId: item1500,
      variantId: variant1500,
      clock: depsClosed,
    });
    expect(result).toEqual({ ok: false, error: 'closed' });
  });

  it('FA-17-T3: goods value below the minimum → below_minimum_order (fee is not counted)', async () => {
    // Warenwert 795 < 1500, obwohl 795 + 250 (Gebühr) über 1500 läge — die Gebühr zählt nicht mit.
    const before = await orderCount();
    const result = await orderDelivery({
      postalCode: '99901',
      itemId: item795,
      variantId: variant795,
    });
    expect(result).toEqual({ ok: false, error: 'below_minimum_order' });
    expect(await orderCount()).toBe(before);
  });

  it('FA-17-T2: goods value exactly equal to the minimum → ok', async () => {
    const result = await orderDelivery({
      postalCode: '99901',
      itemId: item1500,
      variantId: variant1500,
    });
    expect(result.ok).toBe(true);
  });

  it('a delivery without a contact name → name_required', async () => {
    const result = await orderDelivery({
      postalCode: '99901',
      itemId: item1500,
      variantId: variant1500,
      withName: false,
    });
    expect(result).toEqual({ ok: false, error: 'name_required' });
  });
});
