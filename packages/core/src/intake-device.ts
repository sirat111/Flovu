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

// `lastSeenAt`: das juengste Zeichen aller Annahme-Tablets, `null`, wenn es nie eines gab.
export type IntakeStaffing =
  | { readonly reachable: true; readonly lastSeenAt: Date }
  | { readonly reachable: false; readonly lastSeenAt: Date | null };

// Ein einziges Tablet mit frischem Zeichen genuegt. Liest nur und nimmt keine Sperre: Die Frage stellt sich waehrend eines
// Anrufs.
export async function readIntakeStaffing(tx: Tx, now: Date): Promise<IntakeStaffing> {
  const res = await tx.execute<{ last_seen_ms: string | null }>(sql`
    select floor(extract(epoch from max(last_seen_at)) * 1000)::text as last_seen_ms
      from devices
     where tenant_id = ${TENANT} and kind = 'annahme_tablet' and revoked_at is null
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('readIntakeStaffing: Abfrage ohne Zeile');
  if (row.last_seen_ms === null) return { reachable: false, lastSeenAt: null };
  const lastSeenAt = new Date(Number(row.last_seen_ms));
  const reachable = now.getTime() - lastSeenAt.getTime() < INTAKE_DEVICE_SILENT_AFTER_MS;
  return { reachable, lastSeenAt };
}

export async function isIntakeDeviceReachable(tx: Tx, now: Date): Promise<boolean> {
  return (await readIntakeStaffing(tx, now)).reachable;
}
