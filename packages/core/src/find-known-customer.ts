import { sql, type Tx } from '@fluvo/db';
import { phoneKeyOf, type KnownCustomerCheck, type RememberedCustomer } from '@fluvo/schemas';
import type { OrderCheckContext } from './order-check-context.js';
import { isOwnNumber, readTenantPhoneKeys } from './phone-key-rule.js';
import { TENANT } from './sql-helpers.js';

// Gemerkter Kunde zur Rufnummer des Anrufers, die der Server hereinreicht; ohne Nummer ist das Ergebnis `no_number`,
// kein Fehler. Gesucht wird mit derselben Regel wie beim Merken (`phoneKeyOf` mit der Ortsvorwahl des Restaurants, wie
// `findRememberedCustomerByPhone`), nur der genaue Treffer auf die ganze Nummer. Ruft die eigene Nummer des Restaurants
// an (etwa ueber eine Rufumleitung), ist das ebenfalls `no_number` (Q104): Sie gehoert keinem Gast. Gelesen werden nur
// ID und Adresse: Name, angezeigte Nummer und die Etage
// (Freitext, kann einen Namen tragen) verlassen die Datenbank fuer diesen Weg gar nicht erst, damit kein Aufrufer sie
// weitergeben kann. Liest nur.

// Die Spalten aus der Form des gemerkten Kunden (eine Definition); ein Type-Alias, damit der Constraint
// Record<string, unknown> von execute<…> passt.
type AddressRow = Pick<
  RememberedCustomer,
  'id' | 'street' | 'house_number' | 'postal_code' | 'city_district'
>;

export async function findKnownCustomer(
  tx: Tx,
  ctx: Pick<OrderCheckContext, 'callerPhone'>,
): Promise<KnownCustomerCheck> {
  if (ctx.callerPhone === null) return { outcome: 'no_number', next_step: 'proceed' };
  // Ergibt die Nummer keinen Schluessel (etwa eine unterdrueckte Nummer in Worten), gibt es keinen Treffer. Ob eine
  // solche Angabe „keine Nummer" heisst, entscheidet der Adapter des Anbieters, nicht der Kern.
  const keys = await readTenantPhoneKeys(tx);
  if (isOwnNumber(ctx.callerPhone, keys)) return { outcome: 'no_number', next_step: 'proceed' };
  const phoneKey = phoneKeyOf(ctx.callerPhone, keys.rule);
  if (phoneKey === null) return { outcome: 'not_found', next_step: 'proceed' };
  const res = await tx.execute<AddressRow>(sql`
    select id, street, house_number, postal_code, city_district
      from customers
     where tenant_id = ${TENANT}
       and phone_key = ${phoneKey}
  `);
  const customer = res.rows[0];
  if (customer === undefined) return { outcome: 'not_found', next_step: 'proceed' };
  const { id, street, house_number, postal_code } = customer;
  // Vorlesen laesst sich nur eine vollstaendige Adresse; sonst ist der Kunde nur bekannt.
  if (street === null || house_number === null || postal_code === null) {
    return { outcome: 'known_without_address', next_step: 'proceed', customer_id: id };
  }
  return {
    outcome: 'found',
    next_step: 'proceed',
    customer_id: id,
    street,
    house_number,
    postal_code,
    city_district: customer.city_district,
  };
}
