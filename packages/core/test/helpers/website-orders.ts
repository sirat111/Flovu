import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import {
  acknowledgeOrder,
  advanceOrder,
  cancelOrder,
  createOrder,
  createWebsiteOrder,
  setLargeOrderSettings,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  DEFAULT_WEBSITE_ORDER_LIMITS,
  MAX_ORDER_TOTAL_CENTS,
  MAX_WEBSITE_OPEN_PER_PHONE,
  MAX_WEBSITE_WAITING,
  type Channel,
  type CreateOrderResult,
  type CreateWebsiteOrderInput,
  type CreateWebsiteOrderResult,
  type WebsiteOrderLimits,
} from '@fluvo/schemas';
import { runAsTenant, seedIntakeTablet, setLastSeenAt, type DbClient } from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './clock.js';
import { orderTableCounts, POSTAL, seedQuoteFixture, type QuoteFixture } from './quote-fixture.js';

// Gemeinsame Bausteine der Tests fuer den Bestellweg der Website (ADR 0081 Punkte 5 bis 8): ein Restaurant mit Karte,
// Zonen und erreichbarem Annahme-Tablet, Eingaben mit erkennbar erfundenen Kontaktdaten, das Anlegen unter
// `withTenant` und der Blick auf alles, was eine Bestellung schreibt.

export const WEBSITE_NAME = 'Wilma Webgast (erfunden)';
export const WEBSITE_PHONE = '+49 30 23125 611';
// Dieselbe Nummer in Inlandsform: derselbe Suchschluessel.
export const WEBSITE_PHONE_NATIONAL = '030 23125611';
export const WEBSITE_STREET = 'Erfundene Webgasse';
export const WEBSITE_NOTE = 'Bitte beim Nachbarn klingeln (erfunden)';
export const STAFF = 'user:0a11ce00-0000-4000-8000-000000000611';
export const OWNER = 'user:0a11ce00-0000-4000-8000-000000000612';

// Preise und Zeiten der Ausgangslage (`seedQuoteFixture`): Pizza 1200 Cent, Abholzeit 20 Minuten (Startwert des
// Restaurants), Zone Mitte mit Gebuehr 250 und 35 Minuten, Zone Rand mit Gebuehr 400 ohne gepflegte Zeit.
export const PIZZA_CENTS = 1200;
export const PICKUP_MINUTES = 20;
export const CENTRE_FEE_CENTS = 250;
export const CENTRE_MINUTES = 35;
export const EDGE_FEE_CENTS = 400;

// Zwei Minuten ohne Zeichen: Das Tablet gilt als still.
export const SILENT_AFTER_MS = 120_000;

export function websiteKey(): string {
  return randomBytes(16).toString('hex');
}

export function limitsWith(values: Partial<WebsiteOrderLimits> = {}): WebsiteOrderLimits {
  return { ...DEFAULT_WEBSITE_ORDER_LIMITS, ...values };
}

// Grenzen, die nicht im Weg stehen: fuer Faelle, die eine andere Pruefung zeigen.
export const WIDE_LIMITS: WebsiteOrderLimits = {
  max_total_cents: MAX_ORDER_TOTAL_CENTS,
  max_open_per_phone: MAX_WEBSITE_OPEN_PER_PHONE,
  max_waiting: MAX_WEBSITE_WAITING,
};

export interface WebsiteShop extends QuoteFixture {
  readonly tabletId: string;
}

export async function seedWebsiteShop(migrator: DbClient, label: string): Promise<WebsiteShop> {
  const fixture = await seedQuoteFixture(migrator, `Website ${label}`);
  const tabletId = await seedIntakeTablet(migrator, fixture.tenantId);
  return { ...fixture, tabletId };
}

export interface WebsiteSpec {
  // Menge der Pizza; ersetzt durch `items`, wenn gesetzt.
  readonly pizzas?: number;
  readonly items?: CreateWebsiteOrderInput['items'];
  readonly key?: string;
  readonly phone?: string;
  readonly expected_total_cents?: number;
  readonly shown_minutes?: number | null;
}

function itemsOf(f: QuoteFixture, spec: WebsiteSpec): CreateWebsiteOrderInput['items'] {
  return (
    spec.items ?? [
      { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: spec.pizzas ?? 1 },
    ]
  );
}

export function websitePickup(f: QuoteFixture, spec: WebsiteSpec = {}): CreateWebsiteOrderInput {
  return {
    order_type: 'pickup',
    idempotency_key: spec.key ?? websiteKey(),
    items: itemsOf(f, spec),
    contact_name: WEBSITE_NAME,
    contact_phone: spec.phone ?? WEBSITE_PHONE,
    expected_total_cents: spec.expected_total_cents ?? PIZZA_CENTS * (spec.pizzas ?? 1),
    shown_minutes: spec.shown_minutes === undefined ? PICKUP_MINUTES : spec.shown_minutes,
  };
}

// Ohne Angabe zwei Pizzen (ueber jedem Mindestbestellwert der Ausgangslage) in die Zone Mitte (Gebuehr 250,
// 35 Minuten).
export function websiteDelivery(
  f: QuoteFixture,
  spec: WebsiteSpec & { readonly postal_code?: string } = {},
): CreateWebsiteOrderInput {
  const postalCode = spec.postal_code ?? POSTAL.centre;
  const edge = postalCode === POSTAL.edge;
  const pizzas = spec.pizzas ?? 2;
  return {
    order_type: 'delivery',
    idempotency_key: spec.key ?? websiteKey(),
    items: itemsOf(f, { ...spec, pizzas }),
    contact_name: WEBSITE_NAME,
    contact_phone: spec.phone ?? WEBSITE_PHONE,
    note: WEBSITE_NOTE,
    delivery_address: { street: WEBSITE_STREET, house_number: '9c', postal_code: postalCode },
    expected_total_cents:
      spec.expected_total_cents ??
      PIZZA_CENTS * pizzas + (edge ? EDGE_FEE_CENTS : CENTRE_FEE_CENTS),
    shown_minutes:
      spec.shown_minutes === undefined ? (edge ? null : CENTRE_MINUTES) : spec.shown_minutes,
  };
}

export function placeWebsiteOrder(
  tenantId: string,
  input: CreateWebsiteOrderInput,
  limits: WebsiteOrderLimits = WIDE_LIMITS,
  now: Date = TUESDAY_NOON_BERLIN,
): Promise<CreateWebsiteOrderResult> {
  return withTenant<CreateWebsiteOrderResult>(tenantId, (tx) =>
    createWebsiteOrder(tx, input, limits, fixedDeps(now)),
  );
}

export type CreatedWebsiteOrder = Extract<CreateWebsiteOrderResult, { ok: true }>;

export function created(result: CreateWebsiteOrderResult): CreatedWebsiteOrder {
  if (!result.ok) throw new Error(`createWebsiteOrder lehnte ab: ${result.error}`);
  return result;
}

// Telefon oder Annahme ueber `createOrder`, mit derselben Rufnummer wie die Website.
export async function otherChannelOrder(
  f: QuoteFixture,
  channel: Exclude<Channel, 'website'>,
  options: { readonly pizzas?: number; readonly phone?: string } = {},
): Promise<CreateOrderResult> {
  return withTenant<CreateOrderResult>(f.tenantId, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel,
        actor: channel === 'voice' ? 'voice' : STAFF,
        idempotency_key: `${channel}-${randomUUID()}`,
        items: [
          { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: options.pizzas ?? 1 },
        ],
        contact_name: WEBSITE_NAME,
        contact_phone: options.phone ?? WEBSITE_PHONE,
      },
      fixedDeps(TUESDAY_NOON_BERLIN),
    ),
  );
}

const staffDeps = fixedDeps(TUESDAY_NOON_BERLIN);

export async function acknowledge(tenantId: string, orderId: string): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, staffDeps),
  );
  if (!result.ok) throw new Error(`acknowledgeOrder: ${result.error}`);
}

export async function handOver(tenantId: string, orderId: string): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    advanceOrder(
      tx,
      { order_id: orderId, role: 'annahme', actor: STAFF, to: 'handed_over' },
      staffDeps,
    ),
  );
  if (!result.ok) throw new Error(`advanceOrder: ${result.error}`);
}

export async function cancel(tenantId: string, orderId: string): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    cancelOrder(
      tx,
      { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
      staffDeps,
    ),
  );
  if (!result.ok) throw new Error(`cancelOrder: ${result.error}`);
}

export async function largeOrderThreshold(tenantId: string, threshold: number): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    setLargeOrderSettings(tx, {
      threshold_items: threshold,
      lead_hours: 24,
      role: 'owner',
      actor: OWNER,
    }),
  );
  if (!result.ok) throw new Error(`setLargeOrderSettings: ${result.error}`);
}

// Das Tablet zuletzt vor genau zwei Minuten gesehen: still.
export function silenceTablet(migrator: DbClient, shop: WebsiteShop, now = TUESDAY_NOON_BERLIN) {
  return setLastSeenAt(
    migrator,
    shop.tenantId,
    shop.tabletId,
    new Date(now.getTime() - SILENT_AFTER_MS),
  );
}

export function wakeTablet(migrator: DbClient, shop: WebsiteShop, now = TUESDAY_NOON_BERLIN) {
  return setLastSeenAt(migrator, shop.tenantId, shop.tabletId, now);
}

export function revokeTablet(migrator: DbClient, shop: WebsiteShop): Promise<void> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    await migrator.query(`update devices set revoked_at = now() where id = $1`, [shop.tabletId]);
  });
}

export function removeTablet(migrator: DbClient, shop: WebsiteShop): Promise<void> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    await migrator.query(`delete from devices where id = $1`, [shop.tabletId]);
  });
}

// Alles, was eine Bestellung schreibt: Zeilen der Bestell-Tabellen, die naechste Bestellnummer und gemerkte Kunden.
export async function writtenState(migrator: DbClient, tenantId: string) {
  const tables = await orderTableCounts(migrator, tenantId);
  return runAsTenant(migrator, tenantId, async () => {
    const counter = await migrator.query<{ next: string | null }>(
      `select max(next_order_number)::text as next from order_counters`,
    );
    const customers = await migrator.query<{ n: number }>(
      `select count(*)::int as n from customers`,
    );
    return {
      ...tables,
      next_order_number: counter.rows[0]?.next ?? null,
      customers: customers.rows[0]?.n ?? -1,
    };
  });
}

// Legt nichts an: Nach dem Aufruf ist alles wie vorher.
export async function refusedWithoutTrace(
  migrator: DbClient,
  tenantId: string,
  call: () => Promise<CreateWebsiteOrderResult>,
): Promise<CreateWebsiteOrderResult> {
  const before = await writtenState(migrator, tenantId);
  const result = await call();
  expect(await writtenState(migrator, tenantId)).toEqual(before);
  return result;
}

// Bestellungen dieses Restaurants unter dem Schluessel, als Laufzeitrolle gelesen.
export async function ordersWithKey(reader: DbClient, tenantId: string, key: string) {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ n: number }>(
      `select count(*)::int as n from orders where idempotency_key = $1`,
      [key],
    );
    return res.rows[0]?.n ?? -1;
  });
}
