import { appendOrderEvent, hashAuthToken, sql, withTenant, type Tx } from '@fluvo/db';
import {
  RegisterDeviceInputSchema,
  type Actor,
  type DeviceKind,
  type RegisterDeviceInput,
  type RegisterDeviceResult,
} from '@fluvo/schemas';
import type { Clock, RandomBytes } from './deps.js';
import { TENANT } from './sql-helpers.js';

// Geraeteregistrierung (ADR 0025). Gespeichert wird nur der Hash des Tokens, der Klartext verlaesst das
// System genau einmal und wird nie geloggt. `registerDevice` setzt den Tenant selbst, weil es vor
// jedem Sitzungskontext laeuft.
//
// Die Arbeit steckt in `insertDevice`, damit `redeemInvitation` das Inhaber-Handy in derselben
// Transaktion registriert, in der es die Einladung verbraucht: eine Einladung darf nie „verbraucht, aber
// ohne Geraet" enden (ADR 0026).

// 256 Bit Zufall.
const DEVICE_TOKEN_BYTES = 32;

type InsertedDevice = { id: string };

export interface InsertDeviceInput {
  readonly kind: DeviceKind;
  readonly label?: string | undefined;
  // `system` fuer den Betreiber-Bootstrap, weil dort keine Person authentifiziert ist.
  readonly actor: Actor;
}

export interface InsertedDeviceResult {
  readonly device_id: string;
  // Klartext — der Aufrufer gibt ihn genau einmal weiter und protokolliert ihn nie.
  readonly token: string;
}

export async function insertDevice(
  tx: Tx,
  input: InsertDeviceInput,
  deps: Clock & RandomBytes,
): Promise<InsertedDeviceResult> {
  const token = deps.randomBytes(DEVICE_TOKEN_BYTES).toString('base64url');
  const tokenHash = hashAuthToken(token);
  const now = deps.now();

  const res = await tx.execute<InsertedDevice>(sql`
    insert into devices (tenant_id, kind, label, token_hash, created_at)
    values (${TENANT}, ${input.kind}, ${input.label ?? null}, ${tokenHash}, ${now})
    returning id
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('registerDevice: insert returned no row');

  await appendOrderEvent(tx, {
    type: 'device.registered',
    actor: input.actor,
    payload: { device_id: row.id, kind: input.kind },
  });

  return { device_id: row.id, token };
}

export async function registerDevice(
  input: RegisterDeviceInput,
  deps: Clock & RandomBytes,
): Promise<RegisterDeviceResult> {
  const parsed = RegisterDeviceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const inserted = await withTenant(data.tenantId, (tx) =>
    insertDevice(tx, { kind: data.kind, label: data.label, actor: data.actor ?? 'system' }, deps),
  );

  // Einzige Stelle, an der der Klartext das System verlaesst (zum Einrichten auf dem Geraet).
  return { ok: true, device_id: inserted.device_id, token: inserted.token };
}
