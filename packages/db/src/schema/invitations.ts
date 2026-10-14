import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Einmalige, ablaufende Einladung zur Einrichtung des Inhaber-Zugangs (AP-027, K5 `invitations`,
// ADR 0026 Teilentscheidung 3). Datenklasse a (Bezug ueber `user_id`, kurze Frist → Q10). Der
// Einladungs-Token (32 Byte Zufall, base64url) liegt NUR als SHA-256-Hex-Hash in `token_hash`; der
// Klartext wird genau einmal beim Ausstellen zurueckgegeben, nie gespeichert, nie geloggt.
//
// `token_hash` ist GLOBAL eindeutig (nicht je Tenant): Das Einlösen kennt den Tenant noch nicht und
// leitet ihn ueber den Hash erst AB (`resolveInvitationByToken`, Lookup-Modus der Policy ueber
// `app.auth_token_hash` — Muster `devices`/`auth_sessions`, Migration 0008/0009).
//
// `purpose`: `owner_setup | owner_reset` (Zod `InvitationPurposeSchema`), Text mit CHECK statt DB-enum.
// `used_at` ist append-artig: von null auf einen Zeitstempel, nie zurueck — das einmalige Einlösen.
// `created_by` ist der Audit-Akteur als reine ID (`system` fuer den Betreiber-Pfad, `user:<uuid>` aus
// einer Inhaber-Sitzung), nullable fuer Seeds vor jeder Sitzung. Kein CHECK `expires_at > created_at`:
// Tests seeden bewusst bereits abgelaufene Einladungen gegen eine hereingereichte Uhr.
//
// Laufzeitrolle: SELECT/INSERT + SPALTENBESCHRAENKTES UPDATE (used_at); kein DELETE. RLS/Policy/
// Grants setzt die Migration 0009 von Hand.
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    purpose: text('purpose').notNull(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Zusammengesetzt: eine Einladung zeigt nie auf eine Person eines fremden Tenants.
    foreignKey({
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('invitations_tenant_id_id_uq').on(t.tenantId, t.id),
    // GLOBAL eindeutig — bewusst OHNE tenant_id (tenant-agnostischer Lookup, s. o.).
    unique('invitations_token_hash_uq').on(t.tokenHash),
    check('invitations_purpose_ck', sql`purpose in ('owner_setup', 'owner_reset')`),
  ],
);
