import {
  MAX_SUMMARY_LENGTH,
  SINGLE_PRICE_VARIANT_NAME,
  type SavedOrderQuoteCheck,
  type SavedQuoteDraft,
} from '@fluvo/schemas';
import { rememberedStreetOf } from './customer.js';
import { speakOrderQuoteCheck } from './order-quote.js';
import { euro, fitting, partsText, withLead } from './format.js';

type SavedQuote = Extract<SavedOrderQuoteCheck, { readonly quote_id: string }>;
type SavedLine = SavedQuote['lines'][number];
type SavedCombo = NonNullable<SavedQuote['combos']>[number];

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
    case 'combo_hint': {
      const saving = euro(result.saving_cents);
      return fitting(
        `Als Angebot ${result.name} kostet das zusammen ${saving} weniger.`,
        `Als Angebot kostet das zusammen ${saving} weniger.`,
      );
    }
    case 'combo_unavailable':
      return 'Das Angebot gilt gerade leider nicht. Möchten Sie die Gerichte zum normalen Preis?';
    case 'combo_incomplete':
      return 'Für das Angebot fehlt noch ein Gericht. Was möchten Sie dazu?';
    default:
      return speakOrderQuoteCheck(result);
  }
}

// Die Zusammenfassung eines abgelegten Angebots, die die KI vor dem Ja vorliest: erst die Posten mit Groesse und Wahl,
// dann der Name und bei Lieferung die Lieferadresse mit Strasse und Hausnummer, dann die Summe des Servers, zuletzt die
// zugesagte Zeit, wenn es eine gibt. Der Satz rechnet nichts nach. Sprengen lange Namen der Karte die Laenge, faellt
// erst die Wahl, dann die Aufzaehlung der Posten weg; Extras und „ohne“ nur mit ihr, damit ein selbst gewaehlter
// Aufpreis hoerbar bleibt. Die Kombi bleibt in jeder Laenge hoerbar, zuletzt ohne ihren Namen. Name und Adresse
// kommen aus dem abgelegten Entwurf.
export function speakQuoteSummary(quote: SavedQuote, draft: SavedQuoteDraft): string {
  const rest = [...recipientOf(draft), totalOf(quote), ...timeOf(quote)];
  const candidates = [
    postsOf(quote, true),
    postsOf(quote, false),
    [shortText(quote, true)],
    [shortText(quote, false)],
  ];
  for (const items of candidates) {
    const summary = `Ich fasse zusammen: ${[listOf(items), ...rest].join(', ')}.`;
    if (summary.length <= MAX_SUMMARY_LENGTH) return summary;
  }
  // Name und Adresse sind in der Laenge begrenzt; ohne Posten passt die Zusammenfassung immer.
  throw new Error('speakQuoteSummary: Zusammenfassung zu lang');
}

const combosOf = (quote: SavedQuote): readonly SavedCombo[] => quote.combos ?? [];

// Erst jede Kombi mit ihren Gerichten, gleiche zusammen, dann die uebrigen Posten. Der Server teilt gebundene Stuecke in
// einzelne Positionen; gleiche Zeilen hoert der Gast trotzdem als eine. „dazu“ trennt, was nicht zum Angebot gehoert.
function postsOf(quote: SavedQuote, withChoices: boolean): string[] {
  const bound = new Set(combosOf(quote).flatMap((combo) => combo.item_indexes));
  // Ohne Kombi hat der Server nichts geteilt; jede Position bleibt, wie der Gast sie genannt hat.
  const counted = quote.lines.map((line) => ({
    count: line.quantity,
    text: lineText(line, withChoices),
  }));
  if (bound.size === 0) return counted.map(countedText);
  const combos = combosOf(quote).map((combo) => ({
    count: 1,
    text: `${withLead('Angebot', combo.name)} mit ${listOf(
      grouped(combo.item_indexes.flatMap((index) => counted[index] ?? [])).map(countedText),
    )}`,
  }));
  const others = grouped(counted.filter((_line, index) => !bound.has(index)));
  const offers = grouped(combos).map(timesText).join(', ');
  return [others.length === 0 ? offers : `${offers}, dazu ${listOf(others.map(countedText))}`];
}

const countedText = ({ count, text }: Counted): string => `${count} ${text}`;
const timesText = ({ count, text }: Counted): string =>
  count === 1 ? text : `${count} mal ${text}`;

interface Counted {
  readonly count: number;
  readonly text: string;
}

// Gleiche Texte zusammengezaehlt, in der Reihenfolge des ersten.
function grouped(entries: readonly Counted[]): readonly Counted[] {
  const counts = new Map<string, number>();
  for (const { count, text } of entries) counts.set(text, (counts.get(text) ?? 0) + count);
  return [...counts].map(([text, count]) => ({ count, text }));
}

// Ohne Aufzaehlung: wie viele Posten, dazu jede Kombi mit Namen (`named`) oder nur ihre Zahl.
function shortText(quote: SavedQuote, named: boolean): string {
  const combos = combosOf(quote).map((combo) => ({
    count: 1,
    text: withLead('Angebot', combo.name),
  }));
  const count =
    combos.length === 0
      ? quote.lines.length
      : new Set(quote.lines.map((line) => lineText(line, true))).size;
  const positions = count === 1 ? 'eine Position' : `${count} Positionen`;
  if (combos.length === 0) return positions;
  if (named) return `${positions} mit ${listOf(grouped(combos).map(timesText))}`;
  return `${positions} mit ${combos.length === 1 ? 'einem Angebot' : `${combos.length} Angeboten`}`;
}

// Gericht, Groesse, inbegriffene Belaege, Extras und „ohne“, mit `withChoices` auch die Wahl. Der Name des Einheitspreises
// („Standard“) ist keine Groesse.
function lineText(line: SavedLine, withChoices: boolean): string {
  const variant =
    line.variant_name === null || line.variant_name === SINGLE_PRICE_VARIANT_NAME
      ? ''
      : ` ${line.variant_name}`;
  const parts = partsText(line.option_names, line.removed_names, [
    ...(withChoices ? line.choice_names : []),
    ...(line.included_names ?? []),
  ]);
  return `${line.item_name}${variant}${parts === '' ? '' : ` ${parts}`}`;
}

const REMEMBERED_ADDRESS = 'an die gemerkte Lieferadresse';

function recipientOf(draft: SavedQuoteDraft): string[] {
  const name = draft.contact_name === undefined ? [] : [`auf den Namen ${draft.contact_name}`];
  if (draft.order_type !== 'delivery') return name;
  const address = draft.delivery_address;
  if (address.street === undefined || address.house_number === undefined) return name;
  // Eine nachgeschlagene Adresse hat der Anrufer nicht genannt: nur die Strasse, wie beim Anbieten (E25).
  if (draft.delivery_address_remembered === true) {
    const street = rememberedStreetOf(address.street);
    return [...name, street === undefined ? REMEMBERED_ADDRESS : `Lieferadresse ${street}`];
  }
  // „Lieferadresse“ statt „in die …“: Die Form traegt jeden Strassennamen, auch „Am Markt“ oder „Zum Anger“.
  return [...name, `Lieferadresse ${address.street} ${address.house_number}`];
}

function totalOf(quote: SavedQuote): string {
  const total = `zusammen ${euro(quote.total_cents)}`;
  if (quote.delivery_fee_cents === null) return total;
  return quote.delivery_fee_cents === 0
    ? `${total} bei kostenloser Lieferung`
    : `${total} inklusive ${euro(quote.delivery_fee_cents)} Liefergebühr`;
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
