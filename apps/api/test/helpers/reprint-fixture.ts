import { cancelOrder, changeOrderNote, requestReprint } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { runAsTenant, type DbClient } from '@fluvo/db/testing';
import { confirmPrintJob, fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import type { PrintCopyLabel } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { STAFF } from './printing-fixture.js';

// Helfer der Nachdruck-Tests (FA-06 4d): der Wunsch ueber den echten Kern-Befehl `requestReprint`, Drucken ueber die
// Warteschlange des Druck-Moduls (Abholen und Bestaetigen wie am Geraet), Lesen als `fluvo_app` unter dem Tenant
// (RLS greift). Erfundene Testdaten.

function depsAt(at: Date) {
  return { now: () => at, newId: () => randomUUID() };
}

// Ein Tipp auf „Nachdruck“ fuer ein Exemplar; jeder Tipp mit eigenem Schluessel.
export async function tapReprint(
  tenantId: string,
  orderId: string,
  copy: PrintCopyLabel,
  at: Date,
): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    requestReprint(
      tx,
      {
        order_id: orderId,
        actor: STAFF,
        copy_label: copy,
        idempotency_key: `reprint-${randomUUID()}`,
      },
      depsAt(at),
    ),
  );
  if (!result.ok || !result.changed) throw new Error('requestReprint did not record a reprint');
}

// Ein juengeres Ereignis derselben Bestellung, das kein Modul liest.
export async function changeNote(tenantId: string, orderId: string, at: Date): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    changeOrderNote(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: STAFF,
        idempotency_key: `note-${randomUUID()}`,
        note: 'Testnotiz (erfunden)',
      },
      depsAt(at),
    ),
  );
  if (!result.ok || !result.changed) throw new Error('changeOrderNote did not record a change');
}

// Storno durch die Annahme ueber den echten Kern-Befehl, ohne Zahlung.
export async function cancelByStaff(tenantId: string, orderId: string, at: Date): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    cancelOrder(
      tx,
      {
        order_id: orderId,
        role: 'annahme',
        actor: STAFF,
        reason: 'kunde_abgesagt',
        idempotency_key: `cancel-${randomUUID()}`,
      },
      depsAt(at),
    ),
  );
  if (!result.ok || !result.changed) throw new Error('cancelOrder did not cancel the order');
}

// Was der Drucker beim naechsten Abholen bekaeme: die Art des Ergebnisses (`job`, `none`, `unprintable`).
export async function nextFetchKind(tenantId: string, deviceId: string, at: Date): Promise<string> {
  const printer = { tenant_id: tenantId, device_id: deviceId };
  const fetched = await withTenant(tenantId, (tx) =>
    fetchNextPrintJob(tx, printer, starCloudPrnt, at),
  );
  return fetched.kind;
}

// Der Drucker holt seinen naechsten Auftrag und bestaetigt ihn als gedruckt, zur Zeit `at`.
export async function printNextJob(tenantId: string, deviceId: string, at: Date): Promise<void> {
  const printer = { tenant_id: tenantId, device_id: deviceId };
  await withTenant(tenantId, async (tx) => {
    const fetched = await fetchNextPrintJob(tx, printer, starCloudPrnt, at);
    if (fetched.kind !== 'job') throw new Error(`no printable job: ${fetched.kind}`);
    const confirmed = await confirmPrintJob(tx, printer, 'printed', at);
    if (confirmed.kind !== 'confirmed') throw new Error('no fetched job to confirm');
  });
}

export interface OutboxRow {
  readonly type: string;
  readonly status: string;
  readonly attempts: number;
}

// Die Outbox-Zeilen einer Bestellung in der Reihenfolge ihrer Ereignisse.
export async function outboxOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly OutboxRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<OutboxRow>(
      `select e.type, d.status, d.attempts
         from event_dispatch d
         join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
        where e.order_id = $1
        order by e.seq`,
      [orderId],
    );
    return res.rows;
  });
}

// Die IDs der `order.reprinted`-Ereignisse einer Bestellung, aelteste zuerst.
export async function reprintedEventIds(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly string[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ id: string }>(
      `select id from order_events where order_id = $1 and type = 'order.reprinted' order by seq`,
      [orderId],
    );
    return res.rows.map((row) => row.id);
  });
}

export interface ReprintJobRow {
  readonly copy_label: string;
  readonly idempotency_key: string;
  readonly status: string;
  readonly created_at: string;
}

// Die Nachdruck-Auftraege einer Bestellung, aelteste zuerst; `created_at` als ISO-Text in UTC.
export async function reprintJobsOf(
  reader: DbClient,
  tenantId: string,
  orderId: string,
): Promise<readonly ReprintJobRow[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<ReprintJobRow>(
      `select copy_label, idempotency_key, status, to_json(created_at) #>> '{}' as created_at
         from print_jobs
        where order_id = $1 and bon_type = 'reprint'
        order by created_at, id`,
      [orderId],
    );
    return res.rows.map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString() }));
  });
}

// Die Warnzeilen des Druck-Moduls mit dem Code `event`, die während `run` auf stderr gehen, als gelesenes JSON. Andere
// Zeilen bleiben draussen; geschrieben wird währenddessen nichts auf die Konsole.
export async function printingWarnings(
  run: () => Promise<void>,
  event = 'print_reprint_skipped',
): Promise<readonly unknown[]> {
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    await run();
    return write.mock.calls
      .map(([chunk]) => String(chunk))
      .filter((line) => line.includes(`"${event}"`))
      .map((line): unknown => JSON.parse(line));
  } finally {
    write.mockRestore();
  }
}
