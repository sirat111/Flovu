import { sql, type Tx } from '@fluvo/db';
import { LIVE_STATE_CALLBACK_LIMIT, OPEN_STATES, type LiveState } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Leseweg der Live-Meldung (ADR 0076): Hat sich an den offenen Bestellungen oder Rueckruf-Zetteln etwas geaendert, und
// was klingelt? Die Kennungen sind Pruefsummen ueber den gespeicherten Stand, kein hoechster Zeitstempel: Der verpasste
// eine Aenderung, die frueher begann und spaeter gespeichert wurde. Alles steht in einer Anweisung, damit Kennungen und
// Zahlen denselben Stand zeigen. Keine Personendaten; ob ein Zettel eine Nummer hat, geht als ja/nein ein, nie sie selbst.

// Notdruck einer nicht quittierten Bestellung (ADR 0010): Danach klingelt sie nicht mehr, quittiert ist sie damit nicht.
const PRINTED_UNACKNOWLEDGED = 'order.printed_unacknowledged';

type Row = {
  readonly orders_revision: string;
  readonly ringing_count: number;
  readonly callbacks_revision: string;
  readonly open_callback_ids: readonly string[];
  readonly open_callback_count: number;
};

export async function readLiveState(tx: Tx, now: Date): Promise<LiveState> {
  // Die Ereignisse als `lateral` mit Aggregat: So liest der Plan je offener Bestellung nur ihre eigenen ueber den
  // eindeutigen Index, nie das ganze Protokoll. Aggregate ohne `group by` liefern auch ohne Treffer eine Zeile.
  const res = await tx.execute<Row>(sql`
    select open_orders.*, open_tickets.*
      from (
        select md5(coalesce(string_agg(concat(o.id, ':', e.last_seq), ',' order by o.id), '')) as orders_revision,
               (count(*) filter (where not o.acknowledged and e.printed is not true))::int as ringing_count
          from orders o
         cross join lateral (
           select max(seq) as last_seq, bool_or(type = ${PRINTED_UNACKNOWLEDGED}) as printed
             from order_events
            where tenant_id = ${TENANT} and order_id = o.id
         ) e
         where o.tenant_id = ${TENANT} and o.status in ${[...OPEN_STATES]}
      ) open_orders
     cross join (
        select md5(coalesce(string_agg(
                 concat(id, ':', callback_phone is not null, ':', order_id), ',' order by id
               ), '')) as callbacks_revision,
               coalesce(
                 (array_agg(id::text order by created_at desc, id desc))[1:${LIVE_STATE_CALLBACK_LIMIT}::int], '{}'
               ) as open_callback_ids,
               count(*)::int as open_callback_count
          from callback_tickets
         where tenant_id = ${TENANT} and resolved_at is null
      ) open_tickets
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('readLiveState: Abfrage ohne Zeile');
  return {
    orders_revision: row.orders_revision,
    callbacks_revision: row.callbacks_revision,
    ringing_count: row.ringing_count,
    open_callback_ids: [...row.open_callback_ids],
    open_callback_count: row.open_callback_count,
    checked_at: now.toISOString(),
  };
}
