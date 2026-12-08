import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  DeactivateUserInputSchema,
  type DeactivateUserInput,
  type DeactivateUserResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Deaktiviert eine Person; geloescht wird nie. Der Inhaber kann nie deaktiviert werden (`last_owner`):
// es gibt genau einen je Restaurant, ohne ihn verloere das Restaurant den einzigen Zugang zu
// Verwaltung und Tagesabschluss. Ein Inhaberwechsel ist ein Betreiber-Vorgang (ADR 0026).
//
// Die Entscheidung haengt nur an der Rolle der gesperrten Zielzeile, nicht an einer Sperre ueber alle
// Inhaber; so koennen sich zwei gleichzeitige Deaktivierungen nicht ueber Kreuz sperren (Deadlock).
//
// Sitzungen werden nicht angefasst: `resolveSession` und `signIn` pruefen `active` bei jedem Zugriff,
// die Deaktivierung wirkt damit sofort.

type UserRow = { id: string; role: string; active: boolean };

export async function deactivateUser(
  tx: Tx,
  input: DeactivateUserInput,
  // Einheitliche Befehlssignatur; `users` traegt keinen Deaktivierungs-Zeitstempel, daher ungenutzt.
  _deps: Clock & IdSource,
): Promise<DeactivateUserResult> {
  if (input.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };
  const parsed = DeactivateUserInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const found = await tx.execute<UserRow>(
    sql`select id, role, active from users where tenant_id = ${TENANT} and id = ${data.userId} for update`,
  );
  const user = found.rows[0];
  if (user === undefined) return { ok: false, error: 'not_found' };
  if (!user.active) return { ok: true, user_id: data.userId, changed: false };

  if (user.role === 'owner') return { ok: false, error: 'last_owner' };

  const upd = await tx.execute(
    sql`update users set active = false where id = ${data.userId} and active = true`,
  );
  assertAffected(
    upd,
    'deactivateUser: Deaktivierung trotz Zeilensperre ohne Wirkung (Invariante verletzt)',
  );

  await appendOrderEvent(tx, {
    type: 'staff.deactivated',
    actor: data.actor,
    payload: { user_id: data.userId },
  });

  return { ok: true, user_id: data.userId, changed: true };
}
