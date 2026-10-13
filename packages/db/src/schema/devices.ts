import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Registriertes Geraet eines Restaurants (AP-026, K5 `devices`, ADR 0025 Punkt 2/7). Datenklasse c
// (betrieblich, kein Personenbezug). Das Geraete-Token (32 Byte Zufall, base64url) liegt NUR als
// SHA-256-Hex-Hash in `token_hash` — Klartext wird genau einmal bei der Registrierung zurueckgegeben,
// nie gespeichert, nie geloggt.
//
// `token_hash` ist GLOBAL eindeutig (nicht je Tenant): Es ist der tenant-agnostische Nachschlag-
// schluessel, ueber den der Tenant erst ABGELEITET wird (Skill fluvo-multi-tenant, K5 DB 1.4). Der
// Lese-Pfad ist `resolveDeviceByToken` in packages/db — ohne eine Rolle, die die Zeilen-Sicherheit
// umgeht; die RLS-Policy dieser Tabelle kennt dafuer einen Lookup-Modus ueber `app.auth_token_hash`
// (siehe Migration 0008).
//
// `kind`: `annahme_tablet | owner_phone` melden sich an (Zod `DeviceKindSchema`); `printer` (CloudPRNT)
// ist im CHECK erlaubt, aber kein Anmelde-Geraet (ADR 0025 Punkt 2). Kein fester Ablauf — `revoked_at`
// sperrt ein verlorenes Geraet, `last_seen_at` dient der Offline-Erkennung (ADR 0013). `label` ist ein
// optionales Etikett zur Wiedererkennung am Tresen (kein Personenbezug).
//
// Laufzeitrolle: SELECT/INSERT + SPALTENBESCHRAENKTES UPDATE (revoked_at, last_seen_at); kein DELETE.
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Ziel der zusammengesetzten Fremdschluessel (auth_sessions.device_id) → (tenant_id, id).
    unique('devices_tenant_id_id_uq').on(t.tenantId, t.id),
    // GLOBAL eindeutig — bewusst OHNE tenant_id (tenant-agnostischer Lookup, s. o.).
    unique('devices_token_hash_uq').on(t.tokenHash),
    check('devices_kind_ck', sql`kind in ('annahme_tablet', 'owner_phone', 'printer')`),
  ],
);
