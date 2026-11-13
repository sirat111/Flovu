import { randomUUID } from 'node:crypto';
import {
  createEventRegistry,
  DISPATCH_MAX_ATTEMPTS,
  dispatchRetryDelayMs,
  runDispatchPass,
  type DispatchPassDeps,
} from '@fluvo/core';
import { appendOrderEvent, sql, withTenant, type OrderEventInput, type Tx } from '@fluvo/db';
import {
  runAsTenant,
  seedOrder,
  seedTenant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import type { OrderEventType } from '@fluvo/schemas';

// Gemeinsame Helfer der Verteiler-Tests (ADR 0056). Ereignisse entstehen ueber den echten Schreibweg
// `appendOrderEvent` unter `withTenant`, damit jede Outbox-Zeile so aussieht wie im Betrieb. Gelesen
// wird als Laufzeitrolle `fluvo_app` unter dem Tenant (RLS greift). Erfundene Testdaten.

// Andere Testdateien schreiben in der geteilten Datenbank gleichzeitig eigene offene Outbox-Zeilen und
// pruefen sie auf `pending`. Ein Durchlauf ueber den echten Rundblick wuerde sie mitverteilen; die
// Tests reichen deshalb die Tenant-Liste herein und bleiben in ihren eigenen, frischen Tenants.
export function passDeps(
  at: Date,
  tenantIds: readonly string[],
  extra: Partial<DispatchPassDeps> = {},
): DispatchPassDeps {
  return {
    now: () => at,
    listTenants: () => Promise.resolve(tenantIds),
    ...extra,
  };
}

export function secondsAfter(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

// Die Zeitpunkte, zu denen ein immer wieder scheiterndes Ereignis versucht wird: der erste bei `base`,
// jeder weitere genau dann, wenn die ansteigende Wartezeit nach dem vorigen Fehlschlag um ist.
export function retrySchedule(base: Date): readonly Date[] {
  const times: Date[] = [base];
  for (let failed = 1; failed < DISPATCH_MAX_ATTEMPTS; failed += 1) {
    const previous = times[failed - 1] ?? base;
    times.push(new Date(previous.getTime() + dispatchRetryDelayMs(failed)));
  }
  return times;
}

export async function freshTenant(migrator: DbClient, label: string): Promise<SeededTenant> {
  return seedTenant(migrator, { name: `Test-Pizzeria ${label} ${randomUUID()} (erfunden)` });
}

export interface RecordedEvent {
  readonly id: string;
  readonly seq: number | null;
}

export async function recordEvent(
  tenantId: string,
  input: OrderEventInput,
): Promise<RecordedEvent> {
  const result = await withTenant(tenantId, (tx) => appendOrderEvent(tx, input));
  if (result.status !== 'recorded') throw new Error('recordEvent: event was not recorded');
  return { id: result.id, seq: result.seq };
}

// Eine Bestellung mit Ereignissen in der angegebenen Reihenfolge; `seq` laeuft 1, 2, 3, …
export async function seedOrderWithEvents(
  migrator: DbClient,
  tenantId: string,
  types: readonly OrderEventType[],
): Promise<{ readonly orderId: string; readonly eventIds: readonly string[] }> {
  const orderId = await seedOrder(migrator, tenantId, randomUUID());
  const eventIds: string[] = [];
  for (const type of types) {
    const event = await recordEvent(tenantId, { type, order_id: orderId, actor: 'system' });
    eventIds.push(event.id);
  }
  return { orderId, eventIds };
}

// Ein Ereignis ohne Bestellbezug (`order_id`/`seq` null).
export async function recordUnboundEvent(tenantId: string): Promise<string> {
  const event = await recordEvent(tenantId, { type: 'consent.recorded', actor: 'system' });
  return event.id;
}

// Treibt die Bestellung ueber den echten Verteiler in den Endzustand „aelteres Ereignis endgueltig
// gescheitert, juengere blockiert": Der Handler scheitert an den genannten Ereignissen und stellt alle
// anderen zu, je Stunde ein Durchlauf (jeder Versuch ist faellig, egal wie lang die Wartezeit ist),
// danach ein weiterer, der die juengeren beendet. Gibt den Zeitpunkt nach dem letzten Durchlauf zurueck.
export async function failForGood(
  tenantId: string,
  failingEventIds: readonly string[],
  base: Date,
): Promise<Date> {
  const registry = createEventRegistry();
  registry.module('printing', (ctx) => {
    ctx.events.on('*', async (_tx, event) => {
      if (failingEventIds.includes(event.id)) throw new Error('printer queue unavailable');
    });
  });
  let pass = 0;
  for (; pass <= DISPATCH_MAX_ATTEMPTS; pass += 1) {
    await runDispatchPass(registry, passDeps(secondsAfter(base, pass * 3600), [tenantId]));
  }
  return secondsAfter(base, pass * 3600);
}

export interface OutboxState {
  readonly status: string;
  readonly attempts: number;
  readonly last_error_code: string | null;
  readonly next_attempt_at: Date | null;
  readonly dispatched_at: Date | null;
}

export async function outboxState(
  app: DbClient,
  tenantId: string,
  eventId: string,
): Promise<OutboxState | undefined> {
  return runAsTenant(app, tenantId, async () => {
    const res = await app.query<OutboxState>(
      `select status, attempts, last_error_code, next_attempt_at, dispatched_at
         from event_dispatch
        where tenant_id = $1 and event_id = $2`,
      [tenantId, eventId],
    );
    return res.rows[0];
  });
}

// Zustand einer frisch geschriebenen, noch nie versuchten Outbox-Zeile.
export const UNTOUCHED: OutboxState = {
  status: 'pending',
  attempts: 0,
  last_error_code: null,
  next_attempt_at: null,
  dispatched_at: null,
};

type TenantSettingRow = { tenant: string | null };

// Der Tenant, unter dem die hereingereichte Transaktion laeuft.
export async function tenantOfTx(tx: Tx): Promise<string | null> {
  const res = await tx.execute<TenantSettingRow>(
    sql`select nullif(current_setting('app.tenant_id', true), '') as tenant`,
  );
  return res.rows[0]?.tenant ?? null;
}
