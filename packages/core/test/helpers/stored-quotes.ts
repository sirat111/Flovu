import { createOrderFromQuote, saveOrderQuote } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type {
  Actor,
  Channel,
  CreateOrderFromQuoteResult,
  SavedQuoteDraft,
  SaveOrderQuoteResult,
} from '@fluvo/schemas';
import { runAsTenant, type DbClient, type OrderableItem } from '@fluvo/db/testing';
import { fixedDeps } from './clock.js';
import { POSTAL } from './quote-fixture.js';

// Gemeinsame Bausteine der Tests fuer das Angebot mit Nummer (ADR 0070): Entwuerfe mit erkennbar erfundenen
// Kontaktdaten, Ablegen und Anlegen unter `withTenant`, und das Lesen der gespeicherten Angebote als Laufzeitrolle.

export const QUOTE_CONTACT_NAME = 'Quintus Angebot (erfunden)';
export const QUOTE_CONTACT_PHONE = '+49 30 23125 327';
export const QUOTE_STREET = 'Erfundene Angebotsgasse';
export const QUOTE_HOUSE_NUMBER = '21b';
export const QUOTE_NOTE = 'Bitte zweimal klingeln (erfunden)';

// Zehn Minuten in Millisekunden: die Gueltigkeit eines Angebots (ADR 0070 Punkt 2).
export const TEN_MINUTES_MS = 10 * 60 * 1000;

export function minutesAfter(at: Date, minutes: number): Date {
  return new Date(at.getTime() + minutes * 60 * 1000);
}

export interface DraftLine {
  readonly dish: OrderableItem;
  readonly quantity?: number;
  readonly option_ids?: readonly string[];
  readonly removed_ingredient_ids?: readonly string[];
}

function itemsOf(lines: readonly DraftLine[]): SavedQuoteDraft['items'] {
  return lines.map((line) => ({
    item_id: line.dish.itemId,
    variant_id: line.dish.variantId,
    quantity: line.quantity ?? 1,
    ...(line.option_ids === undefined ? {} : { option_ids: line.option_ids }),
    ...(line.removed_ingredient_ids === undefined
      ? {}
      : { removed_ingredient_ids: line.removed_ingredient_ids }),
  }));
}

export function pickupDraft(lines: readonly DraftLine[]): SavedQuoteDraft {
  return {
    order_type: 'pickup',
    items: itemsOf(lines),
    contact_name: QUOTE_CONTACT_NAME,
    contact_phone: QUOTE_CONTACT_PHONE,
  };
}

// Volle Adresse: Die Telefon-KI laesst nie Strasse oder Hausnummer offen (ADR 0070 Punkt 5).
export function deliveryDraft(
  lines: readonly DraftLine[],
  postalCode: string = POSTAL.centre,
): SavedQuoteDraft {
  return {
    order_type: 'delivery',
    items: itemsOf(lines),
    contact_name: QUOTE_CONTACT_NAME,
    contact_phone: QUOTE_CONTACT_PHONE,
    note: QUOTE_NOTE,
    delivery_address: {
      street: QUOTE_STREET,
      house_number: QUOTE_HOUSE_NUMBER,
      postal_code: postalCode,
    },
  };
}

export function saveQuote(
  tenantId: string,
  conversationRef: string,
  draft: SavedQuoteDraft,
  now: Date,
  actor: Actor = 'voice',
): Promise<SaveOrderQuoteResult> {
  return withTenant<SaveOrderQuoteResult>(tenantId, (tx) =>
    saveOrderQuote(tx, { conversation_ref: conversationRef, actor, draft }, fixedDeps(now)),
  );
}

export interface FromQuoteCaller {
  readonly actor: Actor;
  readonly channel: Channel;
}

const VOICE_CALLER: FromQuoteCaller = { actor: 'voice', channel: 'voice' };

export function orderFromQuote(
  tenantId: string,
  quoteId: string,
  conversationRef: string,
  now: Date,
  caller: FromQuoteCaller = VOICE_CALLER,
): Promise<CreateOrderFromQuoteResult> {
  return withTenant<CreateOrderFromQuoteResult>(tenantId, (tx) =>
    createOrderFromQuote(
      tx,
      {
        quote_id: quoteId,
        conversation_ref: conversationRef,
        actor: caller.actor,
        channel: caller.channel,
      },
      fixedDeps(now),
    ),
  );
}

export type SavedQuote = Extract<SaveOrderQuoteResult, { ok: true }>;

export function savedQuote(result: SaveOrderQuoteResult): SavedQuote {
  if (!result.ok) throw new Error(`saveOrderQuote lehnte ab: ${result.error}`);
  return result;
}

export type CreatedFromQuote = Extract<CreateOrderFromQuoteResult, { ok: true }>;

export function createdFromQuote(result: CreateOrderFromQuoteResult): CreatedFromQuote {
  if (!result.ok) throw new Error(`createOrderFromQuote lehnte ab: ${result.error}`);
  return result;
}

export interface StoredQuote {
  readonly id: string;
  readonly conversation_ref: string;
  readonly total_cents: number;
  readonly created_at: string;
  readonly expires_at: string;
  readonly superseded_at: string | null;
  readonly draft: unknown;
}

type StoredQuoteRow = {
  id: string;
  conversation_ref: string;
  total_cents: number;
  created_at: Date;
  expires_at: Date;
  superseded_at: Date | null;
  draft: unknown;
};

// Die Angebote, die die Laufzeitrolle im Restaurant sieht, in Anlagereihenfolge.
export async function storedQuotes(
  reader: DbClient,
  tenantId: string,
): Promise<readonly StoredQuote[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredQuoteRow>(
      `select id, conversation_ref::text as conversation_ref, total_cents::int as total_cents, created_at,
              expires_at, superseded_at, draft
         from order_quotes order by created_at, id`,
    );
    return res.rows.map((row) => ({
      id: row.id,
      conversation_ref: row.conversation_ref,
      total_cents: row.total_cents,
      created_at: row.created_at.toISOString(),
      expires_at: row.expires_at.toISOString(),
      superseded_at: row.superseded_at === null ? null : row.superseded_at.toISOString(),
      draft: row.draft,
    }));
  });
}

export async function storedQuote(
  reader: DbClient,
  tenantId: string,
  quoteId: string,
): Promise<StoredQuote | undefined> {
  return (await storedQuotes(reader, tenantId)).find((quote) => quote.id === quoteId);
}

export async function quoteIdsOf(reader: DbClient, tenantId: string): Promise<readonly string[]> {
  return (await storedQuotes(reader, tenantId)).map((quote) => quote.id);
}

export async function ordersWithKey(
  reader: DbClient,
  tenantId: string,
  key: string,
): Promise<number> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ n: number }>(
      `select count(*)::int as n from orders where idempotency_key = $1`,
      [key],
    );
    return res.rows[0]?.n ?? -1;
  });
}

export function quoteKey(quoteId: string): string {
  return `quote:${quoteId}`;
}
