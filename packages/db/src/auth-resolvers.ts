import {
  DeviceKindSchema,
  InvitationPurposeSchema,
  UserRoleSchema,
  type DeviceKind,
  type InvitationPurpose,
  type UserRole,
} from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { runInTransaction, type Tx } from './pool.js';
import { withTenant } from './with-tenant.js';

// Tenant-agnostische Auth-Resolver (ADR 0025): Token sind global eindeutig, damit sie den Tenant erst
// ableiten koennen — ohne eine Rolle mit erhoehten Rechten, die RLS umginge.
//
// Lookup-Modus unter FORCE RLS: Ist `app.auth_token_hash` transaktionslokal gesetzt, gibt die Policy
// genau die Zeile mit diesem Hash zum Lesen frei (Schreiben verlangt weiterhin den Tenant).
// `app.tenant_id` wird dabei nicht gesetzt — kein Platzhalter-Tenant. Alles jenseits der Token-Zeile
// wird danach regulaer unter `withTenant` gelesen.

const TOKEN_HASH_ALGORITHM = 'sha256';

// Kein langsames Passwort-KDF noetig: 256 Bit Zufall sind nicht ratbar.
export function hashAuthToken(token: string): string {
  return createHash(TOKEN_HASH_ALGORITHM).update(token).digest('hex');
}

// Eigene kurze Transaktion, damit der Lookup-Wert mit ihr verfaellt und keine Pool-Verbindung ihn
// weitertraegt.
async function inTokenLookup<T>(
  token: string,
  fn: (tx: Tx, hash: string) => Promise<T>,
): Promise<T> {
  const hash = hashAuthToken(token);
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.auth_token_hash', ${hash}, true)`);
    return fn(tx, hash);
  });
}

// `null` fuer unbekannt und widerrufen gleichermassen — keine Existenz-Auskunft.
export interface ResolvedDevice {
  readonly tenant_id: string;
  readonly device_id: string;
  readonly kind: DeviceKind;
}

type DeviceRow = { tenant_id: string; id: string; kind: string };

export async function resolveDeviceByToken(token: string): Promise<ResolvedDevice | null> {
  return inTokenLookup(token, async (tx, hash) => {
    const res = await tx.execute<DeviceRow>(
      sql`select tenant_id, id, kind from devices where token_hash = ${hash} and revoked_at is null`,
    );
    const row = res.rows[0];
    if (row === undefined) return null;
    // Ein `printer` steht in der Tabelle, meldet sich aber nie an → wie unbekannt.
    const kind = DeviceKindSchema.safeParse(row.kind);
    if (!kind.success) return null;
    return { tenant_id: row.tenant_id, device_id: row.id, kind: kind.data };
  });
}

// Ausweis eines Druckers (ADR 0025): Geraete-ID und Token kommen per HTTP Basic, so steht das Token nie in der URL.
// Gefunden wird nur ein nicht widerrufener Drucker, dessen Token-Hash UND ID passen; sonst `null`, ohne Auskunft, was
// nicht passte. Die Anmelde-Lookups weisen Drucker weiter ab (`resolveDeviceByToken`).
export interface ResolvedPrinter {
  readonly tenant_id: string;
  readonly device_id: string;
}

const PrinterIdSchema = z.uuid();

export async function resolvePrinterByCredentials(
  deviceId: string,
  token: string,
): Promise<ResolvedPrinter | null> {
  // Eine ID, die keine UUID ist, kann kein Drucker sein; geprueft vor der Abfrage, damit der Cast nicht wirft.
  const id = PrinterIdSchema.safeParse(deviceId);
  if (!id.success) return null;
  return inTokenLookup(token, async (tx, hash) => {
    const res = await tx.execute<{ tenant_id: string; id: string }>(
      sql`select tenant_id, id from devices
           where token_hash = ${hash} and id = ${id.data}
             and kind = 'printer' and revoked_at is null`,
    );
    const row = res.rows[0];
    return row === undefined ? null : { tenant_id: row.tenant_id, device_id: row.id };
  });
}

// Unabhaengig von Ablauf/Ende, weil `signOut` auch eine beendete Sitzung erkennen muss.
export interface FoundSession {
  readonly tenant_id: string;
  readonly session_id: string;
  readonly user_id: string;
  readonly device_id: string;
  readonly created_at: Date;
  readonly expires_at: Date;
  readonly ended_at: Date | null;
}

// `tx.execute` liefert Zeitstempel als Rohtext des Treibers; die Abfrage formt sie deshalb zu ISO-8601,
// das `Date` verlaesslich liest.
type SessionRow = {
  tenant_id: string;
  id: string;
  user_id: string;
  device_id: string;
  created_at_iso: string;
  expires_at_iso: string;
  ended_at_iso: string | null;
};

export async function findSessionByToken(token: string): Promise<FoundSession | null> {
  return inTokenLookup(token, async (tx, hash) => {
    const res = await tx.execute<SessionRow>(
      sql`select tenant_id, id, user_id, device_id,
                 to_json(created_at) #>> '{}' as created_at_iso,
                 to_json(expires_at) #>> '{}' as expires_at_iso,
                 to_json(ended_at) #>> '{}' as ended_at_iso
            from auth_sessions where token_hash = ${hash}`,
    );
    const row = res.rows[0];
    if (row === undefined) return null;
    return {
      tenant_id: row.tenant_id,
      session_id: row.id,
      user_id: row.user_id,
      device_id: row.device_id,
      created_at: new Date(row.created_at_iso),
      expires_at: new Date(row.expires_at_iso),
      ended_at: row.ended_at_iso === null ? null : new Date(row.ended_at_iso),
    };
  });
}

// `null`, wenn das Token unbekannt, beendet oder abgelaufen ist, die Person deaktiviert oder das Geraet
// widerrufen wurde. `signed_in_at` ist der Zeitpunkt der Anmeldung (created_at der Sitzung).
export interface ResolvedSession {
  readonly tenant_id: string;
  readonly user_id: string;
  readonly device_id: string;
  readonly role: UserRole;
  readonly signed_in_at: Date;
}

type SessionContextRow = { role: string; active: boolean; revoked: boolean };

export async function resolveSession(token: string, now: Date): Promise<ResolvedSession | null> {
  const found = await findSessionByToken(token);
  if (found === null || found.ended_at !== null) return null;
  // Absoluter Deckel (ADR 0025): abgelaufen heisst erneut PIN.
  if (found.expires_at.getTime() <= now.getTime()) return null;

  // Rolle, Aktiv-Status und Widerruf jedes Mal frisch aus `users`/`devices` statt aus der
  // Sitzungszeile: Rollenwechsel, Deaktivierung und Widerruf wirken so sofort.
  return withTenant(found.tenant_id, async (tx) => {
    const res = await tx.execute<SessionContextRow>(sql`
      select u.role, u.active, (d.revoked_at is not null) as revoked
        from users u
        join devices d on d.tenant_id = u.tenant_id and d.id = ${found.device_id}
       where u.id = ${found.user_id}
    `);
    const row = res.rows[0];
    if (row === undefined || !row.active || row.revoked) return null;
    return {
      tenant_id: found.tenant_id,
      user_id: found.user_id,
      device_id: found.device_id,
      role: UserRoleSchema.parse(row.role),
      signed_in_at: found.created_at,
    };
  });
}

// Rohe Einladungszeile (ADR 0026). Ablauf und Verbrauch prueft erst `redeemInvitation` unter
// `withTenant`, damit das Einloesen atomar bleibt und nach aussen unbekannt/abgelaufen/verbraucht
// nicht unterscheidbar sind.
export interface ResolvedInvitation {
  readonly tenant_id: string;
  readonly invitation_id: string;
  readonly user_id: string;
  readonly purpose: InvitationPurpose;
  readonly expires_at: Date;
  readonly used_at: Date | null;
}

// Zeitstempel als ISO-Text, siehe `SessionRow`.
type InvitationRow = {
  tenant_id: string;
  id: string;
  user_id: string;
  purpose: string;
  expires_at_iso: string;
  used_at_iso: string | null;
};

export async function resolveInvitationByToken(token: string): Promise<ResolvedInvitation | null> {
  return inTokenLookup(token, async (tx, hash) => {
    const res = await tx.execute<InvitationRow>(
      sql`select tenant_id, id, user_id, purpose,
                 to_json(expires_at) #>> '{}' as expires_at_iso,
                 to_json(used_at) #>> '{}' as used_at_iso
            from invitations where token_hash = ${hash}`,
    );
    const row = res.rows[0];
    if (row === undefined) return null;
    return {
      tenant_id: row.tenant_id,
      invitation_id: row.id,
      user_id: row.user_id,
      // Der DB-CHECK garantiert die Literal-Union; ein anderer Wert waere ein Programmierfehler → laut.
      purpose: InvitationPurposeSchema.parse(row.purpose),
      expires_at: new Date(row.expires_at_iso),
      used_at: row.used_at_iso === null ? null : new Date(row.used_at_iso),
    };
  });
}
