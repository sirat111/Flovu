import { appendOrderEvent, resolveInvitationByToken, sql, withTenant } from '@fluvo/db';
import {
  RedeemInvitationInputSchema,
  type RedeemInvitationInput,
  type RedeemInvitationResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { hashPin, type RandomBytes } from './pin-hash.js';
import { insertDevice } from './register-device.js';

// Kern-Befehl `redeemInvitation` (AP-027, Plan B2; ADR 0026 Teilentscheidung 4). Loest den Token
// tenant-agnostisch auf (`resolveInvitationByToken`) und fuehrt dann ATOMAR in EINER `withTenant`-
// Transaktion aus: Person pruefen (aktiver `owner`), bedingtes `UPDATE invitations SET used_at WHERE id
// AND used_at IS NULL AND expires_at > now AND keine juengere offene Einladung RETURNING` (einmalig; nur
// die juengste offene Einladung der Person gilt), ein Gerät `owner_phone` registrieren (tx-skopig,
// `insertDevice`), `users.pin_hash` per `hashPin` setzen; Ereignisse `invitation.redeemed` +
// `device.registered`. Es meldet NICHT an (keine Sitzung) — der Inhaber meldet sich danach einmal
// regulaer per Person + Code am neuen Geraet an.
//
// Jeder Ablehnungsgrund (unbekannt/abgelaufen/verbraucht/ersetzt/Nutzer inaktiv/nicht-owner) ist
// derselbe: `invitation_invalid` (keine Existenz-Auskunft, ADR 0026 Teilentscheidung 7).
//
// Nebenlaeufigkeit: zwei gleichzeitige Einlösungen desselben Tokens treffen dasselbe bedingte UPDATE;
// der zweite wartet auf die Zeilensperre, sieht danach `used_at` gesetzt und trifft 0 Zeilen → abgelehnt,
// ohne Geraet, ohne Code. Die Personen-Pruefung laeuft VOR dem UPDATE, damit eine Ablehnung die Einladung
// nicht verbraucht (ein typisiertes Ergebnis committet die Transaktion).

const OWNER_PHONE = 'owner_phone';

type UserRow = { role: string; active: boolean };
type RedeemedRow = { id: string };

export async function redeemInvitation(
  input: RedeemInvitationInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<RedeemInvitationResult> {
  // Formfehler fuehlen sich wie ein unbekannter Token an (kein Oracle; die Route lehnt vorher mit 400 ab).
  const parsed = RedeemInvitationInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invitation_invalid' };
  const data = parsed.data;

  const found = await resolveInvitationByToken(data.token);
  if (found === null) return { ok: false, reason: 'invitation_invalid' };

  return withTenant(found.tenant_id, async (tx) => {
    const now = deps.now();

    // Nur ein aktiver Inhaber loest eine Inhaber-Einladung ein (RLS: fremd == unbekannt).
    const userRes = await tx.execute<UserRow>(
      sql`select role, active from users where id = ${found.user_id}`,
    );
    const user = userRes.rows[0];
    if (user === undefined || !user.active || user.role !== 'owner') {
      return { ok: false, reason: 'invitation_invalid' };
    }

    // Einmaliges Einlösen unter Bedingungen, in EINEM Statement (serialisiert ueber die Zeilensperre):
    // noch offen, nicht abgelaufen (hereingereichte Uhr) und von keiner juengeren offenen Einladung
    // derselben Person ersetzt (ADR 0026 Teilentscheidung 3: eine neue Einladung entwertet die alte).
    // „Juenger" ist die Zeilenordnung (created_at, id): bei IDENTISCHEM created_at (gleicher Tick, Seed in
    // einer Transaktion) entscheidet die id — so ist immer GENAU EINE Einladung die juengste und nie
    // beide einloesbar (Review AP-027, SFH-S2/Code-K3).
    const upd = await tx.execute<RedeemedRow>(sql`
      update invitations inv
         set used_at = ${now}::timestamptz
       where inv.id = ${found.invitation_id}
         and inv.used_at is null
         and inv.expires_at > ${now}::timestamptz
         and not exists (
           select 1 from invitations newer
            where newer.user_id = inv.user_id
              and newer.id <> inv.id
              and newer.used_at is null
              and newer.expires_at > ${now}::timestamptz
              and (newer.created_at, newer.id) > (inv.created_at, inv.id)
         )
       returning inv.id
    `);
    if (upd.rows[0] === undefined) return { ok: false, reason: 'invitation_invalid' };

    const actor = `user:${found.user_id}`;

    // Inhaber-Handy in DERSELBEN Transaktion registrieren (Ereignis `device.registered` inklusive).
    const device = await insertDevice(
      tx,
      { kind: OWNER_PHONE, label: data.deviceLabel, actor },
      deps,
    );

    // Inhaber-Code setzen (scrypt, AP-026) — Grant `UPDATE (pin_hash)` aus Migration 0008.
    const pinHash = await hashPin(data.pin, deps);
    const pinUpd = await tx.execute(
      sql`update users set pin_hash = ${pinHash} where id = ${found.user_id}`,
    );
    if ((pinUpd.rowCount ?? 0) === 0) {
      throw new Error(
        'redeemInvitation: pin_hash konnte nicht gesetzt werden (Invariante verletzt)',
      );
    }

    await appendOrderEvent(tx, {
      type: 'invitation.redeemed',
      actor,
      payload: {
        invitation_id: found.invitation_id,
        user_id: found.user_id,
        device_id: device.device_id,
        purpose: found.purpose,
      },
    });

    // Einzige Stelle, an der das Geraete-Token im Klartext das System verlaesst (zum Einrichten des
    // Handys). KEINE Sitzung.
    return {
      ok: true,
      device_id: device.device_id,
      user_id: found.user_id,
      device_token: device.token,
    };
  });
}
