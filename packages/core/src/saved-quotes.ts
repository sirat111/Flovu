import { sql, type Tx } from '@fluvo/db';
import {
  ConversationRefSchema,
  CreateOrderFromQuoteInputSchema,
  DiscardConversationQuotesInputSchema,
  MAX_QUOTES_PER_CONVERSATION,
  ORDER_QUOTE_KEY_PREFIX,
  OrderIdSchema,
  PromisedMinutesSchema,
  ORDER_QUOTE_VALIDITY_SECONDS,
  QuoteOfConversationInputSchema,
  QuotedTermsSchema,
  SavedQuoteDraftSchema,
  SaveOrderQuoteInputSchema,
  SupersedeConversationQuotesInputSchema,
  type CreateOrderFromQuoteInput,
  type CreateOrderFromQuoteResult,
  type DiscardConversationQuotesInput,
  type DiscardConversationQuotesResult,
  type QuoteOfConversationInput,
  type QuotedTerms,
  type SavedQuoteDraft,
  type SaveOrderQuoteInput,
  type SaveOrderQuoteResult,
  type SupersedeConversationQuotesInput,
  type SupersedeConversationQuotesResult,
} from '@fluvo/schemas';
import { createOrderUnderQuoteKey, findByIdempotencyKey, priceOrderDraft } from './create-order.js';
import type { Clock, IdSource } from './deps.js';
import { LOCK_TENANT_ID } from './closing-lock.js';
import { largeOrderVerdict } from './large-order-rule.js';
import { readLargeOrderSettings } from './large-order-settings.js';
import { readSpokenItemNames } from './spoken-item-names.js';
import { businessDateFor } from './business-date.js';
import { clockIn, requestedInstantOf } from './order-time.js';
import { rowCountOf, TENANT } from './sql-helpers.js';
import { readTenantClock } from './tenant-clock.js';

// Angebot mit Nummer (ADR 0070). Ablegen rechnet den Entwurf mit derselben Rechnung und demselben Urteil wie
// `createOrder` (`priceOrderDraft`) und speichert ihn nur bei angenommenem Urteil, mit dem zahlbaren Betrag als Summe.
// Nur das juengste Angebot eines Gespraechs gilt: Jedes Ablegen mit lesbarem Gespraech macht die aelteren desselben
// Gespraechs ungueltig, auch wenn das neue abgelehnt wird — der Gast hat seine Bestellung geaendert. Angelegt
// wird nur ueber den Weg von `createOrder` unter dem Schluessel `quote:<id>`, mit der Summe des Angebots als erwarteter
// Summe und seiner zugesagten Zeit als vorgelesener.
// Kein Angebot schreibt ein Ereignis; Fehlermeldungen tragen keine Personendaten. Die Uhr wird hereingereicht. Ein
// Gespraech hat hoechstens `MAX_QUOTES_PER_CONVERSATION` gueltige bzw. gespeicherte Angebote; das naechste wird
// abgelehnt und macht wie jede Ablehnung die aelteren ungueltig. Abgelaufene loescht der Aufraeum-Takt
// (`deleteExpiredOrderQuotes`); sie zaehlen danach nicht mehr, die Grenze gilt also je Gueltigkeitsfenster.

const MS_PER_MINUTE = 60_000;

type StoredQuoteRow = {
  draft: unknown;
  total_cents: number;
  promised_minutes: number | null;
  created_at: Date | string;
  superseded: boolean;
  expired: boolean;
};

function quoteKeyOf(quoteId: string): string {
  return `${ORDER_QUOTE_KEY_PREFIX}${quoteId}`;
}

// Ablegen und Anlegen desselben Gespraechs laufen nacheinander (ADR 0070 Punkt 2, nur das juengste Angebot gilt): Jeder
// Befehl nimmt zuerst diese Transaktionssperre je (Restaurant, Gespraech). Sperr-Reihenfolge: sie kommt immer vor der
// Sperre des Tagesabschlusses (`business-day-gate.ts`). Der Rueckruf-Zettel nimmt dieselbe (`callback-tickets.ts`). Der Marker `order_quote:` trennt diesen Lock-Raum von anderen.
export async function lockConversation(tx: Tx, conversationRef: string): Promise<void> {
  await tx.execute(sql`
    select pg_advisory_xact_lock(hashtextextended(
      'order_quote:' || ${LOCK_TENANT_ID} || ':' || ${conversationRef}::uuid::text, 0))
  `);
}

// Das Gespraech wird vor dem Rest der Eingabe gelesen; die Eingabe ist an der Grenze noch ungeprueft.
function conversationRefOf(input: unknown): unknown {
  return typeof input === 'object' && input !== null && 'conversation_ref' in input
    ? input.conversation_ref
    : undefined;
}

async function markConversationQuotesSuperseded(
  tx: Tx,
  conversationRef: string,
  now: Date,
): Promise<number> {
  // Der Tenant-Filter ist die zweite Sicherung neben RLS (Regel 6). Springt die Uhr zurueck, gilt die Anlage des
  // Angebots als Zeitpunkt: ungueltig wird es nie vor seiner Anlage.
  const res = await tx.execute(sql`
    update order_quotes set superseded_at = greatest(${now}::timestamptz, created_at)
     where tenant_id = ${TENANT} and conversation_ref = ${conversationRef} and superseded_at is null
  `);
  return rowCountOf(res);
}

// Gezaehlt wird jedes gespeicherte Angebot des Gespraechs, auch ein ungueltig gemachtes, aber kein schon geloeschtes;
// unter der Gespraechssperre, damit zwei gleichzeitige Ablagen an der Grenze nicht beide durchkommen.
async function quoteCountOf(tx: Tx, conversationRef: string): Promise<number> {
  const res = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from order_quotes
     where tenant_id = ${TENANT} and conversation_ref = ${conversationRef}
  `);
  return res.rows[0]?.n ?? 0;
}

// Was ein Gespraech bisher abgelegt hat: wie viele Angebote, ob eines davon eine Kombi hatte, und welche Kombi der
// Hinweis nannte (`saveConversationQuote`). Das Angebot eines Hinweises ist an seiner Form erkennbar: ungueltig gemacht
// im selben Augenblick, in dem es entstand. Nur unter der Gespraechssperre aussagekraeftig; die Kennung des Gespraechs
// ist geprueft. Schreibt nichts.
export async function readQuoteMemory(
  tx: Tx,
  conversationRef: string,
): Promise<{
  readonly count: number;
  readonly hasCombo: boolean;
  readonly hintedOfferId: string | undefined;
}> {
  const res = await tx.execute<{ offer_id: string | null; hint: boolean }>(sql`
    select draft -> 'combos' -> 0 ->> 'offer_id' as offer_id,
           superseded_at is not distinct from created_at as hint
      from order_quotes
     where tenant_id = ${TENANT} and conversation_ref = ${conversationRef}
     order by created_at, id
  `);
  const withCombo = res.rows.filter((row) => row.offer_id !== null);
  return {
    count: res.rows.length,
    hasCombo: withCombo.length > 0,
    hintedOfferId: withCombo.find((row) => row.hint)?.offer_id ?? undefined,
  };
}

// Das Ergebnis ist zum Vorlesen: Jede Position nennt die Namen ihrer gewaehlten Optionen und ihr Gericht so, wie der Gast
// es unterscheiden kann. Die Bestellung uebernimmt daraus nichts, sie traegt den Namen der Karte.
export async function saveOrderQuote(
  tx: Tx,
  input: SaveOrderQuoteInput,
  deps: Clock & IdSource,
): Promise<SaveOrderQuoteResult> {
  // Ohne lesbares Gespraech aendert sich nichts. Sonst macht jede Ablehnung, auch eine ungueltige Eingabe, die aelteren
  // Angebote des Gespraechs ungueltig: Der Gast hat seine Bestellung geaendert.
  const conversation = ConversationRefSchema.safeParse(conversationRefOf(input));
  if (!conversation.success) return { ok: false, error: 'invalid_input' };
  const conversationRef = conversation.data;
  await lockConversation(tx, conversationRef);
  const now = deps.now();

  const parsed = SaveOrderQuoteInputSchema.safeParse(input);
  if (!parsed.success) {
    await markConversationQuotesSuperseded(tx, conversationRef, now);
    return { ok: false, error: 'invalid_input' };
  }
  if ((await quoteCountOf(tx, conversationRef)) >= MAX_QUOTES_PER_CONVERSATION) {
    await markConversationQuotesSuperseded(tx, conversationRef, now);
    return { ok: false, error: 'quote_limit_reached' };
  }
  const { actor, draft } = parsed.data;
  const priced = await priceOrderDraft(tx, { ...draft, actor }, now);
  await markConversationQuotesSuperseded(tx, conversationRef, now);
  if (!priced.ok) return priced;

  const { verdict, requestedAt, combos } = priced;
  // Vor der Frage nach einer spaeteren Uhrzeit: Fuer eine grosse Bestellung reichte auch die nicht.
  if (await isTooLarge(tx, draft, now)) return { ok: false, error: 'large_order' };
  if (requestedAt !== null && isTooSoon(requestedAt, priced.promisedMinutes, now)) {
    return { ok: false, error: 'requested_time_too_soon' };
  }
  // Zu einer Wunschzeit ist die Uhrzeit zugesagt, keine Dauer (FA-01 3b).
  const promisedMinutes = requestedAt === null ? priced.promisedMinutes : null;
  const quoteId = deps.newId();
  const expiresAt = new Date(now.getTime() + ORDER_QUOTE_VALIDITY_SECONDS * 1000);
  await tx.execute(sql`
    insert into order_quotes
      (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at, promised_minutes)
    values
      (${TENANT}, ${quoteId}, ${conversationRef}, ${JSON.stringify(draft)}::jsonb,
       ${verdict.payable_total_cents}, ${now}, ${expiresAt}, ${promisedMinutes})
  `);

  const itemIds = draft.items.map((item) => item.item_id.toLowerCase());
  const heardNames = await readSpokenItemNames(tx, itemIds);
  const totals = {
    ok: true,
    quote_id: quoteId,
    expires_at: expiresAt.toISOString(),
    lines: verdict.order.lines.map((line, index) => {
      const included = line.options_snapshot.filter((option) => option.included === true);
      return {
        item_index: index,
        item_name: heardNames.get(itemIds[index] ?? '') ?? line.item_name,
        variant_name: line.variant_name,
        quantity: line.quantity,
        line_total_cents: line.line_total_cents,
        choice_names: line.choices_snapshot.map((choice) => choice.name),
        // Ein inbegriffener Belag ist kein Extra, das der Gast dazu bestellt hat; hoeren soll er ihn trotzdem.
        ...(included.length === 0 ? {} : { included_names: included.map((option) => option.name) }),
        option_names: line.options_snapshot
          .filter((option) => option.included !== true)
          .map((option) => option.name),
        removed_names: line.removals_snapshot.map((removal) => removal.name),
      };
    }),
    ...(combos.groups.length === 0
      ? {}
      : {
          combos: combos.groups.map((group) => ({
            name: group.name,
            item_indexes: group.pieces.map((piece) => piece.item_index),
          })),
        }),
    subtotal_cents: verdict.order.subtotal_cents,
    total_cents: verdict.payable_total_cents,
    promised_minutes: promisedMinutes,
  } as const;
  if (verdict.order_type === 'delivery') {
    return {
      ...totals,
      order_type: 'delivery',
      delivery_fee_cents: verdict.terms.delivery_fee_cents,
    };
  }
  return { ...totals, order_type: verdict.order_type, delivery_fee_cents: null };
}

// Frueher, als das Restaurant gewoehnlich fertig ist oder liefert, laesst sich nichts zusagen; ohne gepflegte Zeit gibt es
// keine Grenze.
export function isTooSoon(requestedAt: Date, usualMinutes: number | null, now: Date): boolean {
  if (usualMinutes === null) return false;
  return requestedAt.getTime() < now.getTime() + usualMinutes * MS_PER_MINUTE;
}

// Reihenfolge nach ADR 0070 Punkt 3: bestehende Bestellung zum Schluessel → unbekannt → ungueltig gemacht → abgelaufen →
// zu gross fuer die Grenze, die das Restaurant jetzt hat (FA-01 9b) → Anlegen ueber `createOrderUnderQuoteKey`, den Weg
// von `createOrder` unter dem Schluessel des Angebots. Ein Angebot eines anderen Restaurants oder Gespraechs ist wie
// unbekannt. Gleichzeitige Aufrufe mit demselben Angebot treffen sich in dessen Idempotenz: genau eine Bestellung.
export async function createOrderFromQuote(
  tx: Tx,
  input: CreateOrderFromQuoteInput,
  deps: Clock & IdSource,
): Promise<CreateOrderFromQuoteResult> {
  const parsed = CreateOrderFromQuoteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const { quote_id: quoteId, conversation_ref: conversationRef, actor, channel } = parsed.data;
  const consent = parsed.data.remember_customer;
  const key = quoteKeyOf(quoteId);
  await lockConversation(tx, conversationRef);

  // Vor der Pruefung des Angebots: Eine Wiederholung nach einer Frist muss die Bestellung auch finden, wenn das Angebot
  // inzwischen abgelaufen oder geloescht ist (ADR 0070 Punkt 3); die Nummer ist zufaellig, der Schluessel verraet also
  // keinem Fremden etwas.
  const existing = await findByIdempotencyKey(tx, key);
  if (existing !== undefined) return existing;

  // Abgelaufen heisst `now >= expires_at`; verglichen wird in der Datenbank mit der hereingereichten Uhr.
  const res = await tx.execute<StoredQuoteRow>(sql`
    select draft, total_cents, promised_minutes, created_at, superseded_at is not null as superseded,
           expires_at <= ${deps.now()} as expired
      from order_quotes
     where tenant_id = ${TENANT} and id = ${quoteId} and conversation_ref = ${conversationRef}
  `);
  const quote = res.rows[0];
  if (quote === undefined) return { ok: false, error: 'quote_unknown' };
  if (quote.superseded) return { ok: false, error: 'quote_superseded' };
  if (quote.expired) return { ok: false, error: 'quote_expired' };

  // Gespeichert wurde nur ein gepruefter Entwurf; eine andere Form, auch ein Merkmal `acknowledged`, hiesse, die Zeile
  // ist beschaedigt. Quittiert wird nur von der Annahme (ADR 0010), nie aus einem Angebot. Die vorgelesene Zeit ist die
  // des Angebots, auch wenn Zone oder Abholzeit sich seither geaendert haben: Der Gast hat sie so gehoert.
  const draft = SavedQuoteDraftSchema.safeParse(quote.draft);
  if (!draft.success) throw new Error('createOrderFromQuote: gespeicherter Entwurf unlesbar');
  const quoted = PromisedMinutesSchema.safeParse(quote.promised_minutes);
  if (!quoted.success) throw new Error('createOrderFromQuote: gespeicherte Zeit unlesbar');
  // Der Vorlauf zaehlt ab dem Ablegen: Die Minuten zwischen Vorlesen und Ja kippen keine Vorbestellung.
  const quotedAt = new Date(quote.created_at);
  if (await isTooLarge(tx, draft.data, quotedAt)) return { ok: false, error: 'large_order' };
  return createOrderUnderQuoteKey(
    tx,
    {
      ...orderInputOf(draft.data),
      actor,
      channel,
      idempotency_key: key,
      expected_total_cents: quote.total_cents,
      acknowledged: false,
      // Gefragt wird erst nach dem Vorlesen: Die Antwort steht nie im Angebot, sondern kommt mit dem Anlegen.
      ...(consent === undefined
        ? {}
        : {
            remember_customer: consent.answer,
            remember_customer_question_version: consent.question_version,
            ...(parsed.data.keep_known_address === undefined
              ? {}
              : { keep_known_address: parsed.data.keep_known_address }),
          }),
    },
    quoted.data,
    deps,
  );
}

// Nur hier, im Weg des Angebots: Wer eine Bestellung von Hand aufnimmt, ist der Mensch, an den die KI uebergaebe.
async function isTooLarge(tx: Tx, draft: SavedQuoteDraft, quotedAt: Date): Promise<boolean> {
  const wished = draft.requested_time;
  const requestedAt =
    wished === undefined ? null : requestedInstantOf(wished, (await readTenantClock(tx)).timezone);
  const bounds = await readLargeOrderSettings(tx);
  return largeOrderVerdict({ items: draft.items, requestedAt }, bounds, quotedAt) === 'needs_human';
}

// Woher die Adresse kam, zaehlt nur fuers Vorlesen; die Bestellung traegt nur die Adresse.
function orderInputOf(draft: SavedQuoteDraft) {
  if (draft.order_type !== 'delivery') return draft;
  const { delivery_address_remembered: _remembered, ...order } = draft;
  return order;
}

// Die schon angelegte Bestellung zu einer Angebotsnummer mit ihrem heutigen Status, oder `undefined` (ADR 0070 Punkt 3).
// Schreibt nichts. Eine Nummer, die keine uuid ist, wurde nie vergeben und erreicht die Abfrage nicht; jede Schreibweise
// derselben uuid findet denselben Schluessel. Fremd ist wie unbekannt (RLS und Tenant-Filter).
export async function orderForQuote(
  tx: Tx,
  quoteId: string,
): Promise<Extract<CreateOrderFromQuoteResult, { ok: true }> | undefined> {
  const parsed = CreateOrderFromQuoteInputSchema.shape.quote_id.safeParse(quoteId);
  if (!parsed.success) return undefined;
  return findByIdempotencyKey(tx, quoteKeyOf(parsed.data));
}

// Der Entwurf eines Angebots dieses Gespraechs, auch wenn es inzwischen ungueltig gemacht oder abgelaufen ist; sonst
// `undefined` (ADR 0070 Punkt 3). Hat sich der Preis seit dem Vorlesen geaendert, legt der Kanal daraus ein neues
// Angebot ab und liest Name und Adresse vor. Schreibt nichts. Ein Angebot eines anderen Gespraechs oder Restaurants ist
// wie unbekannt. Der Entwurf traegt Personendaten (Klasse a): Er gehoert in kein Log und in keine Antwort nach aussen,
// mit einer gewollten Ausnahme: Die Zusammenfassung des neuen Angebots liest Name und Adresse demselben Anrufer vor, der
// sie eben genannt hat; eine nachgeschlagene Adresse (`delivery_address_remembered`) nur mit der Strasse.
export async function readQuoteDraft(
  tx: Tx,
  input: QuoteOfConversationInput,
): Promise<SavedQuoteDraft | undefined> {
  const parsed = QuoteOfConversationInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const res = await tx.execute<{ draft: unknown }>(sql`
    select draft from order_quotes
     where tenant_id = ${TENANT} and id = ${parsed.data.quote_id}
       and conversation_ref = ${parsed.data.conversation_ref}
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  const draft = SavedQuoteDraftSchema.safeParse(row.draft);
  if (!draft.success) throw new Error('readQuoteDraft: gespeicherter Entwurf unlesbar');
  return draft.data;
}

// Was ein Kanal nach dem Anlegen aus einem Angebot vorliest: Bestellart und vorgelesene Zeit, bei einer Vorbestellung die
// Wunschzeit nach der Uhr des Restaurants, aus der Bestellung selbst gelesen, ohne Name, Adresse oder Rufnummer
// (ADR 0070 Punkt 3). `undefined`: keine Bestellung dieses Restaurants mit dieser ID (RLS und Tenant-Filter). Schreibt
// nichts.
export async function readQuotedTerms(tx: Tx, orderId: string): Promise<QuotedTerms | undefined> {
  const id = OrderIdSchema.safeParse(orderId);
  if (!id.success) return undefined;
  const res = await tx.execute<{
    order_type: unknown;
    quoted_minutes: unknown;
    requested_time: Date | string | null;
  }>(sql`
    select order_type, quoted_minutes, requested_time from orders
     where tenant_id = ${TENANT} and id = ${id.data}
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  const { requested_time: requestedAt, ...terms } = row;
  if (requestedAt === null) return QuotedTermsSchema.parse(terms);
  const { timezone } = await readTenantClock(tx);
  const at = new Date(requestedAt);
  return QuotedTermsSchema.parse({
    ...terms,
    requested_time: { date: businessDateFor(at, timezone, '00:00'), time: clockIn(at, timezone) },
  });
}

// Wie viele Angebote eines Gespraechs noch gelten: nicht ungueltig gemacht und nach der hereingereichten Uhr nicht
// abgelaufen. Ein Gespraech, das mit einem solchen Angebot und ohne Bestellung endet, hat womoeglich eine Bestellung
// verloren. Unter der Gespraechssperre, damit es sich mit Ablegen, Anlegen und Verwerfen seriell ordnet. Schreibt nichts.
export async function countValidConversationQuotes(
  tx: Tx,
  input: DiscardConversationQuotesInput,
  deps: Clock,
): Promise<number> {
  // Die Kennung stammt vom Server; eine unlesbare ist ein Programmierfehler, kein erwartbarer Fall.
  const parsed = DiscardConversationQuotesInputSchema.parse(input);
  await lockConversation(tx, parsed.conversation_ref);
  const res = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from order_quotes
     where tenant_id = ${TENANT} and conversation_ref = ${parsed.conversation_ref}
       and superseded_at is null and expires_at > ${deps.now()}
  `);
  return res.rows[0]?.n ?? 0;
}

export async function discardConversationQuotes(
  tx: Tx,
  input: DiscardConversationQuotesInput,
): Promise<DiscardConversationQuotesResult> {
  const parsed = DiscardConversationQuotesInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  await lockConversation(tx, parsed.data.conversation_ref);
  const res = await tx.execute(sql`
    delete from order_quotes
     where tenant_id = ${TENANT} and conversation_ref = ${parsed.data.conversation_ref}
  `);
  return { ok: true, discarded: rowCountOf(res) };
}

// Die gueltigen Angebote eines Gespraechs ungueltig machen, ohne ein neues abzulegen: Der Gast hat seine Bestellung
// geaendert, bevor ein neues Angebot entstehen konnte (Name oder Strasse fehlen, ungueltige Argumente). Ein Kanal, der
// ein neues Angebot erst nach einer eigenen Pruefung festschreibt, ruft es vorher in derselben Transaktion und legt das
// neue in einem Savepoint ab: Scheitert seine Pruefung, bleiben die aelteren trotzdem ungueltig. Unter der
// Gespraechssperre, damit es sich mit Ablegen und Anlegen seriell ordnet. Ein schon ungueltiges bleibt bei seinem
// Zeitpunkt.
export async function supersedeConversationQuotes(
  tx: Tx,
  input: SupersedeConversationQuotesInput,
  deps: Clock,
): Promise<SupersedeConversationQuotesResult> {
  const parsed = SupersedeConversationQuotesInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const conversationRef = parsed.data.conversation_ref;
  await lockConversation(tx, conversationRef);
  const superseded = await markConversationQuotesSuperseded(tx, conversationRef, deps.now());
  return { ok: true, superseded };
}

// Abgelaufen heisst `expires_at <= now`, wie bei der Anlage.
export async function deleteExpiredOrderQuotes(
  tx: Tx,
  deps: Clock,
): Promise<{ readonly deleted: number }> {
  const res = await tx.execute(sql`
    delete from order_quotes where tenant_id = ${TENANT} and expires_at <= ${deps.now()}
  `);
  return { deleted: rowCountOf(res) };
}
