import { sql, type Tx } from '@fluvo/db';
import { PhoneSuffixSchema, type PhoneSuffixSearchResponse } from '@fluvo/schemas';
import { readDayPageInOrder } from './day-orders.js';
import { businessDayContext } from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';

// Suche nach dem Ende der Rufnummer auf der Seite „Heute" (ADR 0033). Die Rufnummer ist Freitext (nicht
// E.164-normalisiert), darum zaehlen nur ihre Ziffern; Leerzeichen, Schraegstrich, Bindestrich und `+`
// werden uebergangen. Die Rufnummer verlaesst die Datenbank nie — das Ergebnis sind nur IDs.

export type PhoneSuffixSearchResult = Readonly<PhoneSuffixSearchResponse>;

// Durchsucht genau die Tagesseite, die `readDayOrders` mit derselben Obergrenze zeigt — die Liste UND
// die als `incomplete` ausgesonderten Belege: fragt ein Kunde nach einer Bestellung, die als „Bitte
// ansehen" markiert ist, muss die Suche sie finden — solange der Inhaber sie nicht als gesehen markiert hat; danach
// fehlt sie auf der Seite und damit auch hier (ADR 0041). `truncated` uebernimmt die Kuerzung der Seite.
// Der Vergleich laeuft in SQL; das LIKE-Muster ist ein Parameter
// und kann kein `%`/`_` enthalten, weil der Suffix vorher auf reine Ziffern geprueft ist.
export async function searchOrderIdsByPhoneSuffix(
  tx: Tx,
  now: Date,
  suffix: string,
  options: { readonly limit: number },
): Promise<PhoneSuffixSearchResult> {
  const checked = PhoneSuffixSchema.safeParse(suffix);
  // Die Grenze (Route) hat den Suffix schon geprueft; ein ungueltiger Suffix hier ist ein Programmfehler.
  // Die Meldung nennt den Suffix nicht (Personendatum).
  if (!checked.success) throw new Error('searchOrderIdsByPhoneSuffix: ungueltiger Suffix');
  const day = await businessDayContext(tx, now);
  const { page, ids: pageIds } = await readDayPageInOrder(tx, day, { limit: options.limit });
  if (pageIds.length === 0) return { order_ids: [], truncated: page.truncated };
  const res = await tx.execute<{ order_id: string }>(sql`
    select d.order_id
      from order_customer_details d
     where d.tenant_id = ${TENANT}
       and d.order_id in ${pageIds}
       and regexp_replace(d.contact_phone, '[^0-9]', '', 'g') like ${`%${checked.data}`}
  `);
  // Neueste zuerst, wie die Seite.
  const hits: ReadonlySet<string> = new Set(res.rows.map((row) => row.order_id));
  return { order_ids: pageIds.filter((id) => hits.has(id)), truncated: page.truncated };
}
