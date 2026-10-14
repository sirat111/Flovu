import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  SetStaffPinInputSchema,
  type SetStaffPinInput,
  type SetStaffPinResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { hashPin, type RandomBytes } from './pin-hash.js';

// Kern-Befehl `setStaffPin` (AP-027, Plan B3; ADR 0026 Teilentscheidung 5). Setzt den PIN einer
// `annahme`-Person neu (`users.pin_hash` per `hashPin`). Rechte-Guard: `role_of_caller === 'owner'`
// (sonst `forbidden`). Fremde/unbekannte Person (RLS: fremd == unbekannt) → `not_found`. Ereignis
// `staff.pin_set` (Payload nur user_id — nie PIN). `(tx, input, deps)` unter `withTenant`. Die Zeile wird
// zuerst gesperrt, damit ein gleichzeitiges Deaktivieren/Neusetzen nacheinander laeuft und das UPDATE
// unter Sperre genau eine Zeile trifft.
//
// Das ZIEL muss `annahme` sein: Der Inhaber-Code wird nie ueber diesen Befehl gesetzt — weder der eigene
// noch (es gibt genau einen Inhaber je Restaurant, Sirat 2026-10-13) ein fremder. Den Inhaber-Code setzt
// allein das Einloesen einer Betreiber-Einladung `owner_reset` (ADR 0026 Teilentscheidung 3/4) → hier
// `forbidden`.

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
    sql`select id, role from users where id = ${data.userId} for update`,
  );
  const target = found.rows[0];
  if (target === undefined) return { ok: false, error: 'not_found' };
  if (target.role !== 'annahme') return { ok: false, error: 'forbidden' };

  const pinHash = await hashPin(data.pin, deps);
  const upd = await tx.execute(
    sql`update users set pin_hash = ${pinHash} where id = ${data.userId}`,
  );
  if ((upd.rowCount ?? 0) === 0) {
    throw new Error(
      'setStaffPin: PIN-Aenderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)',
    );
  }

  await appendOrderEvent(tx, {
    type: 'staff.pin_set',
    actor: data.actor,
    payload: { user_id: data.userId },
  });

  return { ok: true, user_id: data.userId };
}
