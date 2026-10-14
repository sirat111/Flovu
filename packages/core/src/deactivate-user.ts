import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  DeactivateUserInputSchema,
  type DeactivateUserInput,
  type DeactivateUserResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';

// Kern-Befehl `deactivateUser` (AP-027, Plan B3; ADR 0026 Teilentscheidung 5). Setzt `users.active =
// false` (nie loeschen). Rechte-Guard: `role_of_caller === 'owner'` (sonst `forbidden`). Fremde/
// unbekannte Person (RLS) → `not_found`. Bereits deaktiviert → `changed:false` (doppelte Aktion
// wirkungslos, kein Ereignis). GUARD: der Inhaber kann NIE deaktiviert werden → `last_owner` — es gibt
// genau einen Inhaber je Restaurant (Sirat, 2026-10-13), er ist damit immer der letzte, und ohne ihn
// saegt sich ein Restaurant den einzigen Zugang zu Verwaltung und Tagesabschluss ab. Ein Inhaberwechsel
// ist ein Betreiber-Vorgang (Folge-AP, nicht Teil dieses Befehls). Ereignis `staff.deactivated` (Payload
// nur user_id). `(tx, input, deps)` unter `withTenant`.
//
// Der Guard braucht KEINE Sperre ueber die Inhaber-Menge mehr (frueher `select … for update` ueber alle
// aktiven owner): die Entscheidung haengt nur an der Rolle der gesperrten Zielzeile. Damit entfaellt der
// Deadlock zweier gleichzeitiger Deaktivierungen, die sich ueber Kreuz sperrten (Review AP-027, DB-S1/
// SFH-S3).
//
// Sitzungen werden nicht angefasst: `resolveSession` und `signIn` pruefen `active` bei jedem Zugriff,
// die Deaktivierung wirkt damit sofort (AP-026).

type UserRow = { id: string; role: string; active: boolean };

export async function deactivateUser(
  tx: Tx,
  input: DeactivateUserInput,
  // Einheitliche Befehlssignatur `(tx, input, deps)`; `users` traegt keinen Deaktivierungs-Zeitstempel
  // (nur `active`), daher wird hier weder Uhr noch ID gebraucht.
  _deps: Clock & IdSource,
): Promise<DeactivateUserResult> {
  if (input.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };
  const parsed = DeactivateUserInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const found = await tx.execute<UserRow>(
    sql`select id, role, active from users where id = ${data.userId} for update`,
  );
  const user = found.rows[0];
  if (user === undefined) return { ok: false, error: 'not_found' };
  if (!user.active) return { ok: true, user_id: data.userId, changed: false };

  if (user.role === 'owner') return { ok: false, error: 'last_owner' };

  const upd = await tx.execute(
    sql`update users set active = false where id = ${data.userId} and active = true`,
  );
  if ((upd.rowCount ?? 0) === 0) {
    throw new Error(
      'deactivateUser: Deaktivierung trotz Zeilensperre ohne Wirkung (Invariante verletzt)',
    );
  }

  await appendOrderEvent(tx, {
    type: 'staff.deactivated',
    actor: data.actor,
    payload: { user_id: data.userId },
  });

  return { ok: true, user_id: data.userId, changed: true };
}
