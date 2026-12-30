import type { OrderCheckPort } from '@fluvo/module-voice';
import {
  SavedQuoteDraftSchema,
  type CheckMenuItemArgs,
  type QuoteOrderArgs,
  type RequestedTime,
  type SavedQuoteDraft,
  type ValidateAddressArgs,
} from '@fluvo/schemas';
import { OPENING_NOW, checkWish, isTooLarge, isWishTooSoon } from './hours.js';
import { checkAddress, checkMenuItem, withConfirmedZone } from './menu-check.js';
import { idOf } from './menu.js';
import { priceQuote, usualMinutesOf, type SavedOk } from './quote-pricing.js';

// Das erfundene Restaurant im Speicher, hinter derselben Schnittstelle, die im Betrieb der Kern bedient. Sätze und
// Antwortform baut der echte Handler darüber.

// Sonderlagen eines Falls.
export interface World {
  // Übermittelte Rufnummer; `null` heißt unterdrückt.
  readonly callerPhone: string | null;
  // Der Gast nennt auch auf Nachfrage keine Nummer. Vorbereitete Antworten zählen nicht mit; ohne diese Angabe fragte
  // der Prüfstand bei jedem Versuch neu danach.
  readonly phoneRefused?: true;
  // Die Karten-Prüfung bzw. das Angebot fällt aus.
  readonly menuCheckFails?: boolean;
  readonly quoteFails?: boolean;
  // Der Rückruf-Zettel kommt nicht zustande.
  readonly ticketFails?: boolean;
  // Der Preis der ersten Position steigt zwischen Zusammenfassung und Ja einmal um so viele Cent.
  readonly priceRiseCents?: number;
}

class BenchOutageError extends Error {
  override readonly name = 'BenchOutageError';
}

export interface SavedQuote {
  readonly args: QuoteOrderArgs;
  readonly saved: SavedOk;
  readonly draft: SavedQuoteDraft;
  readonly raised: boolean;
}

// Das Restaurant während eines Gesprächs.
export interface BenchPort {
  readonly port: OrderCheckPort;
  // Das zuletzt abgelegte Angebot und das, aus dem eine Bestellung wurde.
  readonly quoted: () => SavedQuote | undefined;
  readonly ordered: () => SavedQuote | undefined;
}

function draftOf(
  args: QuoteOrderArgs,
  callerPhone: string | null,
  requested: RequestedTime | undefined,
): SavedQuoteDraft {
  const { combos: _combos, combo_answer: _answer, requested_day: _day, ...rest } = args;
  // Was der Gast sagte, wird zu Datum und Uhrzeit, wie der Server sie rechnet.
  const { requested_time: _said, ...spoken } = rest;
  // Ohne übermittelte Nummer zählt eine genannte, sobald der Vertrag sie kennt.
  const phone = callerPhone ?? ('contact_phone' in spoken ? spoken.contact_phone : undefined);
  const draft = {
    ...spoken,
    ...(typeof phone === 'string' ? { contact_phone: phone } : { contact_phone: undefined }),
    ...(requested === undefined ? {} : { requested_time: requested }),
  };
  if (draft.order_type !== 'delivery') return SavedQuoteDraftSchema.parse(draft);
  const { use_remembered_address: _mark, ...delivery } = draft;
  return SavedQuoteDraftSchema.parse(delivery);
}

// Nach einem Ja mit gestiegenem Preis: dasselbe Angebot unter neuer Kennung und mit neuer Summe.
function raisedQuote(old: SavedQuote, cents: number): SavedQuote {
  const { saved } = old;
  return {
    ...old,
    raised: true,
    saved: {
      ...saved,
      quote_id: idOf('quote', `${saved.quote_id}:raised`),
      lines: saved.lines.map((line, index) =>
        index === 0 ? { ...line, line_total_cents: line.line_total_cents + cents } : line,
      ),
      subtotal_cents: saved.subtotal_cents + cents,
      total_cents: saved.total_cents + cents,
    },
  };
}

const NOT_SEALED = { unavailable: 'not_sealed' } as const;
type CreateOrder = OrderCheckPort['createOrder'];
type SaveQuote = OrderCheckPort['saveQuote'];

export function createBenchPort(world: World): BenchPort {
  const quotes = new Map<string, SavedQuote>();
  let live: SavedQuote | undefined;
  let ordered: SavedQuote | undefined;
  const store = (quote: SavedQuote): void => {
    quotes.set(quote.saved.quote_id, quote);
    live = quote;
  };

  const saveQuote: SaveQuote = (spoken, _ctx, seal, confirmedZoneId) => {
    live = undefined;
    if (world.quoteFails === true) return Promise.reject(new BenchOutageError('quote'));
    const args = withConfirmedZone(spoken, confirmedZoneId);
    // Reihenfolge wie im Betrieb: Wunschzeit, Rechnung, Menge, Vorlauf; erst dann der Hinweis auf die Kombi.
    const wish = checkWish({ day: args.requested_day, time: args.requested_time });
    if (wish !== undefined && wish.outcome !== 'ok') return Promise.resolve(wish);
    const requested = wish?.requested_time;
    const priced = priceQuote(args, requested);
    if (priced.outcome !== 'ok' && priced.outcome !== 'combo_hint') return Promise.resolve(priced);
    if (isTooLarge(args.items, requested)) {
      return Promise.resolve({ outcome: 'large_order', next_step: 'hand_to_human' });
    }
    if (isWishTooSoon(requested, usualMinutesOf(args))) {
      return Promise.resolve({ outcome: 'time_too_soon', next_step: 'ask_time' });
    }
    const draft = draftOf(args, world.callerPhone, requested);
    if (!seal(priced, draft)) return Promise.resolve(NOT_SEALED);
    if (priced.outcome === 'ok') store({ args, saved: priced, draft, raised: false });
    return Promise.resolve(priced);
  };

  const createOrder: CreateOrder = (quoteId, _ctx, seal) => {
    const quote = quotes.get(quoteId);
    const refused = (outcome: 'already_ordered' | 'quote_unknown' | 'quote_superseded') =>
      Promise.resolve({ outcome, next_step: 'hand_to_human' } as const);
    if (ordered !== undefined) return refused('already_ordered');
    if (quote === undefined) return refused('quote_unknown');
    if (quote !== live) return refused('quote_superseded');
    if (world.priceRiseCents !== undefined && !quote.raised) {
      const raised = raisedQuote(quote, world.priceRiseCents);
      const check = {
        outcome: 'total_changed',
        next_step: 'requote',
        quote_id: raised.saved.quote_id,
        total_cents: raised.saved.total_cents,
      } as const;
      if (!seal({ check, saved: raised.saved, draft: raised.draft })) {
        return Promise.resolve(NOT_SEALED);
      }
      store(raised);
      return Promise.resolve(check);
    }
    const check = {
      outcome: 'ordered',
      next_step: 'proceed',
      order_type: quote.saved.order_type,
      quoted_minutes: quote.saved.promised_minutes,
      ...(quote.draft.requested_time === undefined
        ? {}
        : { requested_time: quote.draft.requested_time }),
    } as const;
    if (!seal({ check })) return Promise.resolve(NOT_SEALED);
    ordered = quote;
    return Promise.resolve(check);
  };

  const port = {
    checkMenuItem: (args: CheckMenuItemArgs) =>
      world.menuCheckFails === true
        ? Promise.reject(new BenchOutageError('menu check'))
        : Promise.resolve(checkMenuItem(args)),
    checkDeliveryAddress: (args: ValidateAddressArgs) => Promise.resolve(checkAddress(args)),
    checkOpeningState: () => Promise.resolve(OPENING_NOW),
    findKnownCustomer: () =>
      Promise.resolve({ outcome: 'not_found', next_step: 'proceed' } as const),
    expectsContactName: () => Promise.resolve(true),
    // Die übermittelte Nummer gehört hier immer dem Gast. Der heutige Vertrag kennt die Frage noch nicht.
    isRestaurantPhone: () => Promise.resolve(false),
    supersedeQuotes: () => {
      live = undefined;
      return Promise.resolve(undefined);
    },
    saveQuote,
    createOrder,
    openCallbackTicket: () =>
      world.ticketFails === true
        ? Promise.reject(new BenchOutageError('ticket'))
        : Promise.resolve({
            outcome: 'ticket_opened',
            has_callback_number: world.callerPhone !== null,
            created: true,
            number_added: false,
            resolved: false,
            dropped_count: 0,
          } as const),
  };
  return { port, quoted: () => live, ordered: () => ordered };
}
