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
import { getDb, type Tx } from './pool.js';
import { withTenant } from './with-tenant.js';

// Tenant-agnostische Auth-Resolver (AP-026, Plan B2/B3; ADR 0025 Punkt 2/6, Skill fluvo-multi-tenant
// „Tenant-agnostischer Lookup vor gesetztem Tenant"). Geraete-/Sitzungs-Token sind GLOBAL eindeutig
// (`token_hash`), damit sie den Tenant erst ABLEITEN koennen. Der Lese-Pfad ist eine klar benannte
// Funktion, die Token → Tenant aufloest und danach (im aufrufenden Befehl) `withTenant` betritt — ohne
// eine Rolle mit erhoehten Rechten, die die Zeilen-Sicherheit umginge. Eingabe ist stets der KLARTEXT;
// die Funktion bildet den SHA-256-Hash und sucht ihn.
//
// WIE der Lookup unter FORCE RLS funktioniert (Migration 0008): Die Policy von `devices` und
// `auth_sessions` kennt einen LOOKUP-MODUS — ist `app.auth_token_hash` transaktionslokal gesetzt, ist
// GENAU die Zeile mit diesem Hash lesbar (nur SELECT; Schreiben verlangt weiterhin den Tenant). Der
// Resolver setzt diesen Wert per `set_config(…, true)` in einer eigenen, kurzen Transaktion; am Ende
// verfaellt er (keine Pool-Verbindung traegt ihn weiter). `app.tenant_id` wird dabei NICHT gesetzt —
// kein Platzhalter-Tenant, keine Umgehung. Alles, was ueber die eine Token-Zeile hinausgeht (Rolle aus
// `users`, Widerruf aus `devices`), liest der Resolver DANACH regulaer unter `withTenant(tenant)`.

const TOKEN_HASH_ALGORITHM = 'sha256';

// SHA-256 (hex) eines Klartext-Tokens — die eine Kodierung fuer `devices.token_hash` und
// `auth_sessions.token_hash` (Resolver und Kern-Befehle nutzen dieselbe Funktion). Ein langsames
// Passwort-KDF ist hier nicht noetig: 256 Bit Zufall sind nicht ratbar (ADR 0025 Punkt 2).
export function hashAuthToken(token: string): string {
  return createHash(TOKEN_HASH_ALGORITHM).update(token).digest('hex');
}

// Eine kurze Transaktion im Lookup-Modus: nur die Zeile mit `hash` ist (lesend) sichtbar.
async function inTokenLookup<T>(
  token: string,
  fn: (tx: Tx, hash: string) => Promise<T>,
): Promise<T> {
  const hash = hashAuthToken(token);
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.auth_token_hash', ${hash}, true)`);
    return fn(tx, hash);
  });
}

// Aufgeloestes Geraet: Tenant, Geraete-ID und Art. `null`, wenn das Token unbekannt oder widerrufen ist
// (kein Unterschied nach aussen — keine Existenz-Auskunft).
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
    // Nur Anmelde-Geraete loesen auf. Ein `printer` (CloudPRNT, ADR 0025 Punkt 2) ist in der Tabelle
    // erlaubt, meldet sich aber nie an — fuer ihn gilt dieser Resolver nicht (→ wie unbekannt).
    const kind = DeviceKindSchema.safeParse(row.kind);
    if (!kind.success) return null;
    return { tenant_id: row.tenant_id, device_id: row.id, kind: kind.data };
  });
}

// Rohe Sitzungszeile zum Token — UNABHAENGIG von Ablauf/Ende (fuer `signOut`, das auch eine beendete
// Sitzung als solche erkennen muss). `null`, wenn das Token unbekannt ist.
export interface FoundSession {
  readonly tenant_id: string;
  readonly session_id: string;
  readonly user_id: string;
  readonly device_id: string;
  readonly expires_at: Date;
  readonly ended_at: Date | null;
}

// Zeitstempel kommen aus `tx.execute` als Text, nicht als Date (drizzle reicht die Rohwerte des
// Treibers durch). Deshalb liefert die Abfrage sie als ISO-8601-Text (`to_json … #>> '{}'`), den `Date`
// verlaesslich liest.
type SessionRow = {
  tenant_id: string;
  id: string;
  user_id: string;
  device_id: string;
  expires_at_iso: string;
  ended_at_iso: string | null;
};

export async function findSessionByToken(token: string): Promise<FoundSession | null> {
  return inTokenLookup(token, async (tx, hash) => {
    const res = await tx.execute<SessionRow>(
      sql`select tenant_id, id, user_id, device_id,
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
      expires_at: new Date(row.expires_at_iso),
      ended_at: row.ended_at_iso === null ? null : new Date(row.ended_at_iso),
    };
  });
}

// Aufgeloeste Sitzung: Tenant, Nutzer, Geraet und Rolle. `null`, wenn das Token unbekannt, beendet oder
// (gemessen an `now`) abgelaufen ist, oder wenn das zugehoerige Geraet widerrufen wurde.
export interface ResolvedSession {
  readonly tenant_id: string;
  readonly user_id: string;
  readonly device_id: string;
  readonly role: UserRole;
}

type SessionContextRow = { role: string; active: boolean; revoked: boolean };

export async function resolveSession(token: string, now: Date): Promise<ResolvedSession | null> {
  const found = await findSessionByToken(token);
  if (found === null || found.ended_at !== null) return null;
  // Absoluter 24-h-Deckel (ADR 0025 Punkt 5): abgelaufen heisst erneut PIN. Die Uhr wird hereingereicht.
  if (found.expires_at.getTime() <= now.getTime()) return null;

  // Rolle und Widerruf regulaer unter dem abgeleiteten Tenant lesen (RLS, kein Lookup-Modus mehr).
  // `role` kommt per JOIN aus `users`, nicht aus der Sitzungszeile (genehmigte Abweichung, Jarvis
  // 2026-10-13). Eine deaktivierte Person (`active=false`) oder ein widerrufenes Geraet beendet die
  // Gueltigkeit sofort — die Sitzungszeile selbst bleibt als Historie unveraendert.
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
    };
  });
}

// Tenant-agnostisch aufgeloeste Einladung (AP-027, Plan B2; ADR 0026 Teilentscheidung 4). Loest ein
// Klartext-Einladungs-Token GLOBAL (ueber den SHA-256-Hash) zu der rohen Einladungszeile auf — oder
// `null` (unbekannt). Ablauf/Verbrauch (`expires_at`/`used_at`) wertet der aufrufende Befehl
// `redeemInvitation` DANACH unter `withTenant` aus (nicht hier), damit das Einlösen atomar bleibt und
// nach aussen keinen Unterschied zwischen unbekannt/abgelaufen/verbraucht zeigt.
export interface ResolvedInvitation {
  readonly tenant_id: string;
  readonly invitation_id: string;
  readonly user_id: string;
  readonly purpose: InvitationPurpose;
  readonly expires_at: Date;
  readonly used_at: Date | null;
}

// Zeitstempel als ISO-Text (siehe `SessionRow`): `tx.execute` reicht Rohwerte des Treibers durch.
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
