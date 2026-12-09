import { sql, type Tx } from '@fluvo/db';
import {
  ConversationRefSchema,
  CreateOrderFromQuoteInputSchema,
  DiscardConversationQuotesInputSchema,
  ORDER_QUOTE_KEY_PREFIX,
  ORDER_QUOTE_VALIDITY_SECONDS,
  SavedQuoteDraftSchema,
  SaveOrderQuoteInputSchema,
  type CreateOrderFromQuoteInput,
  type CreateOrderFromQuoteResult,
  type DiscardConversationQuotesInput,
  type DiscardConversationQuotesResult,
  type SaveOrderQuoteInput,
  type SaveOrderQuoteResult,
} from '@fluvo/schemas';
import { createOrder, findByIdempotencyKey, priceOrderDraft } from './create-order.js';
import type { Clock, IdSource } from './deps.js';
import { LOCK_TENANT_ID } from './closing-lock.js';
import { rowCountOf, TENANT } from './sql-helpers.js';

// Angebot mit Nummer (ADR 0070). Ablegen rechnet den Entwurf mit derselben Rechnung und demselben Urteil wie
// `createOrder` (`priceOrderDraft`) und speichert ihn nur bei angenommenem Urteil, mit dem zahlbaren Betrag als Summe.
// Nur das juengste Angebot eines Gespraechs gilt: Jedes Ablegen mit lesbarem Gespraech macht die aelteren desselben
// Gespraechs ungueltig, auch wenn das neue abgelehnt wird — der Gast hat seine Bestellung geaendert. Angelegt
// wird nur ueber `createOrder` unter dem Schluessel `quote:<id>`, mit der Summe des Angebots als erwarteter Summe.
// Kein Angebot schreibt ein Ereignis; Fehlermeldungen tragen keine Personendaten. Die Uhr wird hereingereicht.

type StoredQuoteRow = {
  draft: unknown;
  total_cents: number;
  superseded: boolean;
  expired: boolean;
};

function quoteKeyOf(quoteId: string): string {
  return `${ORDER_QUOTE_KEY_PREFIX}${quoteId}`;
}

// Ablegen und Anlegen desselben Gespraechs laufen nacheinander (ADR 0070 Punkt 2, nur das juengste Angebot gilt): Jeder
// Befehl nimmt zuerst diese Transaktionssperre je (Restaurant, Gespraech). Sperr-Reihenfolge: sie kommt immer vor der
// Sperre des Tagesabschlusses (`business-day-gate.ts`). Der Marker `order_quote:` trennt diesen Lock-Raum von anderen.
async function lockConversation(tx: Tx, conversationRef: string): Promise<void> {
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

async function supersedeConversationQuotes(
  tx: Tx,
  conversationRef: string,
  now: Date,
): Promise<void> {
  // Der Tenant-Filter ist die zweite Sicherung neben RLS (Regel 6). Springt die Uhr zurueck, gilt die Anlage des
  // Angebots als Zeitpunkt: ungueltig wird es nie vor seiner Anlage.
  await tx.execute(sql`
    update order_quotes set superseded_at = greatest(${now}::timestamptz, created_at)
     where tenant_id = ${TENANT} and conversation_ref = ${conversationRef} and superseded_at is null
  `);
}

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
    await supersedeConversationQuotes(tx, conversationRef, now);
    return { ok: false, error: 'invalid_input' };
  }
  const { actor, draft } = parsed.data;
  const priced = await priceOrderDraft(tx, { ...draft, actor }, now);
  await supersedeConversationQuotes(tx, conversationRef, now);
  if (!priced.ok) return priced;

  const { verdict } = priced;
  const quoteId = deps.newId();
  const expiresAt = new Date(now.getTime() + ORDER_QUOTE_VALIDITY_SECONDS * 1000);
  await tx.execute(sql`
    insert into order_quotes
      (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at)
    values
      (${TENANT}, ${quoteId}, ${conversationRef}, ${JSON.stringify(draft)}::jsonb,
       ${verdict.payable_total_cents}, ${now}, ${expiresAt})
  `);

  const totals = {
    ok: true,
    quote_id: quoteId,
    expires_at: expiresAt.toISOString(),
    lines: verdict.order.lines.map((line, index) => ({
      item_index: index,
      item_name: line.item_name,
      variant_name: line.variant_name,
      quantity: line.quantity,
      line_total_cents: line.line_total_cents,
    })),
    subtotal_cents: verdict.order.subtotal_cents,
    total_cents: verdict.payable_total_cents,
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

// Reihenfolge nach ADR 0070 Punkt 3: bestehende Bestellung zum Schluessel → unbekannt → ungueltig gemacht → abgelaufen →
// `createOrder`. Ein Angebot eines anderen Restaurants oder Gespraechs ist wie unbekannt. Gleichzeitige Aufrufe mit
// demselben Angebot treffen sich in der Idempotenz von `createOrder`: genau eine Bestellung.
export async function createOrderFromQuote(
  tx: Tx,
  input: CreateOrderFromQuoteInput,
  deps: Clock & IdSource,
): Promise<CreateOrderFromQuoteResult> {
  const parsed = CreateOrderFromQuoteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const { quote_id: quoteId, conversation_ref: conversationRef, actor, channel } = parsed.data;
  const key = quoteKeyOf(quoteId);
  await lockConversation(tx, conversationRef);

  // Vor der Pruefung des Angebots: Eine Wiederholung nach einer Frist muss die Bestellung auch finden, wenn das Angebot
  // inzwischen abgelaufen oder geloescht ist (ADR 0070 Punkt 3); die Nummer ist zufaellig, der Schluessel verraet also
  // keinem Fremden etwas.
  const existing = await findByIdempotencyKey(tx, key);
  if (existing !== undefined) return existing;

  // Abgelaufen heisst `now >= expires_at`; verglichen wird in der Datenbank mit der hereingereichten Uhr.
  const res = await tx.execute<StoredQuoteRow>(sql`
    select draft, total_cents, superseded_at is not null as superseded,
           expires_at <= ${deps.now()} as expired
      from order_quotes
     where tenant_id = ${TENANT} and id = ${quoteId} and conversation_ref = ${conversationRef}
  `);
  const quote = res.rows[0];
  if (quote === undefined) return { ok: false, error: 'quote_unknown' };
  if (quote.superseded) return { ok: false, error: 'quote_superseded' };
  if (quote.expired) return { ok: false, error: 'quote_expired' };

  // Gespeichert wurde nur ein gepruefter Entwurf; eine andere Form, auch ein Merkmal `acknowledged`, hiesse, die Zeile
  // ist beschaedigt. Quittiert wird nur von der Annahme (ADR 0010), nie aus einem Angebot.
  const draft = SavedQuoteDraftSchema.safeParse(quote.draft);
  if (!draft.success) throw new Error('createOrderFromQuote: gespeicherter Entwurf unlesbar');
  return createOrder(
    tx,
    {
      ...draft.data,
      actor,
      channel,
      idempotency_key: key,
      expected_total_cents: quote.total_cents,
      acknowledged: false,
    },
    deps,
  );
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
