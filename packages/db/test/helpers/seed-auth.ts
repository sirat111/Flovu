import { randomUUID, createHash, randomBytes } from 'node:crypto';
import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';

// Test-Seeds der AP-026-Auth-Tabellen (`users`, `devices`, `auth_sessions`, `auth_attempts`) als
// Eigentuemer-Rolle (`fluvo_migrator`) UNTER Tenant-Kontext (`runAsTenant` setzt `app.tenant_id`), damit
// die RLS-Policy aktiv bleibt (FORCE gilt auch fuer den Eigentuemer). Erfundene, erkennbar unechte
// Testdaten; keine echten Personendaten (nur IDs, unverfaengliche Anzeigenamen).
//
// Diese Helfer sprechen die Tabellen per ROHEM SQL an (Produktions-Pfad sind die Kern-Befehle). In
// Phase 2 existieren die Tabellen noch nicht → die Seeds scheitern mit 42P01 (Tabelle fehlt), was die
// darauf aufbauenden Tests aus dem RICHTIGEN Grund rot macht.

// SHA-256 eines Klartext-Tokens als Hex — dieselbe Form, die die Resolver/Befehle fuer `token_hash`
// erwarten. Der Test legt damit die erwartete Kodierung fest (Verhalten, nicht Umsetzung).
export function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Ein zufaelliges Klartext-Token (base64url aus 32 Byte) — erfundene Testdaten.
export function freshToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function seedUser(
  migrator: Client,
  tenantId: string,
  opts: {
    readonly role: 'owner' | 'annahme';
    readonly pinHash: string | null;
    readonly displayName?: string;
    readonly email?: string | null;
    readonly active?: boolean;
  },
): Promise<string> {
  const userId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into users (id, tenant_id, role, display_name, pin_hash, email, active, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, now())`,
      [
        userId,
        tenantId,
        opts.role,
        opts.displayName ?? 'Testperson (erfunden)',
        opts.pinHash,
        opts.email ?? null,
        opts.active ?? true,
      ],
    );
  });
  return userId;
}

export async function seedDevice(
  migrator: Client,
  tenantId: string,
  opts: {
    // `printer` ist in der Tabelle erlaubt (CHECK), aber kein Anmelde-Geraet — Seeds brauchen ihn fuer
    // den Negativfall „Drucker-Token meldet sich an" (Review AP-026 R1, T6).
    readonly kind: 'annahme_tablet' | 'owner_phone' | 'printer';
    readonly tokenHash: string;
    readonly revokedAt?: Date | null;
  },
): Promise<string> {
  const deviceId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into devices (id, tenant_id, kind, token_hash, revoked_at, last_seen_at, created_at)
       values ($1, $2, $3, $4, $5, null, now())`,
      [deviceId, tenantId, opts.kind, opts.tokenHash, opts.revokedAt ?? null],
    );
  });
  return deviceId;
}

// AP-027: seedt eine `invitations`-Zeile als Eigentuemer-Rolle UNTER Tenant-Kontext (RLS bleibt aktiv).
// Roher SQL-Pfad (Produktions-Pfad ist `createInvitation`). In Phase 2 existiert die Tabelle noch nicht
// → der Seed scheitert mit 42P01 (Tabelle fehlt), was die darauf bauenden Tests aus dem RICHTIGEN Grund
// rot macht.
export async function seedInvitation(
  migrator: Client,
  tenantId: string,
  opts: {
    readonly purpose: 'owner_setup' | 'owner_reset';
    readonly userId: string;
    readonly tokenHash: string;
    readonly expiresAt: Date;
    readonly usedAt?: Date | null;
    readonly createdBy?: string | null;
    // Festes `created_at` (Standard: now()) — fuer den Tiebreaker-Test „identisches created_at".
    readonly createdAt?: Date;
    // Feste id (Standard: zufaellig) — damit ein Test die Zeilenordnung (created_at, id) kennt.
    readonly id?: string;
  },
): Promise<string> {
  const invitationId = opts.id ?? randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into invitations
         (id, tenant_id, purpose, user_id, token_hash, expires_at, used_at, created_by, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))`,
      [
        invitationId,
        tenantId,
        opts.purpose,
        opts.userId,
        opts.tokenHash,
        opts.expiresAt,
        opts.usedAt ?? null,
        opts.createdBy ?? null,
        opts.createdAt ?? null,
      ],
    );
  });
  return invitationId;
}

export async function seedSession(
  migrator: Client,
  tenantId: string,
  opts: {
    readonly userId: string;
    readonly deviceId: string;
    readonly tokenHash: string;
    readonly createdAt: Date;
    readonly expiresAt: Date;
    readonly endedAt?: Date | null;
    readonly endReason?: 'replaced' | 'signed_out' | 'expired' | null;
  },
): Promise<string> {
  const sessionId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into auth_sessions
         (id, tenant_id, user_id, device_id, token_hash, created_at, expires_at, ended_at, end_reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        sessionId,
        tenantId,
        opts.userId,
        opts.deviceId,
        opts.tokenHash,
        opts.createdAt,
        opts.expiresAt,
        opts.endedAt ?? null,
        opts.endReason ?? null,
      ],
    );
  });
  return sessionId;
}
