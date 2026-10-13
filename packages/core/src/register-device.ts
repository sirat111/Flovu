import { hashAuthToken, sql, withTenant } from '@fluvo/db';
import {
  RegisterDeviceInputSchema,
  type RegisterDeviceInput,
  type RegisterDeviceResult,
} from '@fluvo/schemas';
import type { Clock } from './menu-item-commands.js';
import type { RandomBytes } from './pin-hash.js';

// Betreiber-Bootstrap-Befehl `registerDevice` (AP-026, Plan B2; ADR 0025 Punkt 2/6, FA-20 Schritt 9).
// Registriert ein Geraet fuer `input.tenantId`: erzeugt ein 32-Byte-Zufallstoken (`deps.randomBytes`),
// legt die Zeile in `devices` NUR mit dem SHA-256-Hash des Tokens an (`token_hash`) und gibt den
// Klartext GENAU EINMAL zurueck. Der Klartext wird nie gespeichert und nie geloggt. Der Befehl setzt
// den Tenant-Kontext selbst (`withTenant(input.tenantId, …)`) — er ist kein tx-Kommando, weil er vor
// jedem Sitzungskontext laeuft. Uhr/Zufall hereingereicht (testbar).

// 256 Bit Zufall (> geforderte 128 Bit, security.md), base64url-kodiert — ADR 0025 Punkt 2.
const DEVICE_TOKEN_BYTES = 32;
const TENANT = sql`current_setting('app.tenant_id')::uuid`;

type InsertedDevice = { id: string };

export async function registerDevice(
  input: RegisterDeviceInput,
  deps: Clock & RandomBytes,
): Promise<RegisterDeviceResult> {
  const parsed = RegisterDeviceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const token = deps.randomBytes(DEVICE_TOKEN_BYTES).toString('base64url');
  const tokenHash = hashAuthToken(token);
  const now = deps.now();

  const deviceId = await withTenant(data.tenantId, async (tx) => {
    const res = await tx.execute<InsertedDevice>(sql`
      insert into devices (tenant_id, kind, label, token_hash, created_at)
      values (${TENANT}, ${data.kind}, ${data.label ?? null}, ${tokenHash}, ${now})
      returning id
    `);
    const row = res.rows[0];
    if (row === undefined) throw new Error('registerDevice: insert returned no row');
    return row.id;
  });

  // Einzige Stelle, an der der Klartext das System verlaesst (zum Einrichten auf dem Geraet).
  return { ok: true, device_id: deviceId, token };
}
