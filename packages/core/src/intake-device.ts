import { sql, type Tx } from '@fluvo/db';
import { INTAKE_DEVICE_SILENT_AFTER_MS } from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { rowCountOf, TENANT } from './sql-helpers.js';

// Ist die Annahme besetzt? Eine Bestellung, die niemand sieht, darf die Telefon-KI nicht zusagen (ADR 0013). Es zaehlt nur
// ein nicht gesperrtes Annahme-Tablet, nie das Handy des Inhabers und nie der Drucker; dass eine Person angemeldet ist,
// stellt die Route sicher. Ein Zeichen aendert keine Bestellung und ist kein Ereignis.

export interface IntakeSignOfLife {
  readonly deviceId: string;
}

// `false`, wenn das Zeichen nicht zaehlt: anderes Geraet, gesperrt oder fremd. Dann bleibt die Zeile, wie sie ist.
export async function recordIntakeSignOfLife(
  tx: Tx,
  { deviceId }: IntakeSignOfLife,
  deps: Clock,
): Promise<boolean> {
  const res = await tx.execute(sql`
    update devices
       set last_seen_at = ${deps.now().toISOString()}::timestamptz
     where tenant_id = ${TENANT} and id = ${deviceId}
       and kind = 'annahme_tablet' and revoked_at is null
  `);
  return rowCountOf(res) > 0;
}

// Ein einziges Tablet mit frischem Zeichen genuegt. Liest nur und nimmt keine Sperre: Die Frage stellt sich waehrend eines
// Anrufs.
export async function isIntakeDeviceReachable(tx: Tx, now: Date): Promise<boolean> {
  const silentSince = new Date(now.getTime() - INTAKE_DEVICE_SILENT_AFTER_MS).toISOString();
  const res = await tx.execute<{ reachable: boolean }>(sql`
    select exists (
      select 1 from devices
       where tenant_id = ${TENANT} and kind = 'annahme_tablet' and revoked_at is null
         and last_seen_at > ${silentSince}::timestamptz
    ) as reachable
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('isIntakeDeviceReachable: Abfrage ohne Zeile');
  return row.reachable;
}
