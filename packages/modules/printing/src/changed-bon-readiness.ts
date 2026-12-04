import { sql, type Tx } from '@fluvo/db';
import type { PrintCopyLabel } from '@fluvo/schemas';
import { freshlyFetched, onActivePrinter, onPaper, waitingOnActivePrinter } from './paper-rule.js';

// Vorab-Prüfung für einen geänderten Bon (FA-06 4e), damit die Route sagt, was im Handler sonst still entfiele:
//  - unknown: die Bestellung ist in diesem Restaurant nicht zu sehen; der Kern-Befehl antwortet dann `not_found`.
//  - busy: der Drucker hat gerade einen Bon dieser Bestellung abgeholt und nicht bestätigt; er käme sonst doppelt.
//    Nur solange er frisch abgeholt ist (`freshlyFetched`) — dieselbe Regel, nach der der Handler einen alten Auftrag
//    zurückzieht und den geänderten trotzdem anlegt.
//  - ready: es liegt ein Bon auf Papier (`onPaper`).
//  - waiting: noch nichts auf Papier, aber ein Bon wartet an einem aktiven Drucker; er druckt beim Abholen ohnehin die
//    neue Fassung. Was an einem widerrufenen Drucker liegt, wartet umsonst und zählt weder hier noch als belegt.
//  - nothing_printed: nichts auf Papier und nichts wartet; es gibt keinen Bon, der sich ändern könnte.
// Dieselbe Papier-Grundlage wie der Pflicht-Hinweis (`readReprintState`), damit Hinweis, Bereitschaft und Wahl sich
// nicht widersprechen. Nur Lesen, ohne Sperre: Das Abholen sperrt erst den Auftrag, dann die Bestellung; der
// Kern-Befehl danach sperrt nur die Bestellung. Die Bestellung bindet zusätzlich an `tenant_id` (Regel 6).
export type ChangedBonReadiness = 'unknown' | 'busy' | 'ready' | 'waiting' | 'nothing_printed';

// `onlyCopy`: Druckt nur dieses Exemplar, steht ihm nur ein gerade abgeholter Bon desselben Exemplars im Weg.
export async function readChangedBonReadiness(
  tx: Tx,
  scope: {
    readonly tenantId: string;
    readonly orderId: string;
    readonly onlyCopy?: PrintCopyLabel;
  },
  now: Date,
): Promise<ChangedBonReadiness> {
  const sameCopy = scope.onlyCopy === undefined ? sql`true` : sql`j.copy_label = ${scope.onlyCopy}`;
  const res = await tx.execute<{ known: boolean; busy: boolean; out: boolean; waiting: boolean }>(
    sql`
      select
        exists (
          select 1 from orders where tenant_id = ${scope.tenantId} and id = ${scope.orderId}
        ) as known,
        coalesce(bool_or(${freshlyFetched(sql`j`, now)} and ${onActivePrinter(sql`j`)} and ${sameCopy}), false)
          as busy,
        coalesce(bool_or(${onPaper(sql`j`)}), false) as out,
        coalesce(bool_or(${waitingOnActivePrinter(sql`j`)}), false) as waiting
        from print_jobs j
       where j.tenant_id = ${scope.tenantId} and j.order_id = ${scope.orderId}
    `,
  );
  const row = res.rows[0];
  if (row?.known !== true) return 'unknown';
  if (row.busy) return 'busy';
  if (row.out) return 'ready';
  return row.waiting ? 'waiting' : 'nothing_printed';
}
