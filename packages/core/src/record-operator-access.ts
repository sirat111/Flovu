import { appendOrderEvent, type Tx } from '@fluvo/db';
import {
  RecordOperatorAccessInputSchema,
  type OrderEventType,
  type RecordOperatorAccessInput,
  type RecordOperatorAccessResult,
} from '@fluvo/schemas';
import { assertRecorded } from './sql-helpers.js';

// Beginn und Ende eines Betreiber-Zugriffs im Event-Log des Restaurants (ADR 0075 Punkt 4), damit der Inhaber im
// eigenen Protokoll sieht, wann der Betreiber in seinem Betrieb war. Genau ein Ereignis je Aufruf, ohne Bestellbezug,
// ohne Payload und ohne Idempotenz-Schluessel: Jeder Zugriff ist ein eigener Eintrag. Das Restaurant kommt allein aus
// der Transaktion (`withTenant` ruft der Aufrufer), der Akteur allein aus der Konto-ID: Die Eingabe traegt keinen, also
// kann kein Aufrufer einen Zugriff unter einer Person des Restaurants schreiben. Keine Zeile wird gesperrt, weil es
// keinen Zustand gibt, an dem entschieden wird; ob ein Zugriff besteht, weiss nur die Zugriffs-Sitzung.

const EVENT_TYPE: Readonly<Record<RecordOperatorAccessInput['event'], OrderEventType>> = {
  entered: 'operator.entered',
  left: 'operator.left',
};

export async function recordOperatorAccess(
  tx: Tx,
  input: RecordOperatorAccessInput,
): Promise<RecordOperatorAccessResult> {
  const parsed = RecordOperatorAccessInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const event = await appendOrderEvent(tx, {
    type: EVENT_TYPE[data.event],
    actor: `operator:${data.account_id}`,
  });
  assertRecorded(event, 'recordOperatorAccess: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true };
}
