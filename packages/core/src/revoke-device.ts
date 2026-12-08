import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  RevokeDeviceInputSchema,
  type RevokeDeviceInput,
  type RevokeDeviceResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Widerruft ein Geraet. Sitzungen werden nicht angefasst und bleiben als Historie: `resolveSession` und
// `signIn` pruefen `revoked_at` bei jedem Zugriff, der Widerruf wirkt damit sofort.
//
// Das Geraet der fragenden Sitzung laesst sich nicht widerrufen (`own_device`): Die Sitzung endete sofort, und das
// Geraet waere ohne Betreiber nicht mehr einzurichten. Die IDs werden klein verglichen, die Eingabe darf sie gross
// schreiben.

type DeviceRow = { id: string; revoked: boolean };

export async function revokeDevice(
  tx: Tx,
  input: RevokeDeviceInput,
  deps: Clock & IdSource,
): Promise<RevokeDeviceResult> {
  if (input.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };
  const parsed = RevokeDeviceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const found = await tx.execute<DeviceRow>(
    sql`select id, (revoked_at is not null) as revoked from devices where tenant_id = ${TENANT} and id = ${data.deviceId} for update`,
  );
  const device = found.rows[0];
  if (device === undefined) return { ok: false, error: 'not_found' };
  if (data.deviceId.toLowerCase() === data.session_device_id.toLowerCase()) {
    return { ok: false, error: 'own_device' };
  }
  if (device.revoked) return { ok: true, device_id: data.deviceId, changed: false };

  const upd = await tx.execute(sql`
    update devices set revoked_at = ${deps.now()}::timestamptz
     where id = ${data.deviceId} and revoked_at is null
  `);
  assertAffected(
    upd,
    'revokeDevice: Widerruf trotz Zeilensperre ohne Wirkung (Invariante verletzt)',
  );

  await appendOrderEvent(tx, {
    type: 'device.revoked',
    actor: data.actor,
    payload: { device_id: data.deviceId },
  });

  return { ok: true, device_id: data.deviceId, changed: true };
}
