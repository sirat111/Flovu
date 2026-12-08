import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateStaffUserInputSchema,
  StaffCreatedPayloadSchema,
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
//
// Idempotenz: Das Ereignis traegt den Schluessel, der Unique-Index auf `order_events` entscheidet auch bei
// gleichzeitiger Anlage. Ereignis und Person entstehen in einem SAVEPOINT; ist der Schluessel schon vergeben, faellt
// beides zurueck und die fruehere Anlage antwortet. Verglichen wird der Name, den PIN kennt nur sein Hash.

const STAFF_ROLE = 'annahme';
const CREATED = 'staff.created';

type Earlier = { readonly userId: string } | 'other' | undefined;

// Der Schluessel gehoerte schon einem anderen Ereignis, einer anderen Person oder einem anderen Namen.
class KeyTaken extends Error {}

async function earlierCreation(tx: Tx, key: string, displayName: string): Promise<Earlier> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== CREATED) return 'other';
  const { user_id: userId } = StaffCreatedPayloadSchema.parse(row.payload);
  const user = await tx.execute<{ display_name: string }>(
    sql`select display_name from users where tenant_id = ${TENANT} and id = ${userId}`,
  );
  return user.rows[0]?.display_name === displayName ? { userId } : 'other';
}

function answer(earlier: Exclude<Earlier, undefined>): CreateStaffUserResult {
  return earlier === 'other'
    ? { ok: false, error: 'idempotency_key_reused' }
    : { ok: true, user_id: earlier.userId };
}

export async function createStaffUser(
  tx: Tx,
  input: CreateStaffUserInput,
  deps: Clock & IdSource & RandomBytes,
): Promise<CreateStaffUserResult> {
  if (input.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };
  const parsed = CreateStaffUserInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  const key = data.idempotency_key;

  if (key !== undefined) {
    const earlier = await earlierCreation(tx, key, data.displayName);
    if (earlier !== undefined) return answer(earlier);
  }

  const userId = deps.newId();
  const pinHash = data.pin === undefined ? null : await hashPin(data.pin, deps);
  try {
    await tx.transaction(async (sp) => {
      const event = await appendOrderEvent(sp, {
        type: CREATED,
        actor: data.actor,
        payload: { user_id: userId, role: STAFF_ROLE },
        ...(key === undefined ? {} : { idempotency_key: key }),
      });
      // Eine gleichzeitige Anlage mit demselben Schluessel war schneller.
      if (event.status !== 'recorded') throw new KeyTaken();
      await sp.execute(sql`
        insert into users (id, tenant_id, role, display_name, pin_hash, email, active, created_at)
        values (${userId}, ${TENANT}, ${STAFF_ROLE}, ${data.displayName}, ${pinHash}, null, true, ${deps.now()})
      `);
    });
  } catch (error) {
    if (!(error instanceof KeyTaken) || key === undefined) throw error;
    return answer((await earlierCreation(tx, key, data.displayName)) ?? 'other');
  }

  return { ok: true, user_id: userId };
}
