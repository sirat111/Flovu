import { randomBytes, randomUUID } from 'node:crypto';
import {
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOption,
  seedOptionVariantPrice,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { ApiDeps } from '../../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './auth-fixture.js';

// Ausgangslage der Vorschau-Tests: ein Restaurant mit Karte (Extra mit Aufpreis, „aus", Extra ohne
// Aufpreis, Artikel ueber und knapp unter den Obergrenzen), zwei Zonen und Oeffnungszeit am Dienstag,
// dazu eine angemeldete Annahme. Erfundene, erkennbar unechte Testdaten; keine Personendaten.

// Dienstag 2026-10-06: 12:00 Berlin liegt im Oeffnungsfenster 11:00–22:00, 08:00 davor.
export const TUESDAY_NOON_BERLIN = new Date('2026-10-06T10:00:00.000Z');
export const TUESDAY_BEFORE_OPEN_BERLIN = new Date('2026-10-06T06:00:00.000Z');

export const PREVIEW_POSTAL = {
  centre: '99901',
  noFee: '99903',
  // Eine PLZ mit zwei Zonen: eine fuer die ganze PLZ, eine genauere fuer einen Ortsteil.
  split: '99904',
  outside: '99999',
} as const;
export const PREVIEW_DISTRICT = 'Suedteil (erfunden)';
export const PREVIEW_ZONE_NAME = 'Testviertel-Mitte (erfunden)';

export interface PreviewFixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  readonly zoneCentre: string;
  // Zone der ganzen PLZ `split` und die genauere Zone ihres Ortsteils.
  readonly zoneSplitPostal: string;
  readonly zoneSplitDistrict: string;
  // 1200 Cent; Extra Basilikum 50 Cent.
  readonly pizza: OrderableItem;
  readonly basil: string;
  // 250 Cent, reduzierter Satz.
  readonly drink: OrderableItem;
  // 795 Cent, unter dem Mindestbestellwert (1500).
  readonly small: OrderableItem;
  readonly soldOut: OrderableItem;
  readonly priceless: OrderableItem;
  readonly pricelessOption: string;
  readonly overUnit: OrderableItem;
  // 99 990 Cent: zehn Stueck nur mit Gebuehr ueber der Summengrenze.
  readonly nearLimit: OrderableItem;
}

export async function seedPreviewFixture(
  migrator: DbClient,
  label: string,
  sessionAt: Date = TUESDAY_BEFORE_OPEN_BERLIN,
  // Zeitzone des Tenants; ohne Angabe Europe/Berlin (Standard von `seedTenant`).
  timezone?: string,
): Promise<PreviewFixture> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria ${label} (erfunden)`,
    ...(timezone === undefined ? {} : { timezone }),
  });
  const tenantId = tenant.id;
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const item = (name: string, priceCents: number, extra: { available?: boolean } = {}) =>
    seedOrderableItem(migrator, tenantId, categoryId, { name, priceCents, ...extra });

  const pizza = await item('Pizza Vorschau (erfunden)', 1200);
  const basil = await seedOption(migrator, tenantId, pizza.itemId, {
    name: 'Basilikum (erfunden)',
  });
  await seedOptionVariantPrice(migrator, tenantId, {
    itemId: pizza.itemId,
    optionId: basil,
    variantId: pizza.variantId,
    surchargeCents: 50,
  });
  const drink = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Limonade (erfunden)',
    priceCents: 250,
    taxRate: 'reduced',
  });
  const small = await item('Pizza klein (erfunden)', 795);
  const soldOut = await item('Ausverkauft (erfunden)', 900, { available: false });
  const priceless = await item('Ohne Aufpreis (erfunden)', 1600);
  const pricelessOption = await seedOption(migrator, tenantId, priceless.itemId, {
    name: 'Extra ohne Preis (erfunden)',
  });
  const overUnit = await item('Zu teuer (erfunden)', 100_001);
  const nearLimit = await item('Grossbestellung (erfunden)', 99_990);

  const zoneCentre = await seedDeliveryZone(migrator, tenantId, {
    name: PREVIEW_ZONE_NAME,
    deliveryTimeMinutes: 35,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneCentre, { postalCode: PREVIEW_POSTAL.centre });
  const zoneNoFee = await seedDeliveryZone(migrator, tenantId, {
    name: 'Testviertel-Ohne-Gebuehr (erfunden)',
    deliveryFeeCents: null,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneNoFee, { postalCode: PREVIEW_POSTAL.noFee });
  const zoneSplitPostal = await seedDeliveryZone(migrator, tenantId, {
    name: 'Testviertel-Ganze-PLZ (erfunden)',
    deliveryFeeCents: 450,
    minOrderCents: 1000,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneSplitPostal, {
    postalCode: PREVIEW_POSTAL.split,
  });
  const zoneSplitDistrict = await seedDeliveryZone(migrator, tenantId, {
    name: 'Testviertel-Suedteil (erfunden)',
    deliveryTimeMinutes: 20,
    deliveryFeeCents: 300,
    minOrderCents: 1000,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneSplitDistrict, {
    postalCode: PREVIEW_POSTAL.split,
    district: PREVIEW_DISTRICT,
  });
  await seedOpeningHours(migrator, tenantId, { weekday: 2, openTime: '11:00', closeTime: '22:00' });

  const session = await seedSignedInSession(migrator, { role: 'annahme', tenant, now: sessionAt });
  return {
    session,
    tenantId,
    zoneCentre,
    zoneSplitPostal,
    zoneSplitDistrict,
    pizza,
    basil,
    drink,
    small,
    soldOut,
    priceless,
    pricelessOption,
    overUnit,
    nearLimit,
  };
}

export function clockAt(now: Date): ApiDeps {
  return { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) };
}

// Was eine Vorschau nie veraendern darf: Bestellungen, Ereignisse und der Stand des Zaehlers.
export interface WriteState {
  readonly orders: number;
  readonly events: number;
  readonly counter: number | null;
}

export async function writeState(migrator: DbClient, tenantId: string): Promise<WriteState> {
  return runAsTenant(migrator, tenantId, async () => {
    const orders = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
    const events = await migrator.query<{ n: string }>(
      `select count(*)::text as n from order_events`,
    );
    const counter = await migrator.query<{ next: string }>(
      `select next_order_number::text as next from order_counters`,
    );
    const next = counter.rows[0]?.next;
    return {
      orders: Number(orders.rows[0]?.n ?? '0'),
      events: Number(events.rows[0]?.n ?? '0'),
      counter: next === undefined ? null : Number(next),
    };
  });
}
