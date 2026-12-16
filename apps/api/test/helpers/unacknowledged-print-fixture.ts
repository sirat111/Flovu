import {
  acknowledgeOrder,
  createOrderFromQuote,
  runDispatchPass,
  runTimerPass,
  saveOrderQuote,
  type EventRegistry,
  type TimerPassSummary,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { DispatchedEvent } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { createModuleRegistry, type ModuleRegistryOptions } from '../../src/modules.js';
import {
  orderInput,
  placeOrder,
  POSTAL,
  STAFF,
  type OrderKind,
  type PrintingRestaurant,
} from './printing-fixture.js';

// Helfer der Tests zum Druck ohne Quittieren (FA-06 2a): Bestellungen wie von der Telefon-KI, der Takt `print_timeout`
// und der Verteiler ueber die Registry des Servers, die Uhr hereingereicht. Die Datenbank gehoert allen Testdateien
// gemeinsam: Takt und Verteiler sehen deshalb immer nur die genannten Restaurants. Erfundene Testdaten.

export const ORDERED = new Date('2026-10-06T10:00:00.000Z');
export const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
export const DUE_MS = 120_000;
export const MINUTE_MS = 60_000;
export const PRINT_TIMER = 'print_timeout';
export const PRINTED_EVENT = 'order.printed_unacknowledged';

// Kontaktdaten aus `orderInput`; erscheinen nie in einer Logzeile oder Meldung.
export const CONTACT_NAME = 'Testkunde Druck (erfunden)';
export const CONTACT_PHONE_DIGITS = '493023125128';

export function afterOrder(ms: number): Date {
  return new Date(ORDERED.getTime() + ms);
}

function depsAt(at: Date) {
  return { now: () => at, newId: () => randomUUID() };
}

// Die Registry des Servers, deren Druck-Takt nur die genannten Restaurants sieht. `captured` haelt die zugestellten
// Ereignisse des Drucks ohne Quittieren fest, damit ein Test eines erneut zustellen kann.
export function printRegistry(
  tenantIds: readonly string[],
  options: ModuleRegistryOptions = {},
  captured: DispatchedEvent[] = [],
): EventRegistry {
  const registry = createModuleRegistry({
    ...options,
    printing: { listTenants: () => Promise.resolve([...tenantIds]) },
  });
  registry.module('probe', (ctx) => {
    ctx.events.on(PRINTED_EVENT, (_tx, event) => {
      captured.push(event);
      return Promise.resolve();
    });
  });
  return registry;
}

// Ein Durchlauf des Druck-Takts. Fehlt der Takt oder scheitert ein Restaurant, scheitert der Test: Sonst waere „druckt
// nichts“ auch dann erfuellt, wenn gar nichts lief.
export async function timerPass(registry: EventRegistry, at: Date): Promise<TimerPassSummary> {
  const summary = await runTimerPass(registry, { now: () => at, names: [PRINT_TIMER] });
  if (!summary.runs.some((run) => run.timer === PRINT_TIMER && run.tenants > 0)) {
    throw new Error(`the timer ${PRINT_TIMER} did not run`);
  }
  if (summary.failures.length > 0) {
    throw new Error(`the timer ${PRINT_TIMER} failed: ${JSON.stringify(summary.failures)}`);
  }
  return summary;
}

export async function dispatchPass(
  registry: EventRegistry,
  tenantIds: readonly string[],
  at: Date,
): Promise<void> {
  const summary = await runDispatchPass(registry, {
    now: () => at,
    listTenants: () => Promise.resolve([...tenantIds]),
  });
  if (summary.errored !== 0) throw new Error('dispatch pass reported errors');
}

// Takt und Zustellung hintereinander, wie im laufenden Server.
export async function timerAndDispatch(
  registry: EventRegistry,
  tenantIds: readonly string[],
  at: Date,
): Promise<TimerPassSummary> {
  const summary = await timerPass(registry, at);
  await dispatchPass(registry, tenantIds, at);
  return summary;
}

// Nicht quittiert, Kanal `voice`. Ihr `order.created` stellt erst der naechste Verteiler-Durchlauf zu.
export function placeAiOrder(
  restaurant: PrintingRestaurant,
  kind: OrderKind,
  at: Date = ORDERED,
): Promise<string> {
  return placeOrder(restaurant, orderInput(restaurant, kind, { channel: 'voice' }), at);
}

// Eine KI-Bestellung aus einem vorgelesenen Angebot, mit den Minuten, die der Gast gehoert hat (ADR 0070).
export async function placeQuotedOrder(
  restaurant: PrintingRestaurant,
  kind: 'delivery' | 'pickup',
  at: Date = ORDERED,
): Promise<{ readonly orderId: string; readonly minutes: number }> {
  const conversation = randomUUID();
  const common = {
    items: [{ item_id: restaurant.itemId, variant_id: restaurant.variantId, quantity: 1 }],
    contact_name: CONTACT_NAME,
    contact_phone: '+49 30 23125 128',
  };
  const quote = await withTenant(restaurant.tenantId, (tx) =>
    saveOrderQuote(
      tx,
      {
        conversation_ref: conversation,
        actor: 'voice',
        draft:
          kind === 'delivery'
            ? {
                ...common,
                order_type: 'delivery',
                delivery_address: {
                  street: 'Probeweg (erfunden)',
                  house_number: '1D',
                  postal_code: POSTAL,
                },
              }
            : { ...common, order_type: 'pickup' },
      },
      depsAt(at),
    ),
  );
  if (!quote.ok) throw new Error(`saveOrderQuote failed: ${quote.error}`);
  if (quote.promised_minutes === null) throw new Error('the quote promised no minutes');
  const created = await withTenant(restaurant.tenantId, (tx) =>
    createOrderFromQuote(
      tx,
      {
        quote_id: quote.quote_id,
        conversation_ref: conversation,
        actor: 'voice',
        channel: 'voice',
      },
      depsAt(at),
    ),
  );
  if (!created.ok) throw new Error(`createOrderFromQuote failed: ${created.error}`);
  return { orderId: created.order_id, minutes: quote.promised_minutes };
}

export async function acknowledge(
  restaurant: PrintingRestaurant,
  orderId: string,
  at: Date,
): Promise<void> {
  const result = await withTenant(restaurant.tenantId, (tx) =>
    acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF }, depsAt(at)),
  );
  if (!result.ok || !result.changed) throw new Error('acknowledgeOrder did not acknowledge');
}

// Die Ereignisse einer Bestellung in der Reihenfolge des Protokolls, gelesen als `fluvo_app` unter dem Tenant.
export async function eventTypesOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly string[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ type: string }>(
      `select type from order_events where order_id = $1 order by seq`,
      [orderId],
    );
    return res.rows.map((row) => row.type);
  });
}

export async function orderHeadOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<{ readonly status: string; readonly acknowledged: boolean } | undefined> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ status: string; acknowledged: boolean }>(
      `select status, acknowledged from orders where id = $1`,
      [orderId],
    );
    return res.rows[0];
  });
}

export async function revokePrinter(
  migrator: DbClient,
  tenantId: string,
  printer: string,
  at: Date,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(`update devices set revoked_at = $1 where id = $2`, [at, printer]);
  });
}

// Alles, was waehrend `run` auf die Konsole geht, als Text; geschrieben wird dabei nichts.
export async function consoleOutputOf(run: () => Promise<void>): Promise<string> {
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    await run();
    return [...err.mock.calls, ...out.mock.calls].map(([chunk]) => String(chunk)).join('\n');
  } finally {
    err.mockRestore();
    out.mockRestore();
  }
}
