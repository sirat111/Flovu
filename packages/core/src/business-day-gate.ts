import { sql, type Tx } from '@fluvo/db';
import { closingLockKey, LOCK_TENANT_ID } from './closing-lock.js';
import { TENANT } from './sql-helpers.js';

// Tor fuer neue Bestellungen: Ein abgeschlossener Geschaeftstag nimmt keine Bestellung mehr an, seine Zahlen
// stehen fest (Q50, FA-16). Die Pruefung laeuft unter demselben Advisory-Lock auf (Tenant, Geschaeftstag) wie
// `closeBusinessDay`, sonst koennte sich ein Abschluss zwischen Pruefung und Commit der Bestellung schieben.
//
// Geteilt statt exklusiv: Anlagen schliessen einander nicht aus, nur den Abschluss. Der Lock haelt bis zum Ende
// der Transaktion.
//
// Sperr-Reihenfolge, deadlockfrei: Die Anlage nimmt den Advisory-Lock, BEVOR sie eine Zeile sperrt oder
// schreibt (Bestellnummern-Zaehler, neue Bestellung); bis dahin liest sie nur (Karte, Zonen, Oeffnungszeit).
// Danach wartet sie auf keine bestehende Bestellzeile.
// `closeBusinessDay` nimmt erst den Advisory-Lock, dann FOR UPDATE auf offene Bestellungen; der Endzustands-
// Storno erst seine Bestellzeile, dann den Advisory-Lock. Wer hier auf den Lock wartet, haelt also nichts, worauf
// einer der beiden wartet, und wer ihn hier haelt, wartet auf nichts, was einer der beiden haelt.
// Ablegen eines Angebots und Anlegen aus ihm (ADR 0070) nehmen vorher die Sperre ihres Gespraechs
// (`saved-quotes.ts`), nie danach: Die Gespraechssperre kommt immer vor dieser.
export async function isBusinessDayClosedForNewOrders(
  tx: Tx,
  businessDate: string,
): Promise<boolean> {
  const tenantRes = await tx.execute<{ tid: string }>(sql`select ${LOCK_TENANT_ID} as tid`);
  const tid = tenantRes.rows[0]?.tid;
  if (tid === undefined) throw new Error('createOrder: app.tenant_id nicht gesetzt');
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtextextended(${closingLockKey(tid, businessDate)}, 0))`,
  );
  return readBusinessDayClosed(tx, businessDate);
}

// Nur nachsehen, ohne die Sperre des Tors: fuer Auskuenfte, die nichts festschreiben und nicht warten duerfen. Ein
// Abschluss, der sich danach dazwischenschiebt, wird beim Anlegen vom Tor abgewiesen.
export async function readBusinessDayClosed(tx: Tx, businessDate: string): Promise<boolean> {
  // Der Tenant-Filter ist die zweite Sicherung neben RLS (Regel 6).
  const closed = await tx.execute(
    sql`select 1 from business_day_closings
         where tenant_id = ${TENANT} and business_date = ${businessDate}::date`,
  );
  return closed.rows[0] !== undefined;
}
