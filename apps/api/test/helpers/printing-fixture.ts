import {
  advanceOrder,
  cancelOrder,
  createOrder,
  readOrderDetail,
  readTenantProfile,
  runDispatchPass,
  setTenantContact,
  type EventRegistry,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  encodeStarPrnt,
  renderReceipt,
  type HandedOut,
  type ReceiptCopy,
  type ReprintTimes,
} from '@fluvo/module-printing';
import {
  freshToken,
  runAsTenant,
  seedAlwaysOpen,
  seedDevice,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  CreateOrderInput,
  CreateOrderResult,
  DispatchedEvent,
  OrderEventType,
  PrintBonType,
  PrintCopyLabel,
  PrintJobStatus,
  PrinterCondition,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { createModuleRegistry } from '../../src/modules.js';

// Gemeinsame Helfer der Druckauftrags-Tests: ein geoeffnetes Restaurant mit Karte, Liefergebiet und
// Druckern; Bestellungen ueber den echten Kern-Befehl `createOrder`; Auftraege gelesen als Laufzeitrolle
// `fluvo_app` unter dem Tenant (RLS greift). Erfundene, erkennbar unechte Testdaten.

export const STAFF = 'user:0a11ce00-0000-4000-8000-000000000128';
export const POSTAL = '99P28';

export interface PrintingRestaurant {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

export async function seedPrintingRestaurant(
  migrator: DbClient,
  label: string,
): Promise<PrintingRestaurant> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria Druck ${label} ${randomUUID()} (erfunden)`,
  });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    priceCents: 1500,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Druck (erfunden)',
    deliveryFeeCents: 300,
    minOrderCents: 1500,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
  return { tenantId: tenant.id, itemId, variantId };
}

export async function seedPrinter(
  migrator: DbClient,
  tenantId: string,
  opts: { readonly createdAt: Date; readonly revokedAt?: Date; readonly id?: string },
): Promise<string> {
  return (await seedPrinterWithKey(migrator, tenantId, opts)).deviceId;
}

// Ausweis eines Druckers fuer die CloudPRNT-Route: Geraete-ID und Klartext-Schluessel. Gespeichert ist nur der Hash
// (ADR 0058); den Klartext kennt allein der Test, wie sonst nur der eingerichtete Drucker.
export interface PrinterCredentials {
  readonly deviceId: string;
  readonly token: string;
}

export async function seedPrinterWithKey(
  migrator: DbClient,
  tenantId: string,
  opts: { readonly createdAt: Date; readonly revokedAt?: Date },
): Promise<PrinterCredentials> {
  const token = freshToken();
  const deviceId = await seedDevice(migrator, tenantId, {
    kind: 'printer',
    tokenHash: sha256Hex(token),
    label: 'Drucker Tresen (erfunden)',
    createdAt: opts.createdAt,
    ...(opts.revokedAt === undefined ? {} : { revokedAt: opts.revokedAt }),
  });
  return { deviceId, token };
}

// Ein Druckauftrag, der sich ueber den echten Weg nicht herstellen laesst (z. B. ein Nachdruck oder ein schon
// abgeholter Auftrag), als Eigentuemer unter dem Tenant (RLS bleibt aktiv).
export async function seedPrintJob(
  migrator: DbClient,
  tenantId: string,
  job: {
    readonly orderId: string;
    readonly deviceId: string;
    readonly copyLabel: PrintCopyLabel;
    readonly bonType: PrintBonType;
    readonly status: PrintJobStatus;
    readonly createdAt: Date;
    readonly fetchedAt?: Date;
    readonly confirmedAt?: Date;
  },
): Promise<string> {
  const id = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into print_jobs
         (id, tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status,
          triggered_by, created_at, fetched_at, confirmed_at)
       values ($1, $2, $3, $4, $5, $6, 1, $7, $8, 'manual', $9, $10, $11)`,
      [
        id,
        tenantId,
        job.orderId,
        job.deviceId,
        job.copyLabel,
        job.bonType,
        `seed:${id}`,
        job.status,
        job.createdAt,
        job.fetchedAt ?? null,
        job.confirmedAt ?? null,
      ],
    );
  });
  return id;
}

export type OrderKind = 'delivery' | 'pickup' | 'takeaway';

export interface OrderOptions {
  readonly channel?: 'manual' | 'voice';
  // Fehlt das Feld, ist die Bestellung nicht quittiert (wie im Kern).
  readonly acknowledged?: boolean;
}

export function orderInput(
  restaurant: PrintingRestaurant,
  kind: OrderKind,
  opts: OrderOptions = {},
): CreateOrderInput {
  const channel = opts.channel ?? 'manual';
  const common = {
    channel,
    actor: channel === 'voice' ? 'voice' : STAFF,
    idempotency_key: `print-order-${randomUUID()}`,
    items: [{ item_id: restaurant.itemId, variant_id: restaurant.variantId, quantity: 1 }],
    contact_name: 'Testkunde Druck (erfunden)',
    contact_phone: '+49 30 23125 128',
    ...(opts.acknowledged === undefined ? {} : { acknowledged: opts.acknowledged }),
  } as const;
  if (kind === 'delivery') {
    return {
      ...common,
      order_type: 'delivery',
      delivery_address: { street: 'Probeweg (erfunden)', house_number: '1D', postal_code: POSTAL },
    };
  }
  return { ...common, order_type: kind };
}

export async function placeOrder(
  restaurant: PrintingRestaurant,
  input: CreateOrderInput,
  now: Date,
): Promise<string> {
  const result = await withTenant<CreateOrderResult>(restaurant.tenantId, (tx) =>
    createOrder(tx, input, { now: () => now, newId: () => randomUUID() }),
  );
  if (!result.ok) throw new Error(`createOrder failed: ${result.error}`);
  return result.order_id;
}

export interface PrintJobRow {
  readonly tenant_id: string;
  readonly order_id: string;
  readonly device_id: string;
  readonly copy_label: string;
  readonly bon_type: string;
  readonly revision: number;
  readonly idempotency_key: string;
  readonly status: string;
  readonly triggered_by: string;
}

// Alle Auftraege, die `fluvo_app` unter dem Tenant sieht, nach Exemplar sortiert.
export async function printJobsOf(
  reader: DbClient,
  tenantId: string,
  orderId?: string,
): Promise<readonly PrintJobRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<PrintJobRow>(
      `select tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key,
              status, triggered_by
         from print_jobs
        where ($1::uuid is null or order_id = $1::uuid)
        order by order_id, copy_label`,
      [orderId ?? null],
    );
    return res.rows;
  });
}

export interface PrintJobState {
  readonly id: string;
  readonly order_id: string;
  readonly device_id: string;
  readonly copy_label: string;
  readonly bon_type: string;
  readonly status: string;
  readonly fetched_at: string | null;
  readonly confirmed_at: string | null;
}

// Zustand der Auftraege mit Abhol- und Bestaetigungszeit, gelesen als `fluvo_app` unter dem Tenant (RLS greift),
// aelteste zuerst. Zeiten als ISO-Text in UTC, damit der Vergleich nicht an der Darstellung des Treibers haengt.
export async function printJobStates(
  reader: DbClient,
  tenantId: string,
): Promise<readonly PrintJobState[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<PrintJobState>(
      `select id, order_id, device_id, copy_label, bon_type, status,
              to_json(fetched_at) #>> '{}' as fetched_at,
              to_json(confirmed_at) #>> '{}' as confirmed_at
         from print_jobs
        order by created_at, order_id, copy_label`,
    );
    return res.rows.map((row) => ({
      ...row,
      fetched_at: row.fetched_at === null ? null : new Date(row.fetched_at).toISOString(),
      confirmed_at: row.confirmed_at === null ? null : new Date(row.confirmed_at).toISOString(),
    }));
  });
}

export type OrderEnd = 'cancelled' | 'handed_over' | 'delivered' | 'ended_unpaid';

// Fuehrt eine Bestellung ueber die echten Kern-Befehle in einen Endzustand: Storno, Uebergabe (Abholung/Mitnahme),
// Lieferung oder „nicht abgeholt“. Ohne Zustellung an die Module: Ihre Druckauftraege bleiben, wie sie sind.
export async function endOrder(
  restaurant: PrintingRestaurant,
  orderId: string,
  end: OrderEnd,
  at: Date,
): Promise<void> {
  const deps = { now: () => at, newId: () => randomUUID() };
  const ended = await withTenant(restaurant.tenantId, async (tx) => {
    if (end === 'handed_over' || end === 'delivered') {
      return advanceOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF, to: end }, deps);
    }
    if (end === 'ended_unpaid') {
      return advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: end, reason: 'nicht_abgeholt' },
        deps,
      );
    }
    return cancelOrder(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: STAFF,
        reason: 'kunde_abgesagt',
        idempotency_key: `cancel-${randomUUID()}`,
      },
      deps,
    );
  });
  if (!ended.ok) throw new Error(`ending the order failed: ${ended.error}`);
}

// Die Registry des Servers mit einem Pruef-Modul dahinter, das jedes zugestellte Ereignis der Art `type` (Vorgabe
// `order.created`) festhaelt — so laesst sich genau dieses Ereignis spaeter ein zweites Mal zustellen.
export function serverRegistryWithProbe(
  captured: DispatchedEvent[],
  type: OrderEventType = 'order.created',
): EventRegistry {
  const registry = createModuleRegistry();
  registry.module('probe', (ctx) => {
    ctx.events.on(type, (_tx, event) => {
      captured.push(event);
      return Promise.resolve();
    });
  });
  return registry;
}

// Stellt ein Ereignis noch einmal an die Handler des Druck-Moduls zu, in der Tenant-Transaktion — wie
// der Verteiler nach einem Absturz zwischen Handler und `dispatched`.
export async function redeliverToPrinting(event: DispatchedEvent): Promise<number> {
  const printing = createModuleRegistry()
    .modules()
    .find((module) => module.key === 'printing');
  const handlers = (printing?.handlers ?? []).filter(
    (registered) => registered.type === event.type || registered.type === '*',
  );
  await withTenant(event.tenant_id, async (tx) => {
    for (const registered of handlers) await registered.handler(tx, event);
  });
  return handlers.length;
}

// Stellt die offenen Ereignisse genau dieses Tenants an die Module des Servers zu — so entstehen Druckauftraege
// ueber den echten Weg (`order.created` → Druck-Modul).
export async function deliverPendingEvents(tenantId: string, now: Date): Promise<void> {
  const summary = await runDispatchPass(createModuleRegistry({ now: () => now }), {
    now: () => now,
    listTenants: () => Promise.resolve([tenantId]),
  });
  if (summary.errored !== 0) throw new Error('dispatch pass reported errors');
}

// Bestellung anlegen und sofort an das Druck-Modul zustellen: danach liegen ihre Auftraege `queued`.
export async function placePrintedOrder(
  restaurant: PrintingRestaurant,
  kind: OrderKind,
  now: Date,
): Promise<string> {
  const orderId = await placeOrder(
    restaurant,
    orderInput(restaurant, kind, { acknowledged: true }),
    now,
  );
  await deliverPendingEvents(restaurant.tenantId, now);
  return orderId;
}

// Adresse und Telefon des Restaurants (Bon-Fuss) ueber den Kern-Befehl des Inhabers. Erfundene Werte.
export async function setRestaurantContact(tenantId: string, phone: string): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    setTenantContact(tx, {
      role: 'owner',
      actor: STAFF,
      street_line: 'Probeweg 9 (erfunden)',
      postal_code: '99999',
      city: 'Probestadt (erfunden)',
      phone,
    }),
  );
  if (!result.ok) throw new Error(`setTenantContact failed: ${result.error}`);
}

// Die Antwort auf die Abfrage eines Druckers, wenn das Restaurant genau diesen einen Auftrag hat: Medientyp und
// Auftragskennung, sonst nichts.
export async function offerOfOnlyJob(
  reader: DbClient,
  tenantId: string,
  mediaType: string,
): Promise<{ jobReady: true; mediaTypes: string[]; jobToken: string }> {
  const jobs = await printJobStates(reader, tenantId);
  const [job] = jobs;
  if (job === undefined || jobs.length !== 1) throw new Error('not exactly one print job');
  return { jobReady: true, mediaTypes: [mediaType], jobToken: job.id };
}

// Der Bon, wie er aus dem HEUTIGEN Stand von Bestellung und Restaurant entsteht, als StarPRNT-Bytes. Vergleichswert
// fuer das Abholen: gerendert wird beim Abholen, nicht beim Anlegen des Auftrags. Mit `reprint` der Nachdruck mit
// seinen Zeiten, sonst der Erstdruck; mit `handedOut` der Bon, dessen Auftrag schon einmal abgeholt wurde.
export async function currentReceiptBytes(
  tenantId: string,
  orderId: string,
  copy: ReceiptCopy,
  reprint?: ReprintTimes,
  handedOut?: HandedOut,
): Promise<Uint8Array> {
  return withTenant(tenantId, async (tx) => {
    const detail = await readOrderDetail(tx, orderId);
    if (!detail.ok) throw new Error('order not readable');
    const restaurant = await readTenantProfile(tx);
    const common = {
      order: detail.detail,
      restaurant,
      copy,
      ...(handedOut === undefined ? {} : { handed_out: handedOut }),
    };
    return encodeStarPrnt(
      renderReceipt(
        reprint === undefined
          ? { ...common, bon_type: 'initial' }
          : { ...common, bon_type: 'reprint', reprint },
      ),
    );
  });
}

// Lebenszeichen und gemeldeter Zustand eines Druckers (Migration 0051). Zeiten als ISO-Text in UTC.
export interface PrinterHealthRow {
  readonly last_seen_at: string | null;
  readonly printer_condition: string | null;
  readonly printer_condition_at: string | null;
}

function isoOrNull(value: string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

// Gelesen als `fluvo_app` unter dem Tenant (RLS greift); `undefined`, wenn der Tenant den Drucker nicht sieht.
export async function printerHealthOf(
  reader: DbClient,
  tenantId: string,
  deviceId: string,
): Promise<PrinterHealthRow | undefined> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<PrinterHealthRow>(
      `select to_json(last_seen_at) #>> '{}' as last_seen_at,
              printer_condition,
              to_json(printer_condition_at) #>> '{}' as printer_condition_at
         from devices where id = $1`,
      [deviceId],
    );
    const row = res.rows[0];
    return row === undefined
      ? undefined
      : {
          last_seen_at: isoOrNull(row.last_seen_at),
          printer_condition: row.printer_condition,
          printer_condition_at: isoOrNull(row.printer_condition_at),
        };
  });
}

// Wann der Drucker seinen Zustand zuletzt gemeldet hat (Migration 0051), als ISO-Text; `undefined`, wenn der Tenant den
// Drucker nicht sieht. Gelesen als `fluvo_app` unter dem Tenant.
export async function conditionReportedAtOf(
  reader: DbClient,
  tenantId: string,
  deviceId: string,
): Promise<string | null | undefined> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ reported_at: string | null }>(
      `select to_json(printer_condition_reported_at) #>> '{}' as reported_at
         from devices where id = $1`,
      [deviceId],
    );
    const row = res.rows[0];
    return row === undefined ? undefined : isoOrNull(row.reported_at);
  });
}

// Setzt Lebenszeichen und Zustand eines Druckers so, wie ihn seine letzte Abfrage hinterlassen haette, als Eigentuemer
// unter dem Tenant (RLS bleibt aktiv). Ohne Angabe wurde ein Zustand mit dem letzten Lebenszeichen gemeldet.
export async function setPrinterHealth(
  migrator: DbClient,
  tenantId: string,
  deviceId: string,
  health: {
    readonly lastSeenAt: Date | null;
    readonly condition: PrinterCondition | null;
    readonly conditionAt: Date | null;
    readonly conditionReportedAt?: Date | null;
  },
): Promise<void> {
  const reportedAt =
    health.conditionReportedAt !== undefined
      ? health.conditionReportedAt
      : health.condition === null
        ? null
        : (health.lastSeenAt ?? health.conditionAt);
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `update devices
          set last_seen_at = $1, printer_condition = $2, printer_condition_at = $3,
              printer_condition_reported_at = $4
        where id = $5`,
      [health.lastSeenAt, health.condition, health.conditionAt, reportedAt, deviceId],
    );
  });
}
