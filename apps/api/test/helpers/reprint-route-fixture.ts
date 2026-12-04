import { randomBytes, randomUUID } from 'node:crypto';
import {
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import type { PrintCopyLabel } from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import type { ApiDeps } from '../../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './auth-fixture.js';
import {
  placePrintedOrder,
  POSTAL,
  seedPrinter,
  type OrderKind,
  type PrintingRestaurant,
} from './printing-fixture.js';
import { printNextJob } from './reprint-fixture.js';

// Helfer der Tests von `POST /api/orders/:id/reprint`: ein Restaurant mit angemeldeter Person, Karte, Liefergebiet und
// auf Wunsch einem Drucker; Bestellungen ueber den echten Kern-Befehl, Erstdrucke ueber die Warteschlange des
// Druck-Moduls; Lesen als `fluvo_app` unter dem Tenant (RLS greift). Erfundene, erkennbar unechte Testdaten.

// Dienstag, 12:00 Berlin.
export const NOW = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

export const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

// Name und Rufnummer der Bestellungen aus `orderInput`; sie duerfen weder in Antwort noch Log stehen.
export const CUSTOMER_TEXTS = ['Testkunde Druck (erfunden)', '+49 30 23125 128', '23125 128'];

export interface ReprintRestaurant {
  readonly session: SessionFixture;
  readonly restaurant: PrintingRestaurant;
  readonly tenantId: string;
  // `null`: das Restaurant hat keinen Drucker.
  readonly printer: string | null;
}

export async function seedReprintRestaurant(
  migrator: DbClient,
  opts: { readonly role?: 'owner' | 'annahme'; readonly printer?: boolean } = {},
): Promise<ReprintRestaurant> {
  const session = await seedSignedInSession(migrator, { role: opts.role ?? 'annahme', now: NOW });
  const tenantId = session.tenantId;
  const tree = await seedMenuTree(migrator, tenantId);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    priceCents: 1500,
  });
  const zone = await seedDeliveryZone(migrator, tenantId, {
    name: 'Zone Nachdruck (erfunden)',
    deliveryFeeCents: 300,
    minOrderCents: 1500,
  });
  await seedDeliveryZonePostalCode(migrator, tenantId, zone, POSTAL);
  const printer =
    opts.printer === false
      ? null
      : await seedPrinter(migrator, tenantId, { createdAt: PRINTER_ADDED });
  return { session, restaurant: { tenantId, itemId, variantId }, tenantId, printer };
}

// Eine quittierte Bestellung, deren Erstdruck schon durch ist: Kein Exemplar hat einen offenen Auftrag.
export async function printedOrder(f: ReprintRestaurant, kind: OrderKind): Promise<string> {
  const orderId = await placePrintedOrder(f.restaurant, kind, NOW);
  if (f.printer === null) return orderId;
  const copies = kind === 'delivery' ? 2 : 1;
  for (let i = 0; i < copies; i += 1) await printNextJob(f.tenantId, f.printer, NOW);
  return orderId;
}

export function revokePrinter(migrator: DbClient, f: ReprintRestaurant): Promise<void> {
  const printer = f.printer;
  if (printer === null) throw new Error('test: restaurant has no printer');
  return runAsTenant(migrator, f.tenantId, async () => {
    await migrator.query(`update devices set revoked_at = $1 where id = $2`, [NOW, printer]);
  });
}

export interface Answer {
  readonly statusCode: number;
  readonly text: string;
  readonly json: unknown;
}

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

export async function send(
  url: string,
  opts: {
    readonly payload?: Record<string, unknown>;
    readonly headers?: Record<string, string>;
    readonly lines?: string[];
  } = {},
): Promise<Answer> {
  const app = buildApp({
    deps,
    ...(opts.lines === undefined ? {} : { log: collectingLog(opts.lines) }),
  });
  try {
    const res = await app.inject({
      method: 'POST',
      url,
      ...(opts.headers === undefined ? {} : { headers: opts.headers }),
      ...(opts.payload === undefined ? {} : { payload: opts.payload }),
    });
    let json: unknown = null;
    try {
      json = res.json();
    } catch {
      // Eine Antwort ohne JSON bleibt `null`; der Test prüft dann den Status.
      json = null;
    }
    return { statusCode: res.statusCode, text: res.body, json };
  } finally {
    await app.close();
  }
}

// Ein Lesezugriff angemeldet als die Person des Restaurants, etwa das Detail einer Bestellung.
export async function read(url: string, cookie: string): Promise<Answer> {
  const app = buildApp({ deps });
  try {
    const res = await app.inject({ method: 'GET', url, headers: { cookie } });
    let json: unknown = null;
    try {
      json = res.json();
    } catch {
      // Eine Antwort ohne JSON bleibt `null`; der Test prüft dann den Status.
      json = null;
    }
    return { statusCode: res.statusCode, text: res.body, json };
  } finally {
    await app.close();
  }
}

export function reprintBody(
  copy: PrintCopyLabel | string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { copy_label: copy, idempotency_key: `reprint-route-${randomUUID()}`, ...extra };
}

// Ein Tipp auf „Nachdruck“ ueber die Route, angemeldet als die Person des Restaurants.
export function askReprint(
  f: ReprintRestaurant,
  orderId: string,
  payload: Record<string, unknown>,
  lines?: string[],
): Promise<Answer> {
  return send(`/api/orders/${orderId}/reprint`, {
    headers: { cookie: f.session.cookie },
    payload,
    ...(lines === undefined ? {} : { lines }),
  });
}

export interface ReprintedEvent {
  readonly id: string;
  readonly actor: string;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
}

// Die `order.reprinted`-Ereignisse einer Bestellung, aelteste zuerst.
export function reprintedEventsOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly ReprintedEvent[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<ReprintedEvent>(
      `select id, actor, payload, idempotency_key from order_events
        where order_id = $1 and type = 'order.reprinted' order by seq`,
      [orderId],
    );
    return res.rows;
  });
}

// Alle Ereignisse des Tenants: Eine Ablehnung darf nirgends etwas schreiben.
export async function eventCountOf(reader: DbClient, tenantId: string): Promise<number> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ n: string }>(`select count(*)::text as n from order_events`);
    return Number(res.rows[0]?.n ?? '0');
  });
}
