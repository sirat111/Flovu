import { sql } from 'drizzle-orm';
import {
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
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Ein Anruf der Telefon-KI je Restaurant: Beginn, Ende, Dauer, Ergebnis und die angelegte Bestellung. Bewusst ohne
// Rufnummer und ohne Transkript (Regel 8). Die Anruf-ID des Anbieters ist global eindeutig: Ein zweites Ereignis zum
// selben Anruf aendert dieselbe Zeile, und eine Anruf-ID eines anderen Restaurants laesst sich nicht uebernehmen.
// Nach dem Ende stehen Beginn, Ende und Dauer fest; nur Fehlendes laesst sich einmal nachtragen (Trigger, Migration 0076).
export const voiceCalls = pgTable(
  'voice_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    provider: text('provider').notNull(),
    providerCallId: text('provider_call_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    durationSeconds: integer('duration_seconds'),
    outcome: text('outcome'),
    // Was der Server vor dem Abheben je Anruf entschied (K28), ohne Rufnummer; leer bei Anrufen ohne Webhook.
    webhookDecision: text('webhook_decision'),
    // Die Bestellung, die der Anruf angelegt hat (Messvorgabe ADR 0069); nur bei `outcome = 'ordered'`.
    orderId: uuid('order_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: Ein Anruf nennt nie die Bestellung eines anderen Restaurants.
    foreignKey({
      name: 'voice_calls_tenant_order_fk',
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    // Eine Bestellung gehoert zu hoechstens einem Anruf.
    uniqueIndex('voice_calls_tenant_order_uq')
      .on(t.tenantId, t.orderId)
      .where(sql`order_id is not null`),
    unique('voice_calls_tenant_id_id_uq').on(t.tenantId, t.id),
    // Offene Anrufe je Restaurant nach Beginn (ohne Beginn: Anlage), fuer den Abgleich der Anrufe (Migration 0062,
    // Praedikat verschaerft in 0071). Vor dem Abheben abgelehnte Anrufe (`reject`) bekommen nie ein Ende und zaehlen
    // nicht als offen; sie bleiben aus dem Index und aus dem Abgleich (`unendedCallsBetween`).
    index('voice_calls_tenant_open_idx')
      .on(t.tenantId, sql`coalesce(${t.startedAt}, ${t.createdAt})`)
      .where(sql`${t.endedAt} is null and ${t.webhookDecision} is distinct from 'reject'`),
    // Bewusst ohne tenant_id: dieselbe Anruf-ID gibt es nur einmal.
    unique('voice_calls_provider_call_uq').on(t.provider, t.providerCallId),
    check('voice_calls_provider_ck', sql`provider in ('retell')`),
    check('voice_calls_provider_call_id_ck', sql`provider_call_id ~ '^[A-Za-z0-9_-]{1,128}$'`),
    check('voice_calls_duration_ck', sql`duration_seconds is null or duration_seconds >= 0`),
    check(
      'voice_calls_outcome_ck',
      sql`outcome is null or outcome in ('ordered', 'escalated', 'no_order')`,
    ),
    check(
      'voice_calls_order_outcome_ck',
      sql`order_id is null or (outcome is not null and outcome = 'ordered')`,
    ),
    check(
      'voice_calls_webhook_decision_ck',
      sql`webhook_decision is null or webhook_decision in ('accept_order', 'accept_fallback', 'reject', 'empty')`,
    ),
  ],
);
