import { sql, type Tx } from '@fluvo/db';

// Beendet alle offenen Sitzungen einer Person, auf jedem Geraet, in der Transaktion des Aufrufers. Gebraucht,
// wenn ihr PIN neu gesetzt wird: ein uebernommener Zugang ist erst zurueckgeholt, wenn auch die laufende
// Sitzung endet, nicht erst nach Ablauf des 24-Stunden-Deckels (ADR 0025). Die Zeile bleibt als Historie.
// Den Tenant begrenzt die Row-Level-Security der Transaktion; schon beendete Sitzungen behalten Zeitpunkt
// und Grund. Nur intern — bewusst nicht aus index.ts exportiert.
export async function endSessionsAfterPinReset(tx: Tx, userId: string, now: Date): Promise<void> {
  await tx.execute(sql`
    update auth_sessions
       set ended_at = ${now}::timestamptz, end_reason = 'pin_reset'
     where user_id = ${userId} and ended_at is null
  `);
}
