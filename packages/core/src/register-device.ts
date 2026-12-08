import { appendOrderEvent, hashAuthToken, sql, withTenant, type Tx } from '@fluvo/db';
import {
  DeviceRegisteredPayloadSchema,
  RegisterDeviceInputSchema,
  type Actor,
  type AnyDeviceKind,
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
// Die Arbeit steckt in `insertDevice`, damit `redeemInvitation` das Geraet in derselben
// Transaktion registriert, in der es die Einladung verbraucht: eine Einladung darf nie „verbraucht, aber
// ohne Geraet" enden (ADR 0026).
//
// Idempotenz: Das Ereignis traegt den Schluessel, der Unique-Index auf `order_events` entscheidet auch bei
// gleichzeitiger Anlage. Eine Wiederholung legt kein zweites Geraet an und gibt den Code nie ein zweites Mal heraus
// (`code_already_issued`), denn er liegt nur als Hash vor. Anderer Inhalt unter demselben Schluessel ist
// `idempotency_key_reused`.

// 256 Bit Zufall.
const DEVICE_TOKEN_BYTES = 32;

type InsertedDevice = { id: string };

export interface InsertDeviceInput {
  // Auch `printer` (`registerPrinter`); Anmelde-Geraete kommen ueber `registerDevice` und Einladungen.
  readonly kind: AnyDeviceKind;
  readonly label?: string | undefined;
  // `system` fuer den Betreiber-Bootstrap, weil dort keine Person authentifiziert ist.
  readonly actor: Actor;
  readonly idempotencyKey?: string | undefined;
}

// Der Schluessel war schon vergeben; der Aufrufer rollt seinen SAVEPOINT zurueck und antwortet aus dem Protokoll.
class KeyTaken extends Error {}

const REGISTERED = 'device.registered';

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

  const event = await appendOrderEvent(tx, {
    type: REGISTERED,
    actor: input.actor,
    payload: { device_id: row.id, kind: input.kind },
    ...(input.idempotencyKey === undefined ? {} : { idempotency_key: input.idempotencyKey }),
  });
  if (event.status !== 'recorded') throw new KeyTaken();

  return { device_id: row.id, token };
}

export async function registerDevice(
  input: RegisterDeviceInput,
  deps: Clock & RandomBytes,
): Promise<RegisterDeviceResult> {
  const parsed = RegisterDeviceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const key = data.idempotency_key;

  return withTenant(data.tenantId, async (tx): Promise<RegisterDeviceResult> => {
    if (key !== undefined) {
      const earlier = await earlierRegistration(tx, key, data.kind, data.label);
      if (earlier !== undefined) return answer(earlier);
    }
    try {
      const inserted = await tx.transaction((sp) =>
        insertDevice(
          sp,
          {
            kind: data.kind,
            label: data.label,
            actor: data.actor ?? 'system',
            idempotencyKey: key,
          },
          deps,
        ),
      );
      // Einzige Stelle, an der der Klartext das System verlaesst (zum Einrichten auf dem Geraet).
      return { ok: true, device_id: inserted.device_id, token: inserted.token };
    } catch (error) {
      if (!(error instanceof KeyTaken) || key === undefined) throw error;
      return answer((await earlierRegistration(tx, key, data.kind, data.label)) ?? 'other');
    }
  });
}

type Earlier = 'issued' | 'other' | undefined;

async function earlierRegistration(
  tx: Tx,
  key: string,
  kind: DeviceKind,
  label: string | undefined,
): Promise<Earlier> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== REGISTERED) return 'other';
  const payload = DeviceRegisteredPayloadSchema.parse(row.payload);
  if (payload.kind !== kind) return 'other';
  const device = await tx.execute<{ label: string | null }>(
    sql`select label from devices where tenant_id = ${TENANT} and id = ${payload.device_id}`,
  );
  const stored = device.rows[0];
  return stored !== undefined && stored.label === (label ?? null) ? 'issued' : 'other';
}

function answer(earlier: Exclude<Earlier, undefined>): RegisterDeviceResult {
  return earlier === 'issued'
    ? { ok: false, error: 'code_already_issued' }
    : { ok: false, error: 'idempotency_key_reused' };
}
