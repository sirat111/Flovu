import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateStaffUserInputSchema,
  type CreateStaffUserInput,
  type CreateStaffUserResult,
} from '@fluvo/schemas';
import type { Clock, IdSource, RandomBytes } from './deps.js';
import { hashPin } from './pin-hash.js';
import { TENANT } from './sql-helpers.js';

// Legt eine Person der Annahme an. Die Rolle kommt nicht aus der Eingabe: es gibt genau einen Inhaber je
// Restaurant, und der entsteht nur ueber die Betreiber-Einladung (ADR 0026); die DB sichert das
// zusaetzlich per partiellem Unique. Der Rechte-Guard liegt vor der Schemapruefung, damit wer nicht
// darf auch nichts ueber die Eingabeform erfaehrt. Payload ohne Anzeigename und PIN.

const STAFF_ROLE = 'annahme';

export async function createStaffUser(
  tx: Tx,
  input: CreateStaffUserInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<CreateStaffUserResult> {
  if (input.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };
  const parsed = CreateStaffUserInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const userId = deps.newId();
  const pinHash = data.pin === undefined ? null : await hashPin(data.pin, deps);
  await tx.execute(sql`
    insert into users (id, tenant_id, role, display_name, pin_hash, email, active, created_at)
    values (${userId}, ${TENANT}, ${STAFF_ROLE}, ${data.displayName}, ${pinHash}, null, true, ${deps.now()})
  `);

  await appendOrderEvent(tx, {
    type: 'staff.created',
    actor: data.actor,
    payload: { user_id: userId, role: STAFF_ROLE },
  });

  return { ok: true, user_id: userId };
}
