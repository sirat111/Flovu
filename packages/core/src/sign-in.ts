import {
  appendOrderEvent,
  hashAuthToken,
  resolveDeviceByToken,
  sql,
  withTenant,
  type Tx,
} from '@fluvo/db';
import {
  SignInInputSchema,
  UserRoleSchema,
  type SignInInput,
  type SignInResult,
} from '@fluvo/schemas';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import type { Clock, RandomBytes } from './deps.js';
import { hashPin, verifyPin } from './pin-hash.js';
import { TENANT } from './sql-helpers.js';

// PIN-Anmeldung an einem registrierten Geraet. Der Tenant ergibt sich erst aus dem Geraete-Token,
// deshalb oeffnet der Befehl `withTenant` selbst statt eine Transaktion zu bekommen. Unbekannte Person
// und falscher PIN liefern dasselbe Ergebnis, damit nichts ueber die Existenz einer Person verraten wird.

// Sperrregel und Sitzungsdauer (ADR 0025).
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 5 * 60 * 1000;
export const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
// 256 Bit Zufall.
const SESSION_TOKEN_BYTES = 32;

type LockRow = { subject_kind: string };
type UserRow = { role: string; pin_hash: string | null; active: boolean };
// `locked_until` kommt als Text (oder null) — ausgewertet wird hier nur, OB eine Sperre gesetzt wurde.
type AttemptRow = { failed_count: number | string; locked_until: string | null };
type SessionRow = { id: string };
type DeviceRow = { id: string };

// Platzhalter-Hash fuer unbekannte oder deaktivierte Personen: der Fehlversuch dauert so lang wie
// gegen eine bekannte Person, die Laufzeit verraet also nicht, ob es sie gibt. Einmal je Prozess
// erzeugt. Schlaegt die Ableitung fehl, wird der Cache geleert, damit ein abgelehntes Promise nicht
// jeden weiteren Login dauerhaft scheitern laesst.
let placeholderHash: Promise<string> | undefined;
function placeholderPinHash(): Promise<string> {
  if (placeholderHash === undefined) {
    const pending = hashPin('0000', { randomBytes: nodeRandomBytes });
    placeholderHash = pending;
    pending.catch(() => {
      if (placeholderHash === pending) placeholderHash = undefined;
    });
  }
  return placeholderHash;
}

function failedCountOf(row: AttemptRow): number {
  return typeof row.failed_count === 'number' ? row.failed_count : Number(row.failed_count);
}

// Upsert statt Lesen-und-Schreiben, damit gleichzeitige Fehlversuche kein Update verlieren. Nach
// Ablauf einer Sperre beginnt der Zaehler wieder bei 1.
async function bumpFailure(
  tx: Tx,
  subjectKind: 'device' | 'user',
  subjectId: string,
  now: Date,
): Promise<AttemptRow> {
  const lockUntil = new Date(now.getTime() + LOCK_DURATION_MS);
  const nextCount = sql`case
    when auth_attempts.locked_until is not null and auth_attempts.locked_until <= ${now}::timestamptz then 1
    else auth_attempts.failed_count + 1
  end`;
  const res = await tx.execute<AttemptRow>(sql`
    insert into auth_attempts (tenant_id, subject_kind, subject_id, failed_count, locked_until, updated_at)
    values (
      ${TENANT}, ${subjectKind}, ${subjectId}, 1,
      case when 1 >= ${MAX_FAILED_ATTEMPTS}::int then ${lockUntil}::timestamptz else null end,
      ${now}::timestamptz
    )
    on conflict on constraint auth_attempts_pk do update set
      failed_count = ${nextCount},
      locked_until = case when (${nextCount}) >= ${MAX_FAILED_ATTEMPTS}::int
                          then ${lockUntil}::timestamptz else null end,
      updated_at = ${now}::timestamptz
    returning failed_count, locked_until
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('signIn: Zaehler-Upsert lieferte keine Zeile');
  return row;
}

interface Subjects {
  readonly deviceId: string;
  readonly userId: string;
}

// Akteur ist das Geraet, weil die Person nicht authentifiziert ist. Payload nur IDs.
async function recordFailure(tx: Tx, s: Subjects, now: Date): Promise<SignInResult> {
  const device = await bumpFailure(tx, 'device', s.deviceId, now);
  const user = await bumpFailure(tx, 'user', s.userId, now);
  const actor = `device:${s.deviceId}`;
  const payload = { device_id: s.deviceId, user_id: s.userId };
  await appendOrderEvent(tx, { type: 'auth.failed', actor, payload });
  if (device.locked_until !== null || user.locked_until !== null) {
    await appendOrderEvent(tx, {
      type: 'auth.locked',
      actor,
      payload: {
        ...payload,
        device_locked: device.locked_until !== null,
        user_locked: user.locked_until !== null,
        // Betrieblicher Wert zur Nachvollziehbarkeit, kein Personenbezug.
        failed_count: Math.max(failedCountOf(device), failedCountOf(user)),
      },
    });
  }
  return { ok: false, reason: 'invalid_credentials' };
}

export async function signIn(input: SignInInput, deps: Clock & RandomBytes): Promise<SignInResult> {
  // Schemawidrige Eingabe (z. B. keine UUID als Person) ist an dieser Grenze wie ein falscher
  // Anmeldeversuch zu behandeln — die Ergebnisform kennt bewusst keinen Unterschied, der etwas
  // ueber Personen verriete. Die Route lehnt Formfehler ohnehin vorher mit 400 ab (Zod .strict).
  const parsed = SignInInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invalid_credentials' };
  const data = parsed.data;

  // Unbekannt, widerrufen und fremd sehen gleich aus.
  const device = await resolveDeviceByToken(data.deviceToken);
  if (device === null) return { ok: false, reason: 'device_unknown' };
  const deviceId = device.device_id;
  const userId = data.userId;

  return withTenant(device.tenant_id, async (tx) => {
    const now = deps.now();

    // Geraetezeile sperren: Anmeldeversuche am selben Geraet laufen nacheinander (eine aktive Sitzung je
    // Geraet, partieller Unique) — und ein zwischenzeitlicher Widerruf wird noch gesehen.
    const deviceRes = await tx.execute<DeviceRow>(
      sql`select id from devices where tenant_id = ${TENANT} and id = ${deviceId} and revoked_at is null for update`,
    );
    if (deviceRes.rows[0] === undefined) return { ok: false, reason: 'device_unknown' };

    // Sperre vor jeder PIN-Pruefung, sonst liesse sich im gesperrten Zustand weiter raten.
    // Vergleich in SQL (Zeitstempel kommen aus `tx.execute` als Text, nicht als Date); die Uhr ist die
    // hereingereichte `now`, nicht die der Datenbank.
    const lockRes = await tx.execute<LockRow>(sql`
      select subject_kind from auth_attempts
       where tenant_id = ${TENANT} and ((subject_kind = 'device' and subject_id = ${deviceId})
           or (subject_kind = 'user' and subject_id = ${userId}))
         and locked_until is not null and locked_until > ${now}::timestamptz
       limit 1
    `);
    if (lockRes.rows[0] !== undefined) return { ok: false, reason: 'locked' };

    // RLS: eine Person eines fremden Tenants ist hier unbekannt.
    // FOR SHARE haelt den gelesenen PIN-Stand bis zum Commit fest: ein PIN-Wechsel (`setStaffPin`,
    // `redeemInvitation`) wartet und beendet danach auch die hier entstehende Sitzung; laeuft er zuerst,
    // wartet die Anmeldung und sieht den neuen PIN. Ohne die Sperre ueberlebte eine Sitzung mit dem alten
    // PIN den Wechsel. SHARE statt UPDATE, weil die Anmeldung `users` nie schreibt: Anmeldungen derselben
    // Person an mehreren Geraeten warten so nicht aufeinander. Reihenfolge der Sperren: Geraet, dann
    // Person, dann Zaehler und Sitzungen — kein Befehl sperrt eine Person und danach ein bestehendes Geraet.
    const userRes = await tx.execute<UserRow>(
      sql`select role, pin_hash, active from users where tenant_id = ${TENANT} and id = ${userId} for share`,
    );
    const user = userRes.rows[0];
    const usable = user !== undefined && user.active && user.pin_hash !== null;
    const storedHash = usable ? user.pin_hash : await placeholderPinHash();
    if (storedHash === null) {
      // `usable` garantiert `pin_hash !== null` und der Platzhalter ist stets gesetzt; ein null hier
      // waere ein Programmierfehler und wird laut gemeldet, nicht als falscher PIN getarnt.
      throw new Error('signIn: nutzbare Person ohne PIN-Hash');
    }
    const pinOk = await verifyPin(data.pin, storedHash);
    if (!usable || !pinOk) return recordFailure(tx, { deviceId, userId }, now);
    const role = UserRoleSchema.parse(user.role);

    // Je Geraet hoechstens eine aktive Sitzung: eine bestehende wird ersetzt.
    await tx.execute(sql`
      update auth_attempts
         set failed_count = 0, locked_until = null, updated_at = ${now}::timestamptz
       where (subject_kind = 'device' and subject_id = ${deviceId})
          or (subject_kind = 'user' and subject_id = ${userId})
    `);
    await tx.execute(sql`
      update auth_sessions
         set ended_at = ${now}::timestamptz, end_reason = 'replaced'
       where device_id = ${deviceId} and ended_at is null
    `);

    const sessionToken = deps.randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
    // Serialisierung gegen den partiellen Unique `auth_sessions_device_active_uq` haengt am `FOR UPDATE`
    // auf `devices` oben: zwei gleichzeitige Erfolge am selben Geraet laufen nacheinander, der zweite
    // sieht die Sitzung des ersten im UPDATE davor und ersetzt sie — kein 23505 hier.
    const sessionRes = await tx.execute<SessionRow>(sql`
      insert into auth_sessions (tenant_id, user_id, device_id, token_hash, created_at, expires_at)
      values (${TENANT}, ${userId}, ${deviceId}, ${hashAuthToken(sessionToken)},
              ${now}::timestamptz, ${expiresAt}::timestamptz)
      returning id
    `);
    const session = sessionRes.rows[0];
    if (session === undefined) throw new Error('signIn: Sitzungs-Insert lieferte keine Zeile');

    const actor = `user:${userId}`;
    // Die Anmeldung oeffnet keine Schicht mehr; `staff.signed_in` traegt den Audit allein (ADR 0036 D1).
    await appendOrderEvent(tx, {
      type: 'staff.signed_in',
      actor,
      payload: {
        user_id: userId,
        device_id: deviceId,
        session_id: session.id,
      },
    });

    // Einzige Stelle, an der das Sitzungs-Token im Klartext das System verlaesst (→ HttpOnly-Cookie).
    return {
      ok: true,
      session_token: sessionToken,
      user_id: userId,
      role,
    };
  });
}
