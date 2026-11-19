import { sql, type Tx } from '@fluvo/db';
import { type CustomerSearchResponse, phoneKeyOf, type RememberedCustomer } from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Gemerkter Kunde bei der Uebernahme (ADR 0066 Abschnitt 3a): nur der genaue Treffer auf die ganze Rufnummer.
// Der Schluessel entsteht mit derselben Regel wie beim Merken (`phoneKeyOf`), daher finden sich „030 …", „+49 30 …"
// und „0049 30 …"; eine Teilnummer ergibt einen anderen Schluessel und trifft nie. Der Schluessel ist je Restaurant
// eindeutig, es gibt also hoechstens einen Treffer. Ergibt die Eingabe keinen Schluessel, gibt es keinen Treffer —
// das ist kein Fehler. Nur lesen: ob die Uebernahme einen Zeitpunkt setzt, ist noch offen (ADR 0066 Abschnitt 6).
export async function findRememberedCustomerByPhone(
  tx: Tx,
  phone: string,
): Promise<CustomerSearchResponse> {
  const phoneKey = phoneKeyOf(phone);
  if (phoneKey === null) return { customer: null };
  const res = await tx.execute<RememberedCustomer>(sql`
    select id, name, phone_display, street, house_number, postal_code, city_district, floor
      from customers
     where tenant_id = ${TENANT}
       and phone_key = ${phoneKey}
  `);
  return { customer: res.rows[0] ?? null };
}
