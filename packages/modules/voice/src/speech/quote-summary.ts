import {
  MAX_SUMMARY_LENGTH,
  MAX_SUMMARY_PART_LENGTH,
  SINGLE_PRICE_VARIANT_NAME,
  SUMMARY_PART_NUMBERS,
  SUMMARY_STARTS,
  type SavedOrderQuoteCheck,
  type SavedQuoteDraft,
  type SummaryParts,
} from '@fluvo/schemas';
import { rememberedStreetOf } from './customer.js';
import { speakOrderQuoteCheck } from './order-quote.js';
import { digitByDigit, euro, fitting, partsText, withLead } from './format.js';
import { SAY_INTAKE_UNREACHABLE, SAY_LARGE_ORDER } from './handover.js';
import { speakTimeQuestion, spokenMoment } from './requested-time.js';

type SavedQuote = Extract<SavedOrderQuoteCheck, { readonly quote_id: string }>;
type SavedLine = SavedQuote['lines'][number];
type SavedCombo = NonNullable<SavedQuote['combos']>[number];

// Der kurze Satz zu einem Ergebnis von `quote_order`; die Summe steht im Ergebnis, wie die Rechnung sie nennt.
export function speakSavedQuoteCheck(result: SavedOrderQuoteCheck, now: Date): string {
  switch (result.outcome) {
    case 'name_missing':
      return 'Auf welchen Namen darf ich die Bestellung aufnehmen?';
    case 'street_missing':
      return 'Wie lauten Straße und Hausnummer für die Lieferung?';
    case 'quote_limit_reached':
      return 'Das kann ich so nicht aufnehmen. Ich verbinde Sie mit dem Restaurant.';
    case 'day_closed':
      return 'Wir nehmen heute leider keine Bestellungen mehr an. Ich verbinde Sie mit dem Restaurant.';
    case 'intake_unreachable':
      return SAY_INTAKE_UNREACHABLE;
    case 'large_order':
      return SAY_LARGE_ORDER;
    case 'preorder_too_far':
      return 'So weit im Voraus kann ich am Telefon leider nichts aufnehmen. Ich verbinde Sie mit dem Restaurant.';
    case 'day_missing':
    case 'time_missing':
    case 'time_past':
    case 'time_too_soon':
    case 'rest_day':
    case 'closed_at_time':
      return speakTimeQuestion(result);
    case 'phone_missing':
      return 'Unter welcher Rufnummer erreichen wir Sie, falls wir Sie nicht finden?';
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
      return speakOrderQuoteCheck(result, now);
  }
}

// Was die KI zu einem abgelegten Angebot vor dem Ja vorliest. `parts` in der Reihenfolge, in der der Gast sie hoert; bei
// einer gewoehnlichen Bestellung leer, dann steht jedes Gericht in der Zusammenfassung.
export interface ReadBack {
  readonly parts: readonly string[];
  readonly summary: string;
}

// So lang darf eine Bestellung in einem Stueck vorgelesen werden; darueber hoert der Gast sie in Teilen.
const ONE_PIECE_LENGTH = 600;
// Ein Teil ist so kurz, dass der Gast folgen kann. Reichen die Teile so nicht, werden sie laenger, nie weniger genau.
const EASY_PART_LENGTH = 300;
const FIRST_PART = 'Ich lese Ihnen die Bestellung in Teilen vor: ';
const NEXT_PART = 'Weiter geht es mit ';

const DETAILS_NOT_READ =
  'Beilagen, Extras und Weggelassenes sind notiert, aber nicht einzeln vorgelesen';
const ITEMS_NOT_READ = 'notiert, aber nicht einzeln vorgelesen';

// Was zur Rufnummer zu sagen ist: `named` die genannte oder dass keine dabei ist, `other_named`, dass die uebermittelte
// gilt, obwohl der Gast eine andere genannt hat. Eine uebermittelte liest die KI nie vor.
export type PhoneReadBack = 'named' | 'other_named';

// Erst die Posten mit Groesse, Wahl, Extras und „ohne“, dann der Name und bei Lieferung die Adresse, dann der Hinweis des
// Gastes, dann die Summe des Servers, zuletzt die zugesagte Zeit bzw. die Wunschzeit, wenn es eine gibt. Der Satz
// rechnet nichts nach. Passt das nicht in ein Stueck, gehen die Posten in Teilen voraus, und die Zusammenfassung nennt
// nur ihre Zahl. Erst wenn auch lange Teile nicht reichen, nennen sie nur noch Gericht und Groesse; zuletzt bleibt die
// Zahl der Posten, mit den Kombis. In beiden Faellen sagt die Zusammenfassung, was der Gast nicht gehoert hat. Name,
// Adresse, Hinweis und Wunschzeit kommen aus dem abgelegten Entwurf.
export function speakReadBack(
  quote: SavedQuote,
  draft: SavedQuoteDraft,
  phone?: PhoneReadBack,
): ReadBack {
  const rest = [
    ...recipientOf(draft),
    ...(phone === undefined ? [] : [phoneText(draft, phone)]),
    ...noteOf(draft),
    totalOf(quote),
    ...timeOf(quote, draft),
  ];
  const summaryOf = (...items: readonly string[]): string =>
    `Ich fasse zusammen: ${[...items, ...rest].join(', ')}.`;

  const whole = summaryOf(listedInOnePiece(quote));
  if (whole.length <= ONE_PIECE_LENGTH) return { parts: [], summary: whole };

  const full = segmentsOf(quote, 'full');
  const parts = inParts(full, EASY_PART_LENGTH) ?? inParts(full, MAX_SUMMARY_PART_LENGTH);
  if (parts !== undefined) return { parts, summary: summaryOf(articlesOf(quote)) };
  const named = inParts(segmentsOf(quote, 'names'), MAX_SUMMARY_PART_LENGTH);
  if (named !== undefined) {
    return {
      parts: named,
      summary: summaryOf(articlesOf(quote), DETAILS_NOT_READ),
    };
  }
  for (const withComboNames of [true, false]) {
    const summary = summaryOf(shortText(quote, withComboNames), ITEMS_NOT_READ);
    if (summary.length <= MAX_SUMMARY_LENGTH) return { parts: [], summary };
  }
  // Name, Adresse und Hinweis sind in der Laenge begrenzt; ohne Posten passt die Zusammenfassung immer.
  throw new Error('speakReadBack: Zusammenfassung zu lang');
}

// Dieselben Teile in der Form der Antwort: heruntergezaehlt, `part_1` ist der letzte vor der Zusammenfassung.
export function summaryPartsOf(parts: readonly string[]): SummaryParts {
  const start = SUMMARY_STARTS[parts.length];
  if (start === undefined) throw new Error('summaryPartsOf: zu viele Teile');
  const at = (number: number): string => parts[parts.length - number] ?? '';
  return {
    start,
    part_1: at(1),
    part_2: at(2),
    part_3: at(3),
    part_4: at(4),
    part_5: at(5),
    part_6: at(6),
  };
}

// Die Posten der Reihe nach auf so wenige Teile verteilt, wie es die Laenge erlaubt; `undefined`, wenn ein Posten allein
// zu lang ist oder die Teile nicht reichen.
function inParts(segments: readonly string[], maxLength: number): readonly string[] | undefined {
  const parts: string[] = [];
  let current: readonly string[] = [];
  const spoken = (items: readonly string[]): string =>
    `${parts.length === 0 ? FIRST_PART : NEXT_PART}${items.join(', ')}.`;
  for (const segment of segments) {
    if (spoken([...current, segment]).length <= maxLength) {
      current = [...current, segment];
      continue;
    }
    if (current.length > 0) parts.push(spoken(current));
    current = [segment];
    if (spoken(current).length > maxLength) return undefined;
  }
  if (current.length > 0) parts.push(spoken(current));
  return parts.length <= SUMMARY_PART_NUMBERS.length ? parts : undefined;
}

function articlesOf(quote: SavedQuote): string {
  return `Insgesamt ${String(quote.lines.reduce((sum, line) => sum + line.quantity, 0))} Artikel`;
}

// `full`: mit Wahl, Extras und „ohne“; `names`: nur Gericht und Groesse.
type Detail = 'full' | 'names';

const combosOf = (quote: SavedQuote): readonly SavedCombo[] => quote.combos ?? [];

// Erst jede Kombi mit ihren Gerichten, gleiche zusammen, dann die uebrigen Posten. Der Server teilt gebundene Stuecke in
// einzelne Positionen; gleiche Zeilen hoert der Gast trotzdem als eine.
function postsOf(
  quote: SavedQuote,
  detail: Detail,
): { readonly offers: readonly Offer[]; readonly others: readonly string[] } {
  const bound = new Set(combosOf(quote).flatMap((combo) => combo.item_indexes));
  // Ohne Kombi hat der Server nichts geteilt; jede Position bleibt, wie der Gast sie genannt hat.
  const counted = quote.lines.map((line) => ({
    count: line.quantity,
    text: lineText(line, detail),
  }));
  if (bound.size === 0) return { offers: [], others: counted.map(countedText) };
  const offers = new Map<
    string,
    { count: number; readonly name: string; readonly items: string[] }
  >();
  for (const combo of combosOf(quote)) {
    const name = withLead('Angebot', combo.name);
    const items = grouped(combo.item_indexes.flatMap((index) => counted[index] ?? [])).map(
      countedText,
    );
    const key = JSON.stringify([name, items]);
    const same = offers.get(key);
    if (same === undefined) offers.set(key, { count: 1, name, items });
    else same.count += 1;
  }
  const others = grouped(counted.filter((_line, index) => !bound.has(index)));
  return {
    offers: [...offers.values()].map(({ count, name, items }) => ({
      lead: `${timesText({ count, text: name })} mit`,
      items,
    })),
    others: others.map(countedText),
  };
}

// Eine Kombi mit ihren Gerichten; `lead` ist „Angebot … mit“ oder „2 mal Angebot … mit“.
interface Offer {
  readonly lead: string;
  readonly items: readonly string[];
}

// „dazu“ trennt, was nicht zum Angebot gehoert.
function listedInOnePiece(quote: SavedQuote): string {
  const { offers, others } = postsOf(quote, 'full');
  if (offers.length === 0) return listOf(others);
  return [
    ...offers.map(({ lead, items }) => `${lead} ${listOf(items)}`),
    ...(others.length === 0 ? [] : [`dazu ${listOf(others)}`]),
  ].join(', ');
}

// Je Gericht ein Stueck, auch innerhalb einer Kombi: Eine grosse geht so ueber mehrere Teile, statt ganz wegzufallen.
function segmentsOf(quote: SavedQuote, detail: Detail): readonly string[] {
  const { offers, others } = postsOf(quote, detail);
  const led = (lead: string, items: readonly string[]): readonly string[] =>
    items.map((text, index) => (index === 0 ? `${lead} ${text}` : text));
  if (offers.length === 0) return others;
  return [...offers.flatMap(({ lead, items }) => led(lead, items)), ...led('dazu', others)];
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
      : new Set(quote.lines.map((line) => lineText(line, 'full'))).size;
  const positions = count === 1 ? 'eine Position' : `${count} Positionen`;
  if (combos.length === 0) return positions;
  if (named) return `${positions} mit ${listOf(grouped(combos).map(timesText))}`;
  return `${positions} mit ${combos.length === 1 ? 'einem Angebot' : `${combos.length} Angeboten`}`;
}

// Der Name des Einheitspreises („Standard“) ist keine Groesse.
function lineText(line: SavedLine, detail: Detail): string {
  const variant =
    line.variant_name === null || line.variant_name === SINGLE_PRICE_VARIANT_NAME
      ? ''
      : ` ${line.variant_name}`;
  const name = `${line.item_name}${variant}`;
  if (detail === 'names') return name;
  const parts = partsText(line.option_names, line.removed_names, [
    ...line.choice_names,
    ...(line.included_names ?? []),
  ]);
  return parts === '' ? name : `${name} ${parts}`;
}

const REMEMBERED_ADDRESS = 'an die gemerkte Lieferadresse';

function recipientOf(draft: SavedQuoteDraft): string[] {
  const name = draft.contact_name === undefined ? [] : [`auf den Namen ${draft.contact_name}`];
  if (draft.order_type !== 'delivery') return name;
  const address = draft.delivery_address;
  if (address.street === undefined || address.house_number === undefined) return name;
  // Eine nachgeschlagene Adresse hat der Anrufer nicht genannt: nur die Strasse, wie beim Anbieten (E25), kein Ort.
  if (draft.delivery_address_remembered === true) {
    const street = rememberedStreetOf(address.street);
    return [...name, street === undefined ? REMEMBERED_ADDRESS : `Lieferadresse ${street}`];
  }
  // „Lieferadresse“ statt „in die …“: Die Form traegt jeden Strassennamen, auch „Am Markt“ oder „Zum Anger“. An der
  // Postleitzahl und am Ort haengen Liefergebiet und Gebuehr, darum hoert der Gast beide vor dem Ja. Den Ort kann der
  // Server aus der bestaetigten Adresse eingesetzt haben; ein Irrtum faellt so dem Gast auf, nicht erst dem Fahrer.
  return [
    ...name,
    `Lieferadresse ${address.street} ${address.house_number}`,
    ...(address.city_district === undefined ? [] : [address.city_district]),
    `Postleitzahl ${digitByDigit(address.postal_code)}`,
    ...(address.floor === undefined ? [] : [floorText(address.floor)]),
  ];
}

// „3“ als „3. Stock“; „drittes OG“ oder „Hinterhaus“, wie der Gast es sagt.
const floorText = (floor: string): string => (/^\d+$/u.test(floor) ? `${floor}. Stock` : floor);

function phoneText(draft: SavedQuoteDraft, phone: PhoneReadBack): string {
  if (phone === 'other_named') return 'Rufnummer die, von der Sie anrufen';
  if (draft.contact_phone === undefined) return 'ohne Rufnummer';
  const dialed = draft.contact_phone.replace(/[^0-9+]/gu, '');
  return `Rufnummer ${digitByDigit(dialed).replace('+', 'plus')}`;
}

function noteOf(draft: SavedQuoteDraft): string[] {
  return draft.note === undefined ? [] : [`Notiz: ${draft.note}`];
}

function totalOf(quote: SavedQuote): string {
  const total = `zusammen ${euro(quote.total_cents)}`;
  if (quote.delivery_fee_cents === null) return total;
  return quote.delivery_fee_cents === 0
    ? `${total} bei kostenloser Lieferung`
    : `${total} inklusive ${euro(quote.delivery_fee_cents)} Liefergebühr`;
}

function timeOf(quote: SavedQuote, { requested_time }: SavedQuoteDraft): string[] {
  const isDelivery = quote.order_type === 'delivery';
  if (requested_time !== undefined) {
    const way = isDelivery ? 'zur Lieferung' : 'zur Abholung';
    return [`als Vorbestellung ${way} ${spokenMoment(requested_time)}`];
  }
  if (quote.promised_minutes === null) {
    return [`${isDelivery ? 'Lieferung' : 'Abholung'} so schnell wie möglich`];
  }
  const what = isDelivery ? 'Lieferung' : 'abholbereit';
  return [`${what} in etwa ${quote.promised_minutes} Minuten`];
}

function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1] ?? ''}`;
}
