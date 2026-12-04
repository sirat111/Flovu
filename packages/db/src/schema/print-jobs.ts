import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { devices } from './devices.js';
import { orderRevisions } from './order-revisions.js';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Druckauftrag (ADR 0056 Punkt 6): welche Bestellung, welcher Drucker, welches Exemplar, welche Bon-Art und Fassung,
// welcher Schluessel, welcher Zustand. Nur Kennungen — keine Personendaten und kein gerenderter Bon, der entsteht erst
// beim Abholen (Regel 8). Die Werte der CHECKs sind dieselben wie in `@fluvo/schemas` (print-job.ts).
//
// Die Laufzeitrolle legt Aufträge an und ändert nur Zustand, Abhol- und Bestätigungszeit und die gedruckte Fassung;
// gelöscht wird nie, ein zurückgezogener Auftrag bleibt als Spur.
export const printJobs = pgTable(
  'print_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    // Feste Art fuer den zusammengesetzten Fremdschluessel: Ziel ist immer ein Drucker desselben Tenants.
    deviceKind: text('device_kind').notNull().default('printer'),
    copyLabel: text('copy_label').notNull(),
    bonType: text('bon_type').notNull(),
    // Die Fassung beim Anlegen des Auftrags.
    revision: integer('revision').notNull(),
    // Die Fassung, aus der der Bon beim Abholen entstand (Migration 0052); leer, solange nichts abgeholt ist. Ein
    // geänderter Bon markiert gegen sie, nicht gegen die Fassung beim Anlegen.
    renderedRevision: integer('rendered_revision'),
    // Bis zu welchem Ereignis der Bestellung der Bon beim Abholen reichte (Migration 0052); leer davor.
    renderedEventSeq: bigint('rendered_event_seq', { mode: 'number' }),
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').notNull().default('queued'),
    triggeredBy: text('triggered_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'print_jobs_tenant_order_fk',
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    // Gedruckt wird immer eine bestehende Fassung der Bestellung.
    foreignKey({
      name: 'print_jobs_tenant_order_revision_fk',
      columns: [t.tenantId, t.orderId, t.revision],
      foreignColumns: [orderRevisions.tenantId, orderRevisions.orderId, orderRevisions.revision],
    }),
    // Gedruckt wurde eine bestehende Fassung DERSELBEN Bestellung.
    foreignKey({
      name: 'print_jobs_tenant_order_rendered_revision_fk',
      columns: [t.tenantId, t.orderId, t.renderedRevision],
      foreignColumns: [orderRevisions.tenantId, orderRevisions.orderId, orderRevisions.revision],
    }),
    foreignKey({
      name: 'print_jobs_tenant_printer_fk',
      columns: [t.tenantId, t.deviceId, t.deviceKind],
      foreignColumns: [devices.tenantId, devices.id, devices.kind],
    }),
    // Derselbe Schluessel legt keinen zweiten Auftrag an (Doppeltipp), auch nachdem der erste gedruckt ist.
    unique('print_jobs_tenant_idempotency_uq').on(t.tenantId, t.idempotencyKey),
    // Hoechstens ein offener Auftrag je Bestellung und Exemplar, ueber alle Drucker; Nachdrucke erst danach.
    uniqueIndex('print_jobs_open_copy_uq')
      .on(t.tenantId, t.orderId, t.copyLabel)
      .where(sql`status in ('queued', 'fetched')`),
    // Der neueste Auftrag eines Exemplars, fuer den Druckzustand (Migration 0051).
    index('print_jobs_copy_newest_idx').on(
      t.tenantId,
      t.orderId,
      t.copyLabel,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    // Die fehlgeschlagenen Auftraege der letzten Stunden fuer den Druckzustand, ohne jeden Auftrag des Restaurants zu
    // lesen (Migration 0051).
    index('print_jobs_failed_recent_idx')
      .on(t.tenantId, t.createdAt)
      .where(sql`status = 'failed'`),
    check('print_jobs_device_kind_ck', sql`device_kind = 'printer'`),
    check('print_jobs_copy_label_ck', sql`copy_label in ('station', 'fahrer_kunde', 'single')`),
    check('print_jobs_bon_type_ck', sql`bon_type in ('initial', 'changed', 'reprint')`),
    check('print_jobs_triggered_by_ck', sql`triggered_by in ('ack', 'timeout', 'manual')`),
    check(
      'print_jobs_status_ck',
      sql`status in ('queued', 'fetched', 'printed', 'failed', 'withdrawn')`,
    ),
    check('print_jobs_revision_ck', sql`revision > 0`),
    // Wie IdempotencyKeySchema: technische Kennung, nie Rufnummer oder Freitext.
    check('print_jobs_idempotency_key_ck', sql`idempotency_key ~ '^[A-Za-z0-9._:-]{1,200}$'`),
  ],
);
