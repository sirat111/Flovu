import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  RevokeDeviceInputSchema,
  type RevokeDeviceInput,
  type RevokeDeviceResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertAffected } from './sql-helpers.js';

// Kern-Befehl `revokeDevice` (AP-027, Plan B3; ADR 0026 Teilentscheidung 5). Setzt `devices.revoked_at =
// now` (hereingereichte Uhr). Rechte-Guard: `role_of_caller === 'owner'` (sonst `forbidden`). Fremdes/
// unbekanntes Gerät (RLS: fremd == unbekannt) → `not_found`. Bereits widerrufen → `changed:false`
// (doppelte Aktion wirkungslos, kein Ereignis). Ereignis `device.revoked` (Payload nur device_id).
// Nach dem Widerruf liefert `resolveSession` fuer eine Sitzung dieses Geraets `null` und `signIn` dort
// `device_unknown` (AP-026 prueft `revoked_at` bei jedem Zugriff — Sitzungszeilen bleiben als Historie).
// `(tx, input, deps)` unter `withTenant`.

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
    sql`select id, (revoked_at is not null) as revoked from devices where id = ${data.deviceId} for update`,
  );
  const device = found.rows[0];
  if (device === undefined) return { ok: false, error: 'not_found' };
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
