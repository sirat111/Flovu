import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  checkTransferPhone,
  SetTenantTransferPhoneInputSchema,
  TenantTransferPhoneChangedPayloadSchema,
  type SetTenantTransferPhoneInput,
  type SetTenantTransferPhoneResult,
} from '@fluvo/schemas';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';
import { isSameNumber, readTenantPhones } from './tenant-phones.js';

// Zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Der Leseweg prueft keine Rolle; die Route laesst nur den Inhaber
// durch. Setzen und Ersetzen nur fuer den Inhaber, und nur auf ein erlaubtes Ziel (`checkTransferPhone`). Leeren geht
// nicht, jedes Restaurant hat eine. Sie darf nicht die Hauptnummer des Restaurants sein. Die Nummer verlaesst die
// Funktion nur im Leseweg; Ergebnis und Ereignis nennen sie nie.

// `null`, solange ein Restaurant aus der Zeit vor der Pflicht noch keine hat. `lock`: Was gelesen wird, gilt noch, wenn
// derselbe Aufrufer gleich setzt (das Einrichten setzt nur, wo noch keine steht).
export async function readTenantTransferPhone(
  tx: Tx,
  options: { readonly lock?: boolean } = {},
): Promise<string | null> {
  return (await readTenantPhones(tx, options)).transferPhone;
}

export async function setTenantTransferPhone(
  tx: Tx,
  input: SetTenantTransferPhoneInput,
): Promise<SetTenantTransferPhoneResult> {
  const parsed = SetTenantTransferPhoneInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  const checked = checkTransferPhone(data.transfer_phone, null);
  if (!checked.ok) return checked;
  const current = await readTenantPhones(tx, { lock: true });
  if (isSameNumber(checked.transfer_phone, current.phone, current.areaCode)) {
    return { ok: false, error: 'same_as_main_phone' };
  }
  if (current.transferPhone === checked.transfer_phone) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update tenants set transfer_phone = ${checked.transfer_phone} where id = ${TENANT}
  `);
  assertAffected(upd, 'Durchstellnummer trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  const event = await appendOrderEvent(tx, {
    type: 'tenant.transfer_phone_changed',
    actor: data.actor,
    payload: TenantTransferPhoneChangedPayloadSchema.parse({
      previously_set: current.transferPhone !== null,
    }),
  });
  assertRecorded(
    event,
    'setTenantTransferPhone: tenant.transfer_phone_changed wurde nicht neu aufgezeichnet',
  );
  return { ok: true, changed: true };
}
