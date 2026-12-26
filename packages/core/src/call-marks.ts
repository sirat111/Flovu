import { sql } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// Zwei Merkmale der offenen Liste, beim Lesen berechnet, nirgends gespeichert. Beide fragen nur in der Datenbank nach
// der Rufnummer: Heraus kommt, ob sie fehlt, oder die Nummer einer anderen Bestellung, nie sie selbst (ADR 0038).

// Eine Lieferung `o`, deren Gast niemand anrufen kann, weil keine Rufnummer dabei ist (`d`: ihre Kundenzeile).
export const WITHOUT_PHONE = sql`(o.order_type = 'delivery' and d.contact_phone is null)`;

// So kurz nach der ersten zaehlt eine gleiche Bestellung desselben Gastes als womoeglich doppelt: Das Gespraech brach
// ab, oder er war sich nicht sicher, ob es geklappt hat, und rief gleich noch einmal an.
export const POSSIBLE_DUPLICATE_MINUTES = 15;

// Gerichte, Groessen und Mengen der heutigen Fassung einer Bestellung, unabhaengig von der Reihenfolge und davon, wie
// sie auf Zeilen verteilt sind. Extras und Notizen zaehlen nicht: Beim zweiten Mal sagt sie der Gast oft anders.
const contentOf = (order: ReturnType<typeof sql>) => sql`(
    select array_agg(line.content order by line.content) from (
      select jsonb_build_array(i.item_name_snapshot, i.variant_name_snapshot, sum(i.quantity))::text as content
        from order_items i
       where i.tenant_id = ${TENANT} and i.order_id = ${order}.id and i.revision = ${order}.current_revision
       group by i.item_name_snapshot, i.variant_name_snapshot
    ) line
  )`;

// Die Nummer der letzten nicht stornierten Bestellung mit derselben Rufnummer und demselben Inhalt fuer denselben
// Geschaeftstag, die hoechstens `POSSIBLE_DUPLICATE_MINUTES` vor `o` einging; sonst NULL. Nur ein Hinweis fuer
// Menschen: Der Gast kann dasselbe auch zweimal wollen, abgelehnt wird deshalb nichts.
// `offset 0` haelt die Reihenfolge fest: erst der Tag und das Zeitfenster, dann an den wenigen Treffern die Rufnummer
// und zuletzt der Inhalt. Die Rufnummer steht bewusst ausserhalb: Innen naehme Postgres den Rufnummern-Index und laese je
// offener Bestellung jede alte Bestellung dieser Nummer.
export const POSSIBLE_DUPLICATE_OF = sql`(
    select p.order_number
      from (
        select e.id, e.order_number, e.current_revision, e.created_at, ed.contact_phone_key
          from orders e
          join order_customer_details ed on ed.order_id = e.id and ed.tenant_id = e.tenant_id
         where e.tenant_id = ${TENANT}
           and e.business_date = o.business_date
           and e.created_at < o.created_at
           and e.created_at >= o.created_at - make_interval(mins => ${POSSIBLE_DUPLICATE_MINUTES}::int)
           and e.status <> 'cancelled'
        offset 0
      ) p
     where p.contact_phone_key = d.contact_phone_key
       and ${contentOf(sql`p`)} = ${contentOf(sql`o`)}
     order by p.created_at desc, p.id desc
     limit 1
  )`;
