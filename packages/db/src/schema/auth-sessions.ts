import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { devices } from './devices.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Anmelde-Sitzung an einem Geraet (AP-026, ADR 0025 Punkt 1/5/7). Der Auth-Zustand am Geraet —
// getrennt von der Kassen-/Personenschicht `staff_shifts` (eine Person kann die Sitzung am Geraet
// verlieren, ihre Schicht bleibt offen). Klasse a/Beschaeftigtenbezug ueber `user_id`, kurze Frist.
//
// Das Sitzungs-Token (32 Byte Zufall, base64url, im HttpOnly-Cookie) liegt NUR als SHA-256-Hex-Hash
// in `token_hash` — GLOBAL eindeutig, weil der preHandler den Tenant aus der Sitzung erst ableitet
// (`resolveSession`, tenant-agnostisch, ohne Umgehung der Zeilen-Sicherheit; Lookup-Modus der Policy,
// Migration 0008).
//
// Genau EINE aktive Sitzung je Geraet (partieller Unique `ended_at is null`, FA-19-T5): Meldet sich
// eine andere Person an, wird die bestehende Sitzung mit `end_reason='replaced'` beendet. Keine
// Auto-Abmeldung bei Inaktivitaet; `expires_at = created_at + 24 h` ist der absolute Deckel (Punkt 5).
// `role` steht NICHT hier, sondern kommt per JOIN aus `users` (genehmigte Abweichung von ADR 0025
// Punkt 7, Jarvis 2026-10-13) — eine Definition je Datenform, kein veralteter Rollen-Schnappschuss.
//
// Laufzeitrolle: SELECT/INSERT + SPALTENBESCHRAENKTES UPDATE (ended_at, end_reason); kein DELETE.
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endReason: text('end_reason'),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: eine Sitzung zeigt nie auf Person/Geraet eines fremden Tenants.
    foreignKey({
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.deviceId],
      foreignColumns: [devices.tenantId, devices.id],
    }),
    unique('auth_sessions_tenant_id_id_uq').on(t.tenantId, t.id),
    // GLOBAL eindeutig — bewusst OHNE tenant_id (tenant-agnostischer Lookup, s. o.).
    unique('auth_sessions_token_hash_uq').on(t.tokenHash),
    // Genau eine aktive Sitzung je Geraet (FA-19-T5). Partiell, damit beendete Sitzungen desselben
    // Geraets als Historie nebeneinander bestehen.
    uniqueIndex('auth_sessions_device_active_uq')
      .on(t.tenantId, t.deviceId)
      .where(sql`ended_at is null`),
    // Grund nur aus der Literal-Union. `expired` ist heute reserviert: der 24-h-Deckel wirkt LESEND in
    // `resolveSession` (`expires_at <= now` → ungueltig), die Zeile wird dabei NICHT markiert — eine
    // abgelaufene Sitzung kann also `ended_at = null` tragen. Deshalb kein Kopplungs-CHECK
    // ended_at ↔ end_reason.
    check('auth_sessions_end_reason_ck', sql`end_reason in ('replaced', 'signed_out', 'expired')`),
    check('auth_sessions_expires_after_created_ck', sql`expires_at > created_at`),
  ],
);
