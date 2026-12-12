import {
  MAX_SUMMARY_LENGTH,
  type QuoteOrderArgs,
  type SavedOrderQuoteCheck,
  type SavedQuoteDraft,
} from '@fluvo/schemas';
import { speakOrderQuoteCheck } from './order-quote.js';
import { euro, partsText } from './format.js';

type SavedQuote = Extract<SavedOrderQuoteCheck, { readonly quote_id: string }>;
type SavedLine = SavedQuote['lines'][number];

// Der kurze Satz zu einem Ergebnis von `quote_order`; die Summe steht im Ergebnis, wie die Rechnung sie nennt.
export function speakSavedQuoteCheck(result: SavedOrderQuoteCheck): string {
  switch (result.outcome) {
    case 'name_missing':
      return 'Auf welchen Namen darf ich die Bestellung aufnehmen?';
    case 'street_missing':
      return 'Wie lauten Straße und Hausnummer für die Lieferung?';
    case 'quote_limit_reached':
      return 'Das kann ich so nicht aufnehmen. Ich verbinde Sie mit dem Restaurant.';
    case 'day_closed':
      return 'Wir nehmen heute leider keine Bestellungen mehr an. Ich verbinde Sie mit dem Restaurant.';
    default:
      return speakOrderQuoteCheck(result);
  }
}

// Die Zusammenfassung eines abgelegten Angebots, die die KI vor dem Ja vorliest: erst die Posten mit Groesse und Wahl,
// dann der Name und bei Lieferung die Lieferadresse mit Strasse und Hausnummer, dann die Summe des Servers, zuletzt die
// zugesagte Zeit, wenn es eine gibt. Der Satz rechnet nichts nach. Sprengen lange Namen der Karte die Laenge, faellt
// erst die Wahl, dann die Aufzaehlung der Posten weg; Extras und „ohne“ nur mit ihr, damit ein selbst gewaehlter
// Aufpreis hoerbar bleibt. Name und Adresse kommen aus den Argumenten von `quote_order` oder, bei einem neuen Angebot
// nach einer Preisaenderung, aus dem Entwurf des alten.
export function speakQuoteSummary(
  quote: SavedQuote,
  args: QuoteOrderArgs | SavedQuoteDraft,
): string {
  const rest = [...recipientOf(args), totalOf(quote), ...timeOf(quote)];
  const candidates = [
    quote.lines.map((line) => lineText(line, true)),
    quote.lines.map((line) => lineText(line, false)),
    [quote.lines.length === 1 ? 'eine Position' : `${quote.lines.length} Positionen`],
  ];
  for (const items of candidates) {
    const summary = `Ich fasse zusammen: ${[listOf(items), ...rest].join(', ')}.`;
    if (summary.length <= MAX_SUMMARY_LENGTH) return summary;
  }
  // Name und Adresse sind in der Laenge begrenzt; ohne Posten passt die Zusammenfassung immer.
  throw new Error('speakQuoteSummary: Zusammenfassung zu lang');
}

// Menge, Gericht, Groesse, Extras und „ohne“, mit `withChoices` auch die Wahl.
function lineText(line: SavedLine, withChoices: boolean): string {
  const variant = line.variant_name === null ? '' : ` ${line.variant_name}`;
  const parts = partsText(
    line.option_names,
    line.removed_names,
    withChoices ? line.choice_names : [],
  );
  return `${line.quantity} ${line.item_name}${variant}${parts === '' ? '' : ` ${parts}`}`;
}

function recipientOf(args: QuoteOrderArgs | SavedQuoteDraft): string[] {
  const name = args.contact_name === undefined ? [] : [`auf den Namen ${args.contact_name}`];
  if (args.order_type !== 'delivery') return name;
  const address = args.delivery_address;
  if (address?.street === undefined || address.house_number === undefined) return name;
  // „Lieferadresse“ statt „in die …“: Die Form traegt jeden Strassennamen, auch „Am Markt“ oder „Zum Anger“.
  return [...name, `Lieferadresse ${address.street} ${address.house_number}`];
}

function totalOf(quote: SavedQuote): string {
  return quote.delivery_fee_cents === null
    ? `zusammen ${euro(quote.total_cents)}`
    : `zusammen ${euro(quote.total_cents)} inklusive ${euro(quote.delivery_fee_cents)} Liefergebühr`;
}

function timeOf(quote: SavedQuote): string[] {
  if (quote.promised_minutes === null) return [];
  const what = quote.order_type === 'delivery' ? 'Lieferung' : 'abholbereit';
  return [`${what} in etwa ${quote.promised_minutes} Minuten`];
}

function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1] ?? ''}`;
}
