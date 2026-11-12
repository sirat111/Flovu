import type { Tx } from '@fluvo/db';
import {
  RegisterPrinterInputSchema,
  type RegisterPrinterInput,
  type RegisterPrinterResult,
} from '@fluvo/schemas';
import type { Clock, RandomBytes } from './deps.js';
import { insertDevice } from './register-device.js';

// Der Inhaber ordnet seinem Restaurant einen Drucker zu (ADR 0025). Ein Drucker ist ein Geraet der Art `printer`, das
// sich nie anmeldet: Er weist sich per Geraete-ID und Token aus (`resolvePrinterByCredentials`). Das Token entsteht wie
// bei jedem Geraet in `insertDevice`, liegt nur als Hash vor und verlaesst das System genau einmal im Ergebnis. Jeder
// Aufruf legt einen eigenen Drucker an; widerrufen wird er ueber `revokeDevice`. Den Tenant setzt der Aufrufer.
export async function registerPrinter(
  tx: Tx,
  input: RegisterPrinterInput,
  deps: Clock & RandomBytes,
): Promise<RegisterPrinterResult> {
  const parsed = RegisterPrinterInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };

  const inserted = await insertDevice(
    tx,
    { kind: 'printer', label: data.label, actor: data.actor },
    deps,
  );
  // Einzige Stelle, an der der Klartext das System verlaesst (zum Einrichten am Drucker).
  return { ok: true, device_id: inserted.device_id, token: inserted.token };
}
