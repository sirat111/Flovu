import { readRevisionPositions } from '@fluvo/core';
import { canonicalOrderId, sql, type Tx } from '@fluvo/db';
import {
  reprintCopiesOf,
  type OrderEventType,
  type PrintCopyLabel,
  type ReprintCopies,
  type ReprintReason,
} from '@fluvo/schemas';
import { onPaper } from './paper-rule.js';
import { warnRevisionUnreadable } from './printing-log.js';
import { diffPositions } from './receipt-diff.js';

const DRIVER: PrintCopyLabel = 'fahrer_kunde';

// Ereignisse, die etwas auf dem Bon der Küche ändern, ohne eine neue Fassung zu schreiben: die Zeit im Kopf (mit dem
// Merkmal Vorbestellung) und die Notiz der Bestellung. Die Positionen hängen an der Fassung und werden verglichen. Die
// Adresse samt Zone, Gebühr und „Adresse nachtragen“ sowie die Bestellart (Kopf „ABHOLUNG“) zählen bewusst nur für
// den Fahrer: Ändern sie sich allein, braucht nur er einen neuen Bon.
// Name und Rufnummer ändert kein Befehl einer offenen Bestellung, Kanal und Eingang ändern sich nie.
const KITCHEN_TEXT_EVENTS: readonly OrderEventType[] = ['order.time_changed', 'order.note_changed'];

// Alles, was irgendetwas auf dem Bon ändert, ohne eine neue Fassung zu schreiben: dazu die nachgetragene Lieferadresse.
export const BON_TEXT_EVENTS: readonly OrderEventType[] = [
  ...KITCHEN_TEXT_EVENTS,
  'order.delivery_address_completed',
];

// Welche Exemplare ein geänderter Bon braucht, wenn sich für den Fahrer `reason` geändert hat (FA-11, ADR 0022
// Punkt 9). Gleich für „Drucken“ im Pflicht-Hinweis und für das Angebot nach dem Ändern. Mit geändertem Betrag immer
// beide (`reprintCopiesOf`). Sonst — nur Adresse oder Bestellart — allein der Fahrer, aber nur, wenn auf dem Bon der
// Küche heute dasselbe stünde wie auf ihrem Papier:
//  - Die Küche kocht dasselbe: Ein gleicher Betrag heißt nicht gleicher Inhalt (eine Notiz, ein Tausch gegen einen
//    gleich teuren Artikel). Verglichen wird wie auf dem geänderten Bon (`diffPositions`: Positionen, Auswahl, Extras,
//    Weglassungen, Notizen, Kombis, Menge).
//  - Seit dem Papier kam kein Ereignis, das den Bon ohne neue Fassung ändert (`KITCHEN_TEXT_EVENTS`). Der Stand des
//    Papiers wie beim Fahrer (`driverPaper`): das beim Abholen gemerkte Ereignis, vor Migration 0052 das letzte bis zur
//    Abholzeit.
// Liegt kein Küchen-Bon auf Papier oder ist eine der beiden Fassungen nicht zu lesen, vorsichtshalber beide; eine
// unlesbare Fassung bricht nichts ab, sie wird nur mit Kennungen gemeldet. Nur Lesen; Bestellung, Aufträge und
// Ereignisse an `tenant_id` gebunden, die Fassungen liest der Kern unter dem Restaurant der Transaktion (Regel 6).
export async function readReprintCopies(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderId: string },
  reason: ReprintReason,
): Promise<ReprintCopies> {
  if (reprintCopiesOf(reason) === 'both') return 'both';
  return (await kitchenBonAsOnPaper(tx, scope)) ? 'driver_only' : 'both';
}

// Das Papier der Küche: der jüngste Auftrag auf Papier, der nicht dem Fahrer gilt (bei Lieferung `station`, bei einer
// Abholung, die zur Lieferung wurde, `single`), mit der beim Abholen gemerkten Fassung — vor Migration 0052 die beim
// Anlegen — und dem gemerkten Ereignis.
async function kitchenBonAsOnPaper(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderId: string },
): Promise<boolean> {
  const tenantId = scope.tenantId;
  const orderId = canonicalOrderId(scope.orderId);
  const res = await tx.execute<{
    current_revision: string | number;
    paper_revision: string | number | null;
    text_changed: boolean;
  }>(sql`
    select o.current_revision, k.revision as paper_revision,
           exists (
             select 1 from order_events e
              where e.tenant_id = ${tenantId} and e.order_id = o.id and e.order_id is not null
                and e.seq > k.seq
                and e.type in (${sql.join(
                  KITCHEN_TEXT_EVENTS.map((type) => sql`${type}`),
                  sql`, `,
                )})
           ) as text_changed
      from orders o
      left join lateral (
        select coalesce(j.rendered_revision, j.revision) as revision,
               coalesce(j.rendered_event_seq,
                        (select max(e.seq) from order_events e
                          where e.tenant_id = j.tenant_id and e.order_id = j.order_id
                            and e.order_id is not null and e.occurred_at <= j.fetched_at),
                        0) as seq
          from print_jobs j
         where j.tenant_id = ${tenantId} and j.order_id = o.id
           and j.copy_label <> ${DRIVER} and ${onPaper(sql`j`)}
         order by j.fetched_at desc, j.created_at desc, j.id desc
         limit 1
      ) k on true
     where o.tenant_id = ${tenantId} and o.id = ${orderId}
  `);
  const row = res.rows[0];
  if (row === undefined || row.paper_revision === null || row.text_changed) return false;
  const paperRevision = Number(row.paper_revision);
  const currentRevision = Number(row.current_revision);
  if (paperRevision === currentRevision) return true;
  // Nacheinander: eine Transaktion, eine Verbindung.
  const paper = await readRevisionPositions(tx, orderId, paperRevision);
  const current = await readRevisionPositions(tx, orderId, currentRevision);
  for (const [read, revision] of [
    [paper, paperRevision],
    [current, currentRevision],
  ] as const) {
    if (!read.ok && read.reason === 'unreadable') {
      warnRevisionUnreadable({ tenant_id: tenantId, order_id: orderId, revision });
    }
  }
  if (!paper.ok || !current.ok) return false;
  const diff = diffPositions(paper.revision, current.revision);
  return (
    diff.added.positions.length === 0 &&
    diff.added.combo_groups.length === 0 &&
    diff.removed.length === 0
  );
}
