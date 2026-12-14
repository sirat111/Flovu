import { sql, type Tx } from '@fluvo/db';
import {
  DeliveryAddressSchema,
  phoneKeyOf,
  type DeliveryAddress,
  type KnownCustomerCheck,
  type RememberedCustomer,
} from '@fluvo/schemas';
import type { OrderCheckContext } from './order-check-context.js';
import { isOwnNumber, readTenantPhoneKeys } from './phone-key-rule.js';
import { TENANT } from './sql-helpers.js';

// Gemerkte Adresse zur Rufnummer des Anrufers, die der Server hereinreicht, in zwei Wegen: `findKnownCustomer` sagt einer
// KI, ob es eine gibt, und nennt hoechstens die Strasse; `rememberedAddressOf` liefert sie dem Server ganz, fuer Angebot
// und Bestellung. Gesucht wird mit derselben Regel wie beim Merken (`phoneKeyOf` mit der Ortsvorwahl des Restaurants,
// wie `findRememberedCustomerByPhone`), nur der genaue Treffer auf die ganze Nummer. Beide lesen nur.

type Caller = Pick<OrderCheckContext, 'callerPhone'>;

// Der Schluessel des Anrufers. Ohne Nummer gibt es keinen; ruft die eigene Nummer des Restaurants an (etwa ueber eine
// Rufumleitung), gehoert sie keinem Gast und zaehlt ebenso als keine (Q104). Ergibt die Nummer keinen Schluessel (etwa
// eine unterdrueckte Nummer in Worten), gibt es keinen Treffer: Ob eine solche Angabe „keine Nummer" heisst,
// entscheidet der Adapter des Anbieters, nicht der Kern.
async function callerKeyOf(
  tx: Tx,
  { callerPhone }: Caller,
): Promise<{ readonly key: string } | 'no_number' | 'not_found'> {
  if (callerPhone === null) return 'no_number';
  const keys = await readTenantPhoneKeys(tx);
  if (isOwnNumber(callerPhone, keys)) return 'no_number';
  const key = phoneKeyOf(callerPhone, keys.rule);
  return key === null ? 'not_found' : { key };
}

// Die Spalten verlassen die Datenbank auf diesem Weg nicht, nur die Strasse einer vollstaendigen Adresse: So kann kein
// Aufrufer mehr weitergeben.
export async function findKnownCustomer(tx: Tx, ctx: Caller): Promise<KnownCustomerCheck> {
  const caller = await callerKeyOf(tx, ctx);
  if (typeof caller === 'string') return { outcome: caller, next_step: 'proceed' };
  // Ein Eintrag ohne ganze Adresse zaehlt als keiner: Dass es die Nummer gibt, braucht der Anrufer nicht zu erfahren.
  const res = await tx.execute<{ street: string }>(sql`
    select street from customers
     where tenant_id = ${TENANT}
       and phone_key = ${caller.key}
       and street is not null and house_number is not null and postal_code is not null
  `);
  const customer = res.rows[0];
  if (customer === undefined) return { outcome: 'not_found', next_step: 'proceed' };
  return { outcome: 'found', next_step: 'proceed', street: customer.street };
}

// Ein Type-Alias, damit der Constraint Record<string, unknown> von execute<…> passt.
type AddressRow = Pick<
  RememberedCustomer,
  'street' | 'house_number' | 'postal_code' | 'city_district' | 'floor'
>;

// Die ganze Adresse samt Etage (Klasse a), `undefined` ohne Nummer, ohne Eintrag oder wenn Strasse, Hausnummer oder
// Postleitzahl fehlen. Nur fuer den Server: Sie gehoert in keine Antwort an eine KI und in kein Log.
export async function rememberedAddressOf(
  tx: Tx,
  ctx: Caller,
): Promise<DeliveryAddress | undefined> {
  const caller = await callerKeyOf(tx, ctx);
  if (typeof caller === 'string') return undefined;
  const res = await tx.execute<AddressRow>(sql`
    select street, house_number, postal_code, city_district, floor
      from customers
     where tenant_id = ${TENANT}
       and phone_key = ${caller.key}
       and street is not null and house_number is not null and postal_code is not null
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  const { city_district, floor, ...place } = row;
  const address = DeliveryAddressSchema.safeParse({
    ...place,
    ...(city_district === null ? {} : { city_district }),
    ...(floor === null ? {} : { floor }),
  });
  // Ohne die Meldung von Zod: Ihr Text koennte Werte der Adresse tragen.
  if (!address.success) throw new Error('rememberedAddressOf: gemerkte Adresse unlesbar');
  return address.data;
}
