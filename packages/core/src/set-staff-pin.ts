import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  SetStaffPinInputSchema,
  type SetStaffPinInput,
  type SetStaffPinResult,
} from '@fluvo/schemas';
import type { Clock, IdSource, RandomBytes } from './deps.js';
import { endSessionsAfterPinReset } from './end-user-sessions.js';
import { hashPin } from './pin-hash.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Setzt den PIN einer Person der Annahme neu. Den Inhaber-Code setzt allein das Einloesen einer
// Betreiber-Einladung `owner_reset`, nie dieser Befehl (ADR 0026). Die Zeile wird zuerst gesperrt,
// damit ein gleichzeitiges Deaktivieren oder Neusetzen nacheinander laeuft.

type UserRow = { id: string; role: string };

export async function setStaffPin(
  tx: Tx,
  input: SetStaffPinInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<SetStaffPinResult> {
  if (input.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };
  const parsed = SetStaffPinInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const found = await tx.execute<UserRow>(
    sql`select id, role from users where tenant_id = ${TENANT} and id = ${data.userId} for update`,
  );
  const target = found.rows[0];
  if (target === undefined) return { ok: false, error: 'not_found' };
  if (target.role !== 'annahme') return { ok: false, error: 'forbidden' };

  const pinHash = await hashPin(data.pin, deps);
  const upd = await tx.execute(
    sql`update users set pin_hash = ${pinHash} where id = ${data.userId}`,
  );
  assertAffected(
    upd,
    'setStaffPin: PIN-Aenderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)',
  );
  // Nach dem PIN-Wechsel und unter der Zeilensperre der Person: wer den alten PIN kannte, verliert auch
  // die laufende Sitzung.
  await endSessionsAfterPinReset(tx, data.userId, deps.now());

  await appendOrderEvent(tx, {
    type: 'staff.pin_set',
    actor: data.actor,
    payload: { user_id: data.userId },
  });

  return { ok: true, user_id: data.userId };
}
