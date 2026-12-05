import { canonicalOrderId, sql, type Tx } from '@fluvo/db';
import {
  OrderStatusSchema,
  OrderTypeSchema,
  isTerminalStatus,
  type OrderStatus,
  type OrderType,
  type PrintCopyLabel,
  type ReprintNotice,
  type ReprintReason,
} from '@fluvo/schemas';
import { onActivePrinter, onPaper, waitingOnActivePrinter } from './paper-rule.js';
import { readReprintCopies } from './reprint-copies.js';

const DRIVER: PrintCopyLabel = 'fahrer_kunde';

interface OrderScope {
  readonly tenantId: string;
  readonly orderId: string;
}

// Stand des Pflicht-Hinweises einer Bestellung (FA-11 3d, ADR 0022 Punkt 9): Bestellart, Status, heutige Fassung und
// der Hinweis, solange er offen ist. `null`: Die Bestellung ist in diesem Restaurant nicht zu sehen.
export interface ReprintState {
  readonly orderType: OrderType;
  readonly status: OrderStatus;
  readonly revision: number;
  readonly notice: ReprintNotice | null;
}

// Derselbe Stand für die Liste: Sie braucht nur, ob der Hinweis offen ist, nicht die Exemplare (`copies`). Die lesen
// die Fassungen der Bestellung und bleiben deshalb dem einzelnen Hinweis vorbehalten (`readReprintState`): So bleibt
// die Liste eine Abfrage, und eine unlesbare Fassung kippt sie nicht.
export type ListedReprintNotice = Omit<ReprintNotice, 'copies'>;
export interface ListedReprintState extends Omit<ReprintState, 'notice'> {
  readonly notice: ListedReprintNotice | null;
}

// Offen ist der Hinweis, wenn alles zusammen gilt:
//  - die Bestellung ist eine Lieferung und in keinem Endzustand (dieselben Endzustände wie der Druckzustand);
//  - für den Fahrer wartet kein Bon an einem aktiven Drucker: Ein wartender druckt beim Abholen ohnehin den heutigen
//    Stand. Was an einem widerrufenen Drucker wartet, druckt nie und zählt nicht;
//  - es gibt eine Grundlage, und seit ihr hat sich der Betrag gegenüber ihrem oder die Adresse geändert;
//  - seit der letzten solchen Änderung ist keine Wahl protokolliert, die noch gilt.
//
// Grundlage ist, was der Fahrer kennt:
//  - Zuerst das Papier: der jüngste Auftrag des Fahrer-Exemplars auf Papier (`onPaper`), mit der beim Abholen
//    gemerkten Fassung — bei Aufträgen von vor Migration 0052 die beim Anlegen — und dem beim Abholen gemerkten
//    Ereignis (vor 0052: das letzte bis zur Abholzeit). Ein Nachdruck der Küche verschiebt sie nicht.
//  - Nur wenn es für den Fahrer gar keinen lebenden Auftrag gibt — etwa nach einem Wechsel von Abholung zu
//    Lieferung —, gilt der jüngste Auftrag auf Papier überhaupt; ein gescheiterter Fahrer-Bon heißt dagegen: beim
//    Fahrer liegt nichts.
//  - Ist danach „Fahrer anders informiert“ protokolliert, kennt der Fahrer den Stand dieser Wahl: ihren Betrag
//    (`to_total_cents`), und gezählt wird erst ab ihr.
//  - Nach „Drucken“ bleibt das Papier die Grundlage; die Wahl schließt den Hinweis, bis ihr Fahrer-Bon gedruckt ist
//    (dann ist er die Grundlage). Sie gilt nicht mehr, sobald ihr Bon-Wunsch dem Druck-Modul zugestellt (oder die
//    Zustellung aufgegeben) ist und seit der Wahl kein lebender Fahrer-Bon entstand — keiner auf Papier und keiner, der
//    an einem aktiven Drucker wartet, gleich welcher Bon-Art: kein Drucker mehr, oder der Bon scheiterte. Dann ist der
//    Hinweis wieder offen.
//
// Weiter:
//  - Der Grund nennt nur, was seit der Grundlage anders ist; war die Grundlage der Bon einer Abholung (ohne spätere
//    „Fahrer anders informiert“), ist es die Bestellart.
//  - `notice_seq` ist das Ereignis der letzten Änderung: Eine Wahl gilt nur dem Hinweis, den die Person sah.
//  - `copies` (was „Drucken“ anfordert, `readReprintCopies`) nur beim einzelnen Hinweis (`readReprintState`), nie in der
//    Liste; nur bei einem Grund ohne Betrag liest das die Fassungen.
//  - Adress-Änderungen zeigen `order.delivery_address_completed` und `order.amended` mit `address_changed: true`;
//    ältere Ereignisse ohne das Merkmal zählen nur mit ihrem Betrag.
//  - Der Betrag ist der zahlbare, auch mit Gesamtpreis von Hand (CHECK `order_revisions_manual_total_payable_ck`).
//  - Nur Lesen, ohne Sperre; jede Tabelle zusätzlich an `tenant_id` gebunden (Regel 6). Damit `rendered_event_seq` zum
//    gerenderten Stand passt, sperrt jeder Befehl, der Betrag oder Adresse ändert, die Bestellung `for update` (das
//    Abholen hält sie geteilt, bis der Bon gerendert ist); wer wählt, sperrt sie vorher ebenso
//    (`lockOrderForDecision`).
//  - Viele Bestellungen in einer Abfrage (die Liste der Übersicht): je Bestellung über die Indizes
//    `print_jobs_copy_newest_idx` und `order_events_tenant_order_seq_uq`. Dieser ist ein Teil-Index (`order_id is not
//    null`); das folgert der Planer schon aus der Gleichheit mit `o.id`. Die ausdrückliche Bedingung an jeder
//    Ereignis-Abfrage schadet nicht, nötig ist sie nicht.
export async function readReprintStates(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderIds: readonly string[] },
): Promise<Map<string, ListedReprintState>> {
  const states = new Map<string, ListedReprintState>();
  if (scope.orderIds.length === 0) return states;
  const tenantId = scope.tenantId;
  const res = await tx.execute<NoticeRow>(sql`
    select o.id, o.order_type, o.status, o.current_revision, o.total_cents,
           b.total as printed_total_cents, b.type_switched, x.address_changed, x.last_change_seq, x.decision_seq,
           w.driver_waiting
      from orders o
      left join lateral ${driverPaper(tenantId)} p on true
      left join lateral (
        -- Nur ein lesbarer Betrag; ein unlesbarer fällt auf den der Grundlage zurück, statt die ganze Liste zu kippen.
        select e.seq,
               case when e.payload ->> 'to_total_cents' ~ '^[0-9]{1,15}$'
                    then (e.payload ->> 'to_total_cents')::bigint end as total
          from order_events e
         where e.tenant_id = ${tenantId} and e.order_id = o.id and e.order_id is not null
           and e.type = 'order.reprint_decision' and e.payload ->> 'decision' = 'driver_informed'
           and e.seq > p.seq
         order by e.seq desc
         limit 1
      ) i on true
      left join lateral (
        select coalesce(i.seq, p.seq) as seq, coalesce(i.total, r.total_cents) as total,
               (i.seq is null and r.order_type <> 'delivery') as type_switched
          from order_revisions r
         where r.tenant_id = ${tenantId} and r.order_id = o.id and r.revision = p.revision
      ) b on true
      left join lateral (
        select bool_or(s.address) as address_changed,
               max(s.seq) filter (where s.address or s.amount) as last_change_seq,
               max(s.seq) filter (where s.decided) as decision_seq
          from (
            select e.seq,
                   ${addressChange(sql`e`)} as address,
                   (e.type = 'order.amended'
                     and e.payload -> 'from_total_cents' is distinct from e.payload -> 'to_total_cents')
                     as amount,
                   (e.type = 'order.reprint_decision'
                     and not (e.payload ->> 'decision' = 'printed' and ${printedDecisionLapsed(tenantId)}))
                     as decided
              from order_events e
             where e.tenant_id = ${tenantId} and e.order_id = o.id and e.order_id is not null
               and e.seq > b.seq
          ) s
      ) x on true
      cross join lateral (
        select exists (
          select 1 from print_jobs q
           where q.tenant_id = ${tenantId} and q.order_id = o.id
             and q.copy_label = ${DRIVER} and ${waitingOnActivePrinter(sql`q`)}
        ) as driver_waiting
      ) w
     where o.tenant_id = ${tenantId}
       and o.id in (${sql.join(
         scope.orderIds.map((id) => sql`${id}::uuid`),
         sql`, `,
       )})
  `);
  for (const row of res.rows) {
    const orderType = OrderTypeSchema.parse(row.order_type);
    const status = OrderStatusSchema.parse(row.status);
    const notice = noticeOf(orderType, status, row);
    states.set(row.id, { orderType, status, revision: Number(row.current_revision), notice });
  }
  return states;
}

// Die Papier-Grundlage des Fahrers als Unterabfrage je Bestellung `o` (Spalten `revision`, `seq`; keine Zeile: nichts
// auf Papier, das für den Fahrer zählt). Regeln siehe `readReprintStates`.
function driverPaper(tenantId: string): SqlFragment {
  return sql`(
        select coalesce(j.rendered_revision, j.revision) as revision,
               coalesce(j.rendered_event_seq,
                        (select max(e.seq) from order_events e
                          where e.tenant_id = j.tenant_id and e.order_id = j.order_id
                            and e.order_id is not null and e.occurred_at <= j.fetched_at),
                        0) as seq
          from print_jobs j
         where j.tenant_id = ${tenantId} and j.order_id = o.id
           and ${onPaper(sql`j`)}
           and (j.copy_label = ${DRIVER}
             or not exists (
               select 1 from print_jobs d
                where d.tenant_id = j.tenant_id and d.order_id = j.order_id
                  and d.copy_label = ${DRIVER} and d.status <> 'withdrawn'
                  and (d.status <> 'queued' or ${onActivePrinter(sql`d`)})
             ))
         order by (j.copy_label = ${DRIVER}) desc, j.fetched_at desc, j.created_at desc, j.id desc
         limit 1
      )`;
}

// Hat das Ereignis die Adresse geändert? Ältere Änderungen ohne das Merkmal zählen nicht.
function addressChange(e: SqlFragment): SqlFragment {
  return sql`(${e}.type = 'order.delivery_address_completed'
                     or (${e}.type = 'order.amended' and ${e}.payload -> 'address_changed' = 'true'::jsonb))`;
}

// Eine Wahl „Drucken“ (Ereignis `e`) gilt nicht mehr: Ihr Bon-Wunsch ist dem Druck-Modul zugestellt oder seine
// Zustellung aufgegeben (`failed`, auch hinter einem gescheiterten Ereignis blockiert), und seit der Wahl entstand kein
// lebender Fahrer-Bon — auf Papier oder wartend an einem aktiven Drucker. Verglichen wird über die Zeit, nicht über die
// Folgenummer: Ein wartender Auftrag kennt noch kein Ereignis. Ein Fahrer-Bon aus einer Transaktion, die vor der Wahl
// begann, kann hier übersehen werden; das ändert nichts, denn wartet er, ist der Hinweis über `driver_waiting` zu, und
// liegt er auf Papier, ist er selbst die Grundlage, und gezählt wird erst ab seinem Stand.
function printedDecisionLapsed(tenantId: string): SqlFragment {
  return sql`exists (
      select 1 from order_events c
        join event_dispatch dp on dp.tenant_id = c.tenant_id and dp.event_id = c.id
       where c.tenant_id = ${tenantId} and c.order_id = e.order_id and c.order_id is not null
         and c.type = 'order.changed_bon_requested' and c.seq > e.seq
         and dp.status in ('dispatched', 'failed')
    )
    and not exists (
      select 1 from print_jobs n
       where n.tenant_id = ${tenantId} and n.order_id = e.order_id
         and n.copy_label = ${DRIVER} and n.created_at >= e.occurred_at
         and (${onPaper(sql`n`)} or ${waitingOnActivePrinter(sql`n`)})
    )`;
}

type SqlFragment = ReturnType<typeof sql>;

type NoticeRow = {
  readonly id: string;
  readonly order_type: string;
  readonly status: string;
  readonly current_revision: string | number;
  readonly total_cents: string | number;
  readonly printed_total_cents: string | number | null;
  readonly type_switched: boolean | null;
  readonly address_changed: boolean | null;
  readonly last_change_seq: string | number | null;
  readonly decision_seq: string | number | null;
  readonly driver_waiting: boolean;
};

// Eine Bestellung; `null`: Sie ist in diesem Restaurant nicht zu sehen.
// Die ID im Pfad darf großgeschrieben sein; die Datenbank liefert sie klein zurück.
// Mit den Exemplaren, die „Drucken“ anfordert (`readReprintCopies`).
export async function readReprintState(tx: Tx, scope: OrderScope): Promise<ReprintState | null> {
  const orderId = canonicalOrderId(scope.orderId);
  const states = await readReprintStates(tx, { tenantId: scope.tenantId, orderIds: [orderId] });
  const listed = states.get(orderId);
  if (listed === undefined) return null;
  if (listed.notice === null) return { ...listed, notice: null };
  const copies = await readReprintCopies(
    tx,
    { tenantId: scope.tenantId, orderId },
    listed.notice.reason,
  );
  return { ...listed, notice: { ...listed.notice, copies } };
}

function noticeOf(
  orderType: OrderType,
  status: OrderStatus,
  row: Omit<NoticeRow, 'id' | 'order_type' | 'status' | 'current_revision'>,
): ListedReprintNotice | null {
  if (orderType !== 'delivery' || isTerminalStatus(status) || row.driver_waiting) return null;
  if (row.printed_total_cents === null || row.last_change_seq === null) return null;
  const noticeSeq = Number(row.last_change_seq);
  if (row.decision_seq !== null && Number(row.decision_seq) > noticeSeq) return null;
  const totals = {
    from_total_cents: Number(row.printed_total_cents),
    to_total_cents: Number(row.total_cents),
    notice_seq: noticeSeq,
  };
  const reason = reasonOf({
    typeSwitched: row.type_switched === true,
    amountChanged: totals.from_total_cents !== totals.to_total_cents,
    addressChanged: row.address_changed === true,
  });
  return reason === null ? null : { reason, ...totals };
}

function reasonOf(change: {
  readonly typeSwitched: boolean;
  readonly amountChanged: boolean;
  readonly addressChanged: boolean;
}): ReprintReason | null {
  // Der Fahrer hat noch gar keinen Bon: Eine Adresse gibt es für ihn nicht zu „ändern“, er braucht die ganze Lieferung.
  if (change.typeSwitched) return change.amountChanged ? 'order_type_and_amount' : 'order_type';
  if (change.amountChanged && change.addressChanged) return 'amount_and_address';
  if (change.amountChanged) return 'amount';
  return change.addressChanged ? 'address' : null;
}

// Was sich seit dem Papier des Fahrers geändert hat, als Grund wie im Pflicht-Hinweis — für den geänderten Bon auf
// Wunsch, der danach dieselben Exemplare druckt wie „Drucken“ (`readReprintCopies`). Dieselbe Grundlage wie der Hinweis
// (`driverPaper`), aber eine Wahl zählt nicht: „Fahrer anders informiert“ ändert nichts an dem, was auf Papier liegt,
// und der Bon ersetzt das Papier. Ob der Hinweis offen oder entschieden ist, spielt keine Rolle, ebenso ein wartender
// Fahrer-Bon (`driver_waiting` des Hinweises): Gefragt ist nur, was seit dem Papier anders ist; ob ein Bon überhaupt
// angefordert werden kann, sagt danach die Bereitschaft (`readChangedBonReadiness`). `null`: nicht zu
// sehen, keine Lieferung, nichts auf Papier, das für den Fahrer zählt, oder seither weder Betrag, Adresse noch
// Bestellart geändert. Nur Lesen, jede Tabelle an `tenant_id` gebunden (Regel 6).
export async function readChangeSincePaper(
  tx: Tx,
  scope: OrderScope,
): Promise<ReprintReason | null> {
  const tenantId = scope.tenantId;
  const res = await tx.execute<{
    order_type: string;
    total_cents: string | number;
    printed_total_cents: string | number | null;
    type_switched: boolean | null;
    address_changed: boolean | null;
  }>(sql`
    select o.order_type, o.total_cents, r.total_cents as printed_total_cents,
           (r.order_type <> 'delivery') as type_switched, a.address_changed
      from orders o
      left join lateral ${driverPaper(tenantId)} p on true
      left join order_revisions r
        on r.tenant_id = ${tenantId} and r.order_id = o.id and r.revision = p.revision
      left join lateral (
        select bool_or(${addressChange(sql`e`)}) as address_changed
          from order_events e
         where e.tenant_id = ${tenantId} and e.order_id = o.id and e.order_id is not null
           and e.seq > p.seq
      ) a on true
     where o.tenant_id = ${tenantId} and o.id = ${canonicalOrderId(scope.orderId)}
  `);
  const row = res.rows[0];
  if (row === undefined || OrderTypeSchema.parse(row.order_type) !== 'delivery') return null;
  if (row.printed_total_cents === null) return null;
  return reasonOf({
    typeSwitched: row.type_switched === true,
    amountChanged: Number(row.printed_total_cents) !== Number(row.total_cents),
    addressChanged: row.address_changed === true,
  });
}

// Nur der Hinweis, solange er offen ist; sonst `null`.
export async function readReprintNotice(tx: Tx, scope: OrderScope): Promise<ReprintNotice | null> {
  return (await readReprintState(tx, scope))?.notice ?? null;
}
