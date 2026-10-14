import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateStaffUserInputSchema,
  type CreateStaffUserInput,
  type CreateStaffUserResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { hashPin, type RandomBytes } from './pin-hash.js';

// Kern-Befehl `createStaffUser` (AP-027, Plan B3; ADR 0026 Teilentscheidung 5). Legt eine Person an
// (IMMER role `annahme`, optional mit Start-PIN → `hashPin`). Rechte-Guard: `role_of_caller === 'owner'`
// (sonst `forbidden`, vor DB-Zugriff). Ereignis `staff.created` (Payload nur user_id + role — nie
// `display_name`, nie PIN). Laeuft als `(tx, input, deps)` unter `withTenant`; Uhr/ID/Zufall
// hereingereicht. Der Guard liegt VOR der Schemapruefung wie bei `confirmSettlement`: wer nicht darf,
// bekommt auch keine Auskunft ueber die Eingabeform.
//
// Es gibt genau einen Inhaber je Restaurant (Sirat, 2026-10-13): die Rolle kommt deshalb NICHT aus der
// Eingabe, der Kern setzt sie fest. Der Inhaber entsteht nur ueber die Betreiber-Einladung
// (`createInvitation`, `owner_setup`); die DB sichert das zusaetzlich (partieller Unique
// `users_tenant_single_owner_uq`, Migration 0009).

const STAFF_ROLE = 'annahme';

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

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
