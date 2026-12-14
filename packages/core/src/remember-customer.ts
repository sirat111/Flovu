import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  type Actor,
  type ConsentRecordedPayload,
  ConsentRecordedPayloadSchema,
  type CreateOrderInput,
  phoneKeyOf,
  REMEMBER_CUSTOMER_QUESTION_VERSION,
  type RememberCustomerQuestionVersion,
} from '@fluvo/schemas';
import { readTenantPhoneKeys, rememberableKey } from './phone-key-rule.js';
import { assertRecorded, TENANT } from './sql-helpers.js';

// Kundendaten beim Anlegen und „Adresse merken?" (ADR 0066 Abschnitt 1). Was die Antwort bewirkt, entscheidet allein
// der Inhalt der Bestellung — Bestellart, Antwort, Rufnummer —, nie der Kanal (Regel 3). Gefragt wird nur bei einer
// Lieferung (bei Abholung entfaellt die Frage, FA-05); dort haelt `consent.recorded` jede gegebene Antwort fest, auch
// „Nein". Gespeichert wird nur bei „Ja" mit einer Rufnummer, die einen Schluessel ergibt. „Nein" laesst einen
// bestehenden Eintrag unveraendert; entfernt wird er nur ueber Widerruf oder Loeschung.

type ConsentAnswer = ConsentRecordedPayload['answer'];
type DeliveryAddress = Extract<CreateOrderInput, { order_type: 'delivery' }>['delivery_address'];

// Die festgehaltene Antwort, wenn bei dieser Bestellung gefragt wurde.
function consentAnswerOf(input: CreateOrderInput): ConsentAnswer | undefined {
  if (input.order_type !== 'delivery') return undefined;
  const given = input.remember_customer;
  return given === 'yes' || given === 'no' ? given : undefined;
}

type CustomerIdRow = { id: string };

// Legt den Eintrag an oder frischt ihn auf, in der Transaktion der Bestellung: Bestellung, Eintrag und Nachweis
// entstehen nur gemeinsam. Die Adresse gilt als Ganzes und kommt aus dieser Bestellung; ein fehlender Name loescht
// keinen bekannten. Der Schluessel ist eindeutig je Restaurant, zwei gleichzeitige Bestellungen derselben Nummer
// treffen sich also im selben Eintrag.
async function upsertCustomer(
  tx: Tx,
  entry: {
    readonly newId: string;
    readonly phoneKey: string;
    readonly phoneDisplay: string;
    readonly name: string | undefined;
    readonly address: DeliveryAddress;
    readonly now: Date;
  },
): Promise<string> {
  const { address } = entry;
  const res = await tx.execute<CustomerIdRow>(sql`
    insert into customers
      (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
       city_district, floor, consent_logged_at, created_at, last_order_at)
    values
      (${entry.newId}, ${TENANT}, ${entry.phoneDisplay}, ${entry.phoneKey}, ${entry.name ?? null},
       ${address.street ?? null}, ${address.house_number ?? null}, ${address.postal_code},
       ${address.city_district ?? null}, ${address.floor ?? null}, ${entry.now}, ${entry.now},
       ${entry.now})
    on conflict (tenant_id, phone_key) do update set
      phone_display = excluded.phone_display,
      name = coalesce(excluded.name, customers.name),
      street = excluded.street,
      house_number = excluded.house_number,
      postal_code = excluded.postal_code,
      city_district = excluded.city_district,
      floor = excluded.floor,
      consent_logged_at = excluded.consent_logged_at,
      last_order_at = excluded.last_order_at
    returning id
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('upsertCustomer: Kundeneintrag ohne Zeile');
  return row.id;
}

export interface WrittenCustomer {
  // Kennung des angelegten oder aufgefrischten Eintrags; null, wenn nichts gemerkt wurde.
  readonly customerId: string | null;
  readonly consentAnswer: ConsentAnswer | undefined;
  // Fassung der gestellten Frage; ohne Angabe die der Annahme.
  readonly questionVersion: RememberCustomerQuestionVersion;
}

// Die Klasse-a-Zeile der Bestellung (ADR 0016) samt Suchschluessel der Rufnummer und Verweis auf den Eintrag.
async function insertOrderCustomerDetails(
  tx: Tx,
  data: CreateOrderInput,
  row: {
    readonly orderId: string;
    readonly phoneKey: string | null;
    readonly customerId: string | null;
  },
): Promise<void> {
  const address = data.order_type === 'delivery' ? data.delivery_address : undefined;
  await tx.execute(sql`
    insert into order_customer_details
      (order_id, tenant_id, contact_name, contact_phone, contact_phone_key, customer_id, note,
       delivery_street, delivery_house_number, delivery_postal_code,
       delivery_city_district, delivery_floor)
    values
      (${row.orderId}, ${TENANT}, ${data.contact_name ?? null}, ${data.contact_phone ?? null},
       ${row.phoneKey}, ${row.customerId}, ${data.note ?? null}, ${address?.street ?? null},
       ${address?.house_number ?? null}, ${address?.postal_code ?? null},
       ${address?.city_district ?? null}, ${address?.floor ?? null})
  `);
}

// Schreibt die Kundendaten der Bestellung und, bei „Ja", vorher den Kundeneintrag, auf den sie verweist. Die Zeile
// entsteht nur, wenn eine Personenangabe vorliegt: ohne Angaben gibt es spaeter nichts zu loeschen. Neben der
// Rufnummer steht ihr Suchschluessel nach der Regel des Restaurants (mit Ortsvorwahl, E16), damit Auskunft und
// Loeschung sie in jeder Schreibweise finden. Die eigene Nummer des Restaurants wird nie gemerkt (Q104); ihr Schluessel
// steht trotzdem an der Bestellung, damit Auskunft und Loeschung sie erreichen.
export async function writeOrderCustomer(
  tx: Tx,
  data: CreateOrderInput,
  order: { readonly orderId: string; readonly now: Date; readonly newId: () => string },
): Promise<WrittenCustomer> {
  const address = data.order_type === 'delivery' ? data.delivery_address : undefined;
  const phone = data.contact_phone;
  const keys = phone === undefined ? null : await readTenantPhoneKeys(tx, { lock: true });
  const phoneKey = phone === undefined || keys === null ? null : phoneKeyOf(phone, keys.rule);
  const consentAnswer = consentAnswerOf(data);
  const customerKey = keys === null ? null : rememberableKey(phoneKey, keys);
  const customerId =
    consentAnswer === 'yes' && address !== undefined && phone !== undefined && customerKey !== null
      ? await upsertCustomer(tx, {
          newId: order.newId(),
          phoneKey: customerKey,
          phoneDisplay: phone,
          name: data.contact_name,
          address,
          now: order.now,
        })
      : null;

  const hasDetails =
    address !== undefined ||
    data.contact_name !== undefined ||
    phone !== undefined ||
    data.note !== undefined;
  if (hasDetails) {
    await insertOrderCustomerDetails(tx, data, { orderId: order.orderId, phoneKey, customerId });
  }
  return {
    customerId,
    consentAnswer,
    questionVersion: data.remember_customer_question_version ?? REMEMBER_CUSTOMER_QUESTION_VERSION,
  };
}

// Der Einwilligungs-Nachweis nach `order.created`, in derselben Transaktion. Nur Frage, Fassung, Antwort und die
// interne Kennung, nie ein Personendatum (Regel 8); die Form wird beim Schreiben erzwungen.
export async function recordConsent(
  tx: Tx,
  written: WrittenCustomer,
  order: { readonly orderId: string; readonly actor: Actor },
): Promise<void> {
  if (written.consentAnswer === undefined) return;
  const payload: ConsentRecordedPayload = ConsentRecordedPayloadSchema.parse({
    question: 'remember_customer',
    question_version: written.questionVersion,
    answer: written.consentAnswer,
    ...(written.customerId === null ? {} : { customer_id: written.customerId }),
  });
  const event = await appendOrderEvent(tx, {
    type: 'consent.recorded',
    order_id: order.orderId,
    actor: order.actor,
    payload,
  });
  assertRecorded(event, 'createOrder: consent.recorded wurde nicht neu aufgezeichnet');
}
