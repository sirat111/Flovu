import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Ein Anruf der Telefon-KI je Restaurant: Beginn, Ende, Dauer und Ergebnis. Bewusst ohne Rufnummer und ohne
// Transkript (Regel 8). Die Anruf-ID des Anbieters ist global eindeutig: Ein zweites Ereignis zum selben Anruf aendert
// dieselbe Zeile, und eine Anruf-ID eines anderen Restaurants laesst sich nicht uebernehmen.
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    unique('voice_calls_tenant_id_id_uq').on(t.tenantId, t.id),
    // Bewusst ohne tenant_id: dieselbe Anruf-ID gibt es nur einmal.
    unique('voice_calls_provider_call_uq').on(t.provider, t.providerCallId),
    check('voice_calls_provider_ck', sql`provider in ('retell')`),
    check('voice_calls_provider_call_id_ck', sql`provider_call_id ~ '^[A-Za-z0-9_-]{1,128}$'`),
    check('voice_calls_duration_ck', sql`duration_seconds is null or duration_seconds >= 0`),
    check(
      'voice_calls_outcome_ck',
      sql`outcome is null or outcome in ('ordered', 'escalated', 'no_order')`,
    ),
  ],
);
