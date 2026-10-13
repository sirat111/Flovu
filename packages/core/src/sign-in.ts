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
import { beginShift } from './begin-shift.js';
import type { Clock, IdSource } from './menu-item-commands.js';
import { hashPin, verifyPin, type RandomBytes } from './pin-hash.js';

// Anmelde-Befehl `signIn` (AP-026, Plan B3; FA-19, ADR 0025 Punkt 3/4/5/6/8). Ablauf:
//  1. Geraete-Token tenant-agnostisch aufloesen (`resolveDeviceByToken`) → sonst `device_unknown`
//     (widerrufen/unbekannt/fremder Tenant sehen gleich aus). Danach steht der Tenant fest.
//  2. In `withTenant(tenant)`: Geraetezeile sperren (serialisiert Anmeldungen am selben Geraet); Sperre je
//     Geraet UND je Nutzer pruefen (`auth_attempts.locked_until`) → `locked` OHNE PIN-Pruefung (FA-19-T3).
//  3. Nutzer desselben Tenants laden; PIN per `verifyPin` gegen `pin_hash`. Unbekannter Nutzer und
//     falscher PIN liefern BEIDE `invalid_credentials` (keine Existenz-Auskunft; gegen einen
//     Zeit-Unterschied wird bei unbekanntem Nutzer gegen einen Platzhalter-Hash geprueft). Fehlversuch
//     zaehlt ATOMAR je Geraet und je Nutzer (`insert … on conflict … do update`); der 5. setzt
//     `locked_until = now + 5 min` auf beide Zaehler → Ereignis `auth.locked`.
//  4. Erfolg: Zaehler zuruecksetzen; bestehende aktive Sitzung am selben Geraet mit `end_reason='replaced'`
//     beenden (genau eine aktive Sitzung je Geraet, FA-19-T5); neue `auth_sessions`-Zeile (Token 32 Byte,
//     nur Hash, `expires_at = now + 24 h`); `beginShift` (idempotent) aufrufen; Ereignis `staff.signed_in`
//     im Trail, Payload NUR IDs — nie PIN/Token (FA-19-T9).
// Uhr/ID-Erzeuger/Zufall hereingereicht (ADR 0020); der Befehl orchestriert `withTenant` selbst (kein
// tx-Argument).

// Sperrregel (ADR 0025 Punkt 4, Sirat 2026-10-13): 5 Fehlversuche → 5 Minuten.
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 5 * 60 * 1000;
// Absoluter Sitzungs-Deckel (ADR 0025 Punkt 5): 24 h, danach erneut PIN.
const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
// 256 Bit Zufall, base64url (ADR 0025 Punkt 1/2).
const SESSION_TOKEN_BYTES = 32;

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

type LockRow = { subject_kind: string };
type UserRow = { role: string; pin_hash: string | null; active: boolean };
// `locked_until` kommt als Text (oder null) — ausgewertet wird hier nur, OB eine Sperre gesetzt wurde.
type AttemptRow = { failed_count: number | string; locked_until: string | null };
type SessionRow = { id: string };
type DeviceRow = { id: string };

// Platzhalter-Hash fuer die PIN-Pruefung bei unbekannter/deaktivierter Person: so dauert ein
// Fehlversuch gegen eine unbekannte ID genauso lang wie gegen eine bekannte (kein Zeit-Leak, der die
// Existenz einer Person verriete). Einmal je Prozess erzeugt; der PIN-Wert ist bedeutungslos.
// Schlaegt die Ableitung fehl, wird der Cache geleert — ein ABGELEHNTES Promise darf nicht prozessweit
// haengen bleiben und jeden weiteren Login dauerhaft scheitern lassen (Review AP-026 R1, C3).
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

// Zaehler je Subjekt ATOMAR erhoehen — `on conflict … do update` zaehlt auch bei gleichzeitigen
// Fehlversuchen beide (kein verlorenes Update). Eine ABGELAUFENE Sperre setzt beim naechsten Fehlversuch
// auf 1 zurueck (ADR: „nach Ablauf zurueckgesetzt"); erreicht der neue Stand die Schwelle, wird
// `locked_until` gesetzt. Liefert den neuen Stand.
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

// Fehlversuch protokollieren: beide Zaehler erhoehen, `auth.failed` schreiben; wird dabei eine Sperre
// gesetzt, zusaetzlich `auth.locked`. Payload nur IDs (Regel 8). Akteur ist das Geraet — die Person ist
// (noch) nicht authentifiziert.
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

export async function signIn(
  input: SignInInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<SignInResult> {
  // Schemawidrige Eingabe (z. B. keine UUID als Person) ist an dieser Grenze wie ein falscher
  // Anmeldeversuch zu behandeln — die Ergebnisform kennt bewusst keinen Unterschied, der etwas
  // ueber Personen verriete. Die Route lehnt Formfehler ohnehin vorher mit 400 ab (Zod .strict).
  const parsed = SignInInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invalid_credentials' };
  const data = parsed.data;

  // 1. Geraet → Tenant (tenant-agnostisch; unbekannt/widerrufen/fremd sehen gleich aus).
  const device = await resolveDeviceByToken(data.deviceToken);
  if (device === null) return { ok: false, reason: 'device_unknown' };
  const deviceId = device.device_id;
  const userId = data.userId;

  return withTenant(device.tenant_id, async (tx) => {
    const now = deps.now();

    // Geraetezeile sperren: Anmeldeversuche am selben Geraet laufen nacheinander (eine aktive Sitzung je
    // Geraet, partieller Unique) — und ein zwischenzeitlicher Widerruf wird noch gesehen.
    const deviceRes = await tx.execute<DeviceRow>(
      sql`select id from devices where id = ${deviceId} and revoked_at is null for update`,
    );
    if (deviceRes.rows[0] === undefined) return { ok: false, reason: 'device_unknown' };

    // 2. Sperre je Geraet UND je Person — VOR jeder PIN-Pruefung (FA-19-T3).
    // Vergleich in SQL (Zeitstempel kommen aus `tx.execute` als Text, nicht als Date); die Uhr ist die
    // hereingereichte `now`, nicht die der Datenbank.
    const lockRes = await tx.execute<LockRow>(sql`
      select subject_kind from auth_attempts
       where ((subject_kind = 'device' and subject_id = ${deviceId})
           or (subject_kind = 'user' and subject_id = ${userId}))
         and locked_until is not null and locked_until > ${now}::timestamptz
       limit 1
    `);
    if (lockRes.rows[0] !== undefined) return { ok: false, reason: 'locked' };

    // 3. Person desselben Tenants (RLS: fremd == unbekannt) und PIN.
    const userRes = await tx.execute<UserRow>(
      sql`select role, pin_hash, active from users where id = ${userId}`,
    );
    const user = userRes.rows[0];
    const usable = user !== undefined && user.active && user.pin_hash !== null;
    const storedHash = usable ? user.pin_hash : await placeholderPinHash();
    const pinOk = await verifyPin(data.pin, storedHash ?? '');
    if (!usable || !pinOk) return recordFailure(tx, { deviceId, userId }, now);
    const role = UserRoleSchema.parse(user.role);

    // 4. Erfolg: Zaehler zurueck, alte Sitzung am Geraet ersetzen, neue Sitzung, Schicht, Ereignis.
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
    // Anmeldung eroeffnet die Schicht (FA-19 Schritt 2→3); idempotent — eine schon offene Schicht
    // derselben Person bleibt dieselbe (`changed:false`).
    const shift = await beginShift(
      tx,
      { user_id: userId, device_id: deviceId, actor },
      { now: deps.now, newId: deps.newId },
    );
    if (!shift.ok) throw new Error('signIn: beginShift lehnte gueltige Eingabe ab');

    await appendOrderEvent(tx, {
      type: 'staff.signed_in',
      actor,
      payload: {
        user_id: userId,
        device_id: deviceId,
        session_id: session.id,
        shift_id: shift.shift_id,
      },
    });

    // Einzige Stelle, an der das Sitzungs-Token im Klartext das System verlaesst (→ HttpOnly-Cookie).
    return {
      ok: true,
      session_token: sessionToken,
      user_id: userId,
      role,
      shift_id: shift.shift_id,
    };
  });
}
