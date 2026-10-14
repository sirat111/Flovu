import { appendOrderEvent, hashAuthToken, sql, withTenant, type Tx } from '@fluvo/db';
import {
  RegisterDeviceInputSchema,
  type Actor,
  type DeviceKind,
  type RegisterDeviceInput,
  type RegisterDeviceResult,
} from '@fluvo/schemas';
import type { Clock } from './menu-item-commands.js';
import type { RandomBytes } from './pin-hash.js';

// Geraeteregistrierung `registerDevice` (AP-026, Plan B2; ADR 0025 Punkt 2/6, FA-20 Schritt 9; seit
// AP-027 auch aus der Inhaber-Sitzung und beim Einlösen einer Einladung). Registriert ein Geraet fuer
// `input.tenantId`: erzeugt ein 32-Byte-Zufallstoken (`deps.randomBytes`), legt die Zeile in `devices`
// NUR mit dem SHA-256-Hash des Tokens an (`token_hash`) und gibt den Klartext GENAU EINMAL zurueck. Der
// Klartext wird nie gespeichert und nie geloggt. Der Befehl setzt den Tenant-Kontext selbst
// (`withTenant(input.tenantId, …)`) — er ist kein tx-Kommando, weil er vor jedem Sitzungskontext laeuft.
// Uhr/Zufall hereingereicht (testbar).
//
// Die eigentliche Arbeit steckt in der tx-skopigen Hilfe `insertDevice`, damit `redeemInvitation` das
// Inhaber-Handy in DERSELBEN Transaktion wie `used_at`/`pin_hash` registriert (ADR 0026 Teilentscheidung
// 4) — eine Einladung darf nie "verbraucht, aber ohne Geraet" enden.

// 256 Bit Zufall (> geforderte 128 Bit, security.md), base64url-kodiert — ADR 0025 Punkt 2.
const DEVICE_TOKEN_BYTES = 32;
const TENANT = sql`current_setting('app.tenant_id')::uuid`;

type InsertedDevice = { id: string };

export interface InsertDeviceInput {
  readonly kind: DeviceKind;
  readonly label?: string | undefined;
  // Audit-Akteur des Ereignisses `device.registered`: `system` fuer den Betreiber-Bootstrap (keine
  // Person authentifiziert), sonst `user:<uuid>`.
  readonly actor: Actor;
}

export interface InsertedDeviceResult {
  readonly device_id: string;
  // Klartext — der Aufrufer gibt ihn genau einmal weiter und protokolliert ihn nie.
  readonly token: string;
}

// Legt die Geraetezeile an und schreibt `device.registered` (Payload nur device_id + kind, Regel 8) —
// innerhalb der vom Aufrufer gehaltenen Tenant-Transaktion.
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
