import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Registriertes Geraet (ADR 0025). Das Token liegt nur als Hash vor, global eindeutig, weil der
// Tenant erst ueber ihn abgeleitet wird (Lookup-Modus der Policy, Migration 0008).
//
// `printer` ist im CHECK erlaubt, meldet sich aber nie an. Kein fester Ablauf: `revoked_at` sperrt
// ein verlorenes Geraet.
//
// `printer_condition` traegt nur ein Drucker: der Zustand aus seiner letzten lesbaren Abfrage als fluvo-Zustandsart,
// nie der Statuscode oder Text des Geraets (ADR 0058). `printer_condition_at` sagt, seit wann er gilt,
// `printer_condition_reported_at`, wann der Drucker ihn zuletzt gemeldet hat; ohne neue Meldung laeuft er ab
// (Migration 0051).
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    kind: text('kind').notNull(),
    label: text('label'),
    tokenHash: text('token_hash').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    printerCondition: text('printer_condition'),
    printerConditionAt: timestamp('printer_condition_at', { withTimezone: true }),
    printerConditionReportedAt: timestamp('printer_condition_reported_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('devices_tenant_id_id_uq').on(t.tenantId, t.id),
    // Ziel des Fremdschluessels von `print_jobs`: nur ein Drucker desselben Tenants.
    unique('devices_tenant_id_id_kind_uq').on(t.tenantId, t.id, t.kind),
    // Bewusst ohne tenant_id (tenant-agnostischer Lookup).
    unique('devices_token_hash_uq').on(t.tokenHash),
    check('devices_kind_ck', sql`kind in ('annahme_tablet', 'owner_phone', 'printer')`),
    check(
      'devices_printer_condition_ck',
      sql`printer_condition in ('ok', 'paper_out', 'cover_open', 'fault')`,
    ),
    check('devices_printer_condition_kind_ck', sql`printer_condition is null or kind = 'printer'`),
    // Zustand und beide Zeiten gibt es nur zusammen.
    check(
      'devices_printer_condition_at_ck',
      sql`(printer_condition is null) = (printer_condition_at is null)`,
    ),
    check(
      'devices_printer_condition_reported_ck',
      sql`(printer_condition is null) = (printer_condition_reported_at is null)`,
    ),
  ],
);
