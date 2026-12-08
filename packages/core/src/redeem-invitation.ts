import { appendOrderEvent, resolveInvitationByToken, sql, withTenant } from '@fluvo/db';
import {
  RedeemInvitationInputSchema,
  type RedeemInvitationInput,
  type RedeemInvitationResult,
} from '@fluvo/schemas';
import type { Clock, IdSource, RandomBytes } from './deps.js';
import { endSessionsAfterPinReset } from './end-user-sessions.js';
import { hashPin } from './pin-hash.js';
import { insertDevice } from './register-device.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Einloesen einer Inhaber-Einladung: Einladung verbrauchen, Geraet des Restaurants registrieren und Code
// setzen, alles in einer Transaktion. Es entsteht bewusst keine Sitzung; der Inhaber meldet sich danach
// regulaer am neuen Geraet an. Jeder Ablehnungsgrund liefert dasselbe `invitation_invalid`, damit nichts
// ueber die Existenz einer Einladung oder Person verraten wird (ADR 0026).
//
// Die Geraeteart legt den Bereich nicht fest: ein Geraet bietet Annahme und Inhaberbereich an, was
// offensteht, entscheidet die Rolle der angemeldeten Person (ADR 0050 Punkt 1).
const RESTAURANT_DEVICE_KIND = 'annahme_tablet';

type UserRow = { role: string; active: boolean };
type RedeemedRow = { id: string };

export async function redeemInvitation(
  input: RedeemInvitationInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<RedeemInvitationResult> {
  // Formfehler sehen aus wie ein unbekannter Token (kein Orakel).
  const parsed = RedeemInvitationInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invitation_invalid' };
  const data = parsed.data;

  const found = await resolveInvitationByToken(data.token);
  if (found === null) return { ok: false, reason: 'invitation_invalid' };

  return withTenant(found.tenant_id, async (tx) => {
    const now = deps.now();

    // Vor dem Verbrauchen pruefen: ein typisiertes Ergebnis committet die Transaktion, eine Ablehnung
    // darf die Einladung also nicht schon verbraucht haben.
    const userRes = await tx.execute<UserRow>(
      sql`select role, active from users where tenant_id = ${TENANT} and id = ${found.user_id}`,
    );
    const user = userRes.rows[0];
    if (user === undefined || !user.active || user.role !== 'owner') {
      return { ok: false, reason: 'invitation_invalid' };
    }

    // Ein einziges bedingtes UPDATE: eine gleichzeitige zweite Einloesung wartet auf die Zeilensperre,
    // sieht danach `used_at` gesetzt und trifft 0 Zeilen. Eine neuere offene Einladung derselben Person
    // entwertet diese (ADR 0026). „Neuer" ordnet nach (created_at, id), damit bei gleichem created_at
    // trotzdem genau eine Einladung die juengste ist.
    const upd = await tx.execute<RedeemedRow>(sql`
      update invitations inv
         set used_at = ${now}::timestamptz
       where inv.id = ${found.invitation_id}
         and inv.used_at is null
         and inv.expires_at > ${now}::timestamptz
         and not exists (
           select 1 from invitations newer
            where newer.tenant_id = ${TENANT}
              and newer.user_id = inv.user_id
              and newer.id <> inv.id
              and newer.used_at is null
              and newer.expires_at > ${now}::timestamptz
              and (newer.created_at, newer.id) > (inv.created_at, inv.id)
         )
       returning inv.id
    `);
    if (upd.rows[0] === undefined) return { ok: false, reason: 'invitation_invalid' };

    const actor = `user:${found.user_id}`;

    const device = await insertDevice(
      tx,
      { kind: RESTAURANT_DEVICE_KIND, label: data.deviceLabel, actor },
      deps,
    );

    const pinHash = await hashPin(data.pin, deps);
    const pinUpd = await tx.execute(
      sql`update users set pin_hash = ${pinHash} where id = ${found.user_id}`,
    );
    assertAffected(
      pinUpd,
      'redeemInvitation: pin_hash konnte nicht gesetzt werden (Invariante verletzt)',
    );
    // Der Code ist neu, also enden die bisherigen Sitzungen des Inhabers — der Zweck eines Resets. Bei
    // der ersten Einladung gibt es noch keine. Das Geraet aus dieser Einladung hat noch keine Sitzung.
    await endSessionsAfterPinReset(tx, found.user_id, now);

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

    // Einzige Stelle, an der das Geraete-Token im Klartext das System verlaesst.
    return {
      ok: true,
      device_id: device.device_id,
      user_id: found.user_id,
      device_token: device.token,
    };
  });
}
