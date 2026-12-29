import { businessDateFor, clockIn } from '@fluvo/core';
import {
  printCopiesFor,
  type Cents,
  type OrderDetail,
  type OrderType,
  type PrintBonType,
  type PrintCopyLabel,
  type TenantProfile,
} from '@fluvo/schemas';
import { toPrintableText } from './cp1252.js';
import { diffPositions, type PositionDiff, type PreviousRevision } from './receipt-diff.js';

// Bon-Layout als reine Funktion: Bestelldetail, Restaurant-Profil und Exemplar rein, Zeilenmodell raus. Wie eine
// Zeile auf dem Drucker kodiert wird (Codepage 1252, Befehle fuer Groesse und Fettdruck), entscheidet die Stufe
// darunter. Zeiten kommen als UTC und erscheinen in der Zeitzone des Restaurants.

// Das Exemplar heisst wie in den Druckauftraegen (`print_jobs.copy_label`), eine Definition im Schema.
export type ReceiptCopy = PrintCopyLabel;

export type ReceiptTextSize = 'normal' | 'tall' | 'wide_tall';

export type ReceiptLine =
  | { readonly kind: 'logo' }
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly size: ReceiptTextSize;
      readonly bold: boolean;
      readonly invert: boolean;
    }
  | { readonly kind: 'rule'; readonly char: '-' | '=' }
  | { readonly kind: 'cut' };

// Zeiten des Nachdrucks als ISO-Text: wann der Nachdruck-Auftrag entstand und wann dasselbe Exemplar zuerst als
// gedruckt bestaetigt wurde (`null`: nie). Sie kommen herein, damit das Layout ohne Uhr und ohne Datenbank bleibt.
export interface ReprintTimes {
  readonly reprinted_at: string;
  readonly first_printed_at: string | null;
}

// Angaben des geänderten Bons: wann die gedruckte Fassung entstand (ISO, UTC) und die Fassung, gegen die markiert wird
// (`null`: keine bekannt, dann nur der Balken ohne Markierungen).
export interface ChangedBon {
  readonly changed_at: string;
  readonly previous: PreviousRevision | null;
}

// Derselbe Auftrag ging schon einmal an den Drucker und blieb unbestätigt: wann (ISO, UTC) und was sich seither geändert
// hat (`null`: nichts).
export interface HandedOut {
  readonly at: string;
  readonly changed: ChangedBon | null;
}

interface ReceiptBase {
  readonly order: OrderDetail;
  readonly restaurant: TenantProfile;
  readonly copy: ReceiptCopy;
  // Fehlt beim ersten Abholen.
  readonly handed_out?: HandedOut;
}

// Nachdruck und geänderter Bon tragen ihre eigenen Angaben, ohne sie gibt es sie nicht.
export type ReceiptInput = ReceiptBase &
  (
    | { readonly bon_type: Extract<PrintBonType, 'initial'> }
    | { readonly bon_type: Extract<PrintBonType, 'reprint'>; readonly reprint: ReprintTimes }
    | { readonly bon_type: Extract<PrintBonType, 'changed'>; readonly changed: ChangedBon }
  );

// Kopfbalken eines Bons, der kein gewöhnlicher Erstdruck ist, mit den Zeilen darunter.
interface Banner {
  readonly title: string;
  readonly details: readonly string[];
}

// 80-mm-Bon: 48 Zeichen je Zeile, doppelt breite Schrift halbiert das.
const WIDTH: Record<ReceiptTextSize, number> = { normal: 48, tall: 48, wide_tall: 24 };
// Mindestabstand zwischen Text und rechtsbuendigem Betrag, damit beides nicht zusammenlaeuft.
const AMOUNT_GAP = 2;
const DETAIL_INDENT = '     ';
// Bestandteile einer Kombi stehen unter der Kombi-Zeile, um so viel tiefer eingerueckt.
const COMBO_INDENT = '  ';
const UNPRINTABLE = '(nicht druckbar)';
// Unter einer neuen Zeile des geänderten Bons, eingerückt wie die Angaben zur Position.
const NEW_MARK: ReceiptLine = {
  kind: 'text',
  text: `${DETAIL_INDENT}NEU`,
  size: 'tall',
  bold: true,
  invert: false,
};

const COPY_LABEL: Record<ReceiptCopy, string> = {
  station: 'Station',
  fahrer_kunde: 'Fahrer/Kunde',
  single: '',
};

const ORDER_TYPE_LABEL: Record<OrderType, string> = {
  delivery: 'LIEFERUNG',
  pickup: 'ABHOLUNG',
  takeaway: 'MITNEHMEN',
};

const CHANNEL_LABEL: Record<OrderDetail['channel'], string> = {
  voice: 'KI-Telefon',
  manual: 'von Hand',
  website: 'Website',
};

// Wer dem Gast die unbestaetigte Zeit genannt hat; von Hand wird sie bestaetigt oder gar nicht genannt.
const QUOTED_BY: Record<OrderDetail['channel'], string> = {
  voice: ' (KI)',
  manual: '',
  website: ' (Website)',
};

const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] as const;

// Die Exemplare einer Bestellart sind einmal im Schema festgelegt (ADR 0008), damit Kern und Druck-Modul dieselbe
// Zuordnung nutzen.
export function receiptCopies(orderType: OrderType): readonly ReceiptCopy[] {
  return printCopiesFor(orderType);
}

export function renderReceipt(input: ReceiptInput): ReceiptLine[] {
  const { order, restaurant, copy } = input;
  const copies = receiptCopies(order.order_type);
  // Ein Exemplar, das es fuer die Bestellart nicht gibt, ist ein Fehler des Aufrufers.
  if (!copies.includes(copy)) {
    throw new Error(`copy ${copy} does not belong to order type ${order.order_type}`);
  }
  const timezone = restaurant.timezone;
  const changed = input.bon_type === 'changed' ? input.changed : input.handed_out?.changed;
  const previous = changed?.previous ?? null;
  const diff = previous === null ? null : diffPositions(previous, order);
  return [
    ...header(order, timezone, bannersOf(input, timezone), copy, copies),
    ...positionLines(order, diff),
    { kind: 'rule', char: '-' },
    ...amountLines(order, previous),
    ...customerLines(order),
    ...footer(restaurant),
  ];
}

// Ein Nachdruck muss sich auf einen Blick vom Erstdruck unterscheiden, sonst kocht die Küche doppelt (FA-06 4d); die
// Zeiten darunter zeigen, welcher von zwei Bons der neuere ist (Bon-Muster Nr. 8). Ebenso der geänderte Bon mit
// Fassung und Uhrzeit der Änderung (FA-06 4e, Bon-Muster Nr. 7). Ein Erstdruck einer nicht quittierten Bestellung kann nur
// der Notdruck sein (FA-06 2a, Bon-Muster Nr. 6); wird vor dem Abholen noch quittiert, entfällt der Balken, er wäre dann
// falsch.
function ownBanner(input: ReceiptInput, timezone: string): Banner | null {
  switch (input.bon_type) {
    case 'initial':
      return input.order.acknowledged
        ? null
        : { title: 'NICHT QUITTIERT', details: ['Von selbst gedruckt · bitte noch quittieren'] };
    case 'reprint':
      return { title: 'NACHDRUCK', details: [reprintTimes(input.reprint, timezone)] };
    case 'changed':
      return changedBanner(input.order, input.changed, timezone);
  }
}

function changedBanner(order: OrderDetail, changed: ChangedBon, timezone: string): Banner {
  const at = clockIn(new Date(changed.changed_at), timezone);
  return { title: 'GEÄNDERT', details: [`Fassung ${order.current_revision} · geändert ${at}`] };
}

// Holt der Drucker denselben Auftrag erneut, liegt der Bon womöglich schon in der Küche. Er trägt dann „GEÄNDERT“, wenn
// sich die Bestellung seither geändert hat, sonst „NACHDRUCK“ — einen Balken, den er schon hat, nicht noch einmal — und
// darunter die Zeit des früheren Abholens. Ob dort wirklich etwas gedruckt wurde, weiß niemand, deshalb „vielleicht“.
function bannersOf(input: ReceiptInput, timezone: string): readonly Banner[] {
  const own = ownBanner(input, timezone);
  const banners = own === null ? [] : [own];
  const { handed_out: handedOut } = input;
  if (handedOut === undefined) return banners;
  const maybe = `Vielleicht schon um ${clockIn(new Date(handedOut.at), timezone)} gedruckt`;
  if (handedOut.changed !== null && input.bon_type !== 'changed') {
    banners.push(changedBanner(input.order, handedOut.changed, timezone));
  } else if (input.bon_type === 'initial') {
    return [...banners, { title: 'NACHDRUCK', details: [maybe] }];
  }
  return banners.map((banner, index) =>
    index === banners.length - 1 ? { ...banner, details: [...banner.details, maybe] } : banner,
  );
}

function header(
  order: OrderDetail,
  timezone: string,
  banners: readonly Banner[],
  copy: ReceiptCopy,
  copies: readonly ReceiptCopy[],
): ReceiptLine[] {
  const lines: ReceiptLine[] = [
    { kind: 'logo' },
    big(center(`Nr. ${order.order_number}`, WIDTH.wide_tall)),
    big(center(ORDER_TYPE_LABEL[order.order_type], WIDTH.wide_tall)),
  ];
  if (copies.length > 1) {
    const label = `Exemplar ${COPY_LABEL[copy]} · ${copies.indexOf(copy) + 1} von ${copies.length}`;
    lines.push(normal(center(label, WIDTH.normal)));
  }
  for (const banner of banners) {
    lines.push(bar(banner.title));
    for (const detail of banner.details) lines.push(normal(center(detail, WIDTH.normal)));
  }
  if (order.is_preorder) lines.push(bar('VORBESTELLUNG'));
  // Ohne bestaetigte Zeit steht die dem Gast genannte da (ADR 0070, ADR 0081 Punkt 8), mit ihrer Herkunft: Die Kueche
  // sieht, was er gehoert oder gelesen hat. Eine bestaetigte Zeit gilt immer vor ihr.
  if (order.due_at === null && order.quoted_minutes !== null) {
    lines.push(big(`ca. ${order.quoted_minutes} Min${QUOTED_BY[order.channel]}`));
  } else if (order.due_at === null) {
    lines.push(big('Ohne Zeitangabe'));
  } else {
    const due = new Date(order.due_at);
    lines.push(big(spread('Für', `${clockIn(due, timezone)} Uhr`, WIDTH.wide_tall)));
    // Nur die Vorbestellung nennt ihr Datum; bei „sofort“ ist es heute.
    if (order.is_preorder) {
      lines.push(textLine(dateIn(due, timezone).padStart(WIDTH.tall), 'tall', true));
    }
  }
  const received = new Date(order.received_at);
  const receivedText = `${dateIn(received, timezone)} · ${clockIn(received, timezone)} Uhr · ${CHANNEL_LABEL[order.channel]}`;
  lines.push(normal(spread('Eingang', receivedText, WIDTH.normal)));
  lines.push({ kind: 'rule', char: '-' });
  return lines;
}

type Position = OrderDetail['positions'][number];
type ComboGroup = OrderDetail['combo_groups'][number];

// Positionen in Reihenfolge; eine Kombi steht als Block an der Stelle ihrer ersten Position, ihre uebrigen Positionen
// erscheinen nur dort. Auf dem geänderten Bon steht „NEU“ unter allem, was gegenüber der früheren Fassung neu ist,
// eine Kombi als Ganzes; Weggefallenes folgt am Ende unter „ENTFAELLT“.
function positionLines(order: OrderDetail, diff: PositionDiff | null): ReceiptLine[] {
  const groupOf = new Map<number, ComboGroup>();
  for (const group of order.combo_groups) {
    for (const part of group.positions) groupOf.set(part.position_no, group);
  }
  const byNo = new Map(order.positions.map((position) => [position.position_no, position]));
  const lines: ReceiptLine[] = [];
  for (const position of order.positions) {
    const group = groupOf.get(position.position_no);
    if (group === undefined) {
      lines.push(...dishLines(position, '', euros(position.line_total_cents)));
      if (diff?.added.positions.includes(position.position_no) === true) lines.push(NEW_MARK);
    } else if (group.positions[0]?.position_no === position.position_no) {
      lines.push(...comboLines(group, byNo));
      if (diff?.added.combo_groups.includes(group.group_no) === true) lines.push(NEW_MARK);
    }
  }
  for (const removed of diff?.removed ?? []) {
    const texts =
      removed.kind === 'combo'
        ? hanging('ENTFÄLLT: Kombi ', shown(removed.group.name))
        : dishHead(removed.position, `ENTFÄLLT: ${removed.position.quantity}x `, null);
    for (const text of texts) lines.push(textLine(text, 'tall', true));
  }
  return lines;
}

// Kombi-Zeile mit eingefrorenem Namen und Kombipreis, darunter eingerueckt die Bestandteile. Ein Bestandteil traegt
// rechts nur `on_top_cents` vom Server (was zum Anteil obendrauf kommt), nichts bei 0. So ergeben die Betraege des Bons
// zusammen den Warenwert, ohne dass hier gerechnet wird. Der Name bricht um wie ein Angebotsname, der Preis steht in der
// ersten Zeile.
function comboLines(group: ComboGroup, byNo: ReadonlyMap<number, Position>): ReceiptLine[] {
  const lines = withAmount('Kombi ', shown(group.name), euros(group.combo_price_cents)).map(
    (text) => textLine(text, 'tall', true),
  );
  for (const part of group.positions) {
    const position = byNo.get(part.position_no);
    // Das Lese-Schema bindet jede Position der Gruppe an eine Position des Details.
    if (position === undefined) throw new Error('receipt: combo position missing');
    const onTop = part.on_top_cents > 0 ? `+${euros(part.on_top_cents)}` : null;
    lines.push(...dishLines(position, COMBO_INDENT, onTop));
  }
  return lines;
}

// Kopf einer Position: Menge, Nummer, Name und Groesse, rechts der Betrag. Die Groesse („32 cm“) bleibt eine Einheit:
// Passt sie nicht hinter den Namen, steht sie geschlossen in der Folgezeile.
function dishHead(position: Position, prefix: string, amount: string | null): string[] {
  const named =
    position.item_number === null
      ? shown(position.item_name)
      : `${position.item_number} ${shown(position.item_name)}`;
  const lay = (title: string): string[] =>
    amount === null ? hanging(prefix, title) : withAmount(prefix, title, amount);
  if (position.variant_name === null) return lay(named);
  const variant = shown(position.variant_name);
  const together = lay(`${named}, ${variant}`);
  const printable = toPrintableText(variant).trim();
  return together.some((line) => line.includes(printable))
    ? together
    : lay(`${named},
${variant}`);
}

function dishLines(position: Position, indent: string, amount: string | null): ReceiptLine[] {
  const prefix = `${indent}${position.quantity}x `;
  const lines = dishHead(position, prefix, amount).map((text) => textLine(text, 'tall', true));
  const detail = `${indent}${DETAIL_INDENT}`;
  const details = [
    ...offerDetail(position),
    ...position.choices.map((choice) =>
      hanging(`${detail}${shown(choice.group)}: `, shown(choice.name)),
    ),
    ...position.options.map((option) =>
      hanging(
        `${detail}+ `,
        option.included === true ? `${shown(option.name)} (inkl.)` : shown(option.name),
      ),
    ),
    ...position.removals.map((removal) => hanging(`${detail}- `, `ohne ${shown(removal.name)}`)),
    ...(position.note === null ? [] : [hanging(`${detail}Notiz: `, shown(position.note))]),
  ];
  for (const text of details.flat()) lines.push(normal(text));
  return lines;
}

// Angebot an der Position als Hinweis: Name und Kartenpreis mit „je“, denn rechts steht bei mehreren Stueck der
// Zeilenbetrag zum Angebotspreis. Fuer den Tagespreis ist das die gewaehlte Darstellung: Angebotspreis als Betrag,
// Kartenpreis als Hinweis (ADR 0065 Punkt 4). Ein Wechsel auf eine Nachlasszeile bliebe eine Aenderung nur an dieser
// Stelle, denn beide Darstellungen lassen sich aus der Position ableiten. Der Kartenpreis wird nie getrennt: Passt die
// ganze Angabe nicht in eine Zeile, steht er als eigene Folgezeile da.
function offerDetail(position: Position): string[][] {
  const { offer } = position;
  if (offer === null) return [];
  const prefix = `${DETAIL_INDENT}Angebot `;
  const name = shown(offer.name);
  const price = `(Karte je ${euros(offer.list_price_cents)})`;
  const together = hanging(prefix, `${name} ${price}`);
  return [together.length === 1 ? together : hanging(prefix, `${name}\n${price}`)];
}

function amountLines(order: OrderDetail, previous: PreviousRevision | null): ReceiptLine[] {
  const lines: ReceiptLine[] = [];
  if (order.delivery !== null) {
    const fee = withAmount(
      'Liefergebühr ',
      `Zone ${shown(order.delivery.zone_name)}`,
      euros(order.delivery.fee_cents),
    );
    for (const text of fee) lines.push(normal(text));
  }
  // Ein Gesamtpreis von Hand (ADR 0048) erscheint als eigene Zeile; die berechnete Summe steht nie auf dem Bon.
  if (order.manual_total !== null) {
    const difference = order.total_cents - order.manual_total.computed_total_cents;
    const label = difference > 0 ? 'Aufpreis (von Hand)' : 'Nachlass (von Hand)';
    const amount = `${difference > 0 ? '+' : '-'}${euros(Math.abs(difference))}`;
    lines.push(normal(spread(label, amount, WIDTH.normal)));
  }
  lines.push(big(spread('GESAMT', euros(order.total_cents), WIDTH.wide_tall)));
  // Der frühere Betrag, damit Fahrer und Kasse sehen, dass sich die Summe geändert hat (Bon-Muster Nr. 7).
  if (previous !== null && previous.total_cents !== order.total_cents) {
    lines.push(normal(spread('vorher', euros(previous.total_cents), WIDTH.normal)));
  }
  return lines;
}

function customerLines(order: OrderDetail): ReceiptLine[] {
  const lines: ReceiptLine[] = [];
  if (order.delivery !== null) {
    const zone = `Zone ${shown(order.delivery.zone_name)}`.toLocaleUpperCase('de-DE');
    for (const text of hanging('', zone, WIDTH.wide_tall)) lines.push(big(text));
  }
  const customer = order.customer;
  if (customer !== null) {
    if (customer.contact_name !== null) {
      for (const text of hanging('', shown(customer.contact_name)))
        lines.push(textLine(text, 'normal', true));
    }
    const address = customer.address;
    if (address !== null) {
      const street = joinPresent([address.street, address.house_number], ' ');
      const streetLine = joinPresent([street, address.floor], ', ');
      const placeLine = joinPresent([address.postal_code, address.city_district], ' ');
      for (const part of [streetLine, placeLine]) {
        for (const text of hanging('', part)) lines.push(normal(text));
      }
    }
    if (order.delivery_address_pending) lines.push(big('ADRESSE NACHTRAGEN'));
    if (customer.contact_phone !== null) {
      for (const text of hanging('', `Tel. ${shown(customer.contact_phone)}`))
        lines.push(normal(text));
    }
    if (customer.note !== null) {
      for (const text of hanging('Notiz: ', shown(customer.note))) lines.push(normal(text));
    }
  }
  return lines.length === 0 ? [] : [{ kind: 'rule', char: '-' }, ...lines];
}

function footer(restaurant: TenantProfile): ReceiptLine[] {
  const lines: ReceiptLine[] = [{ kind: 'rule', char: '=' }];
  for (const text of hanging('', shown(restaurant.name))) {
    lines.push(textLine(center(text, WIDTH.normal), 'normal', true));
  }
  const place = joinPresent([restaurant.postal_code, restaurant.city], ' ');
  const address = joinPresent([restaurant.street_line, place], ' · ');
  const phone = restaurant.phone === null ? '' : `Tel. ${shown(restaurant.phone)}`;
  for (const part of [address, phone]) {
    for (const text of hanging('', part)) lines.push(normal(center(text, WIDTH.normal)));
  }
  lines.push({ kind: 'cut' });
  return lines;
}

function textLine(text: string, size: ReceiptTextSize, bold = false, invert = false): ReceiptLine {
  return { kind: 'text', text, size, bold, invert };
}

function normal(text: string): ReceiptLine {
  return textLine(text, 'normal');
}

function big(text: string): ReceiptLine {
  return textLine(text, 'wide_tall', true);
}

// Weiss auf schwarz ueber die volle doppelte Breite, damit der Hinweis auffaellt; die Auffuellung rechts haelt den
// Balken breit.
function bar(text: string): ReceiptLine {
  return textLine(center(text, WIDTH.wide_tall).padEnd(WIDTH.wide_tall), 'wide_tall', true, true);
}

function center(text: string, width: number): string {
  return ' '.repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text;
}

// Links der Text, rechtsbuendig der Wert, dazwischen mindestens ein Leerzeichen.
function spread(left: string, right: string, width: number): string {
  return `${left.padEnd(width - right.length - 1)} ${right}`;
}

// Text mit Betrag rechts: der Betrag steht in der ersten Zeile, der Rest des Textes bricht unter dem Text um.
function withAmount(prefix: string, body: string, amount: string): string[] {
  const [first = '', ...rest] = hanging(prefix, body, WIDTH.normal, amount.length + AMOUNT_GAP);
  return [spread(first, amount, WIDTH.normal), ...rest];
}

// Haengender Einzug: die erste Zeile beginnt mit `prefix`, Folgezeilen stehen unter dem Text dahinter. Jeder
// Zeilenumbruch im Text beginnt eine neue Zeile; leere Zeilen fallen weg.
// Freitexte und Namen werden vor dem Messen fuer den Drucker umgeschrieben (E6), sonst stimmen Breite und
// Auffuellung nicht mehr. Erst nach dem Teilen in Absaetze: die Umschreibung entfernt Zeilenumbrueche.
function hanging(rawPrefix: string, body: string, width = WIDTH.normal, reserve = 0): string[] {
  const prefix = toPrintableText(rawPrefix);
  const indent = ' '.repeat(prefix.length);
  const lines: string[] = [];
  for (const paragraph of body.split(/\r?\n/)) {
    const firstWidth = lines.length === 0 ? width - prefix.length - reserve : width - indent.length;
    for (const piece of wrapWords(toPrintableText(paragraph), firstWidth, width - indent.length)) {
      lines.push(`${lines.length === 0 ? prefix : indent}${piece}`);
    }
  }
  return lines;
}

// Umbruch an Wortgrenzen; ein Wort laenger als die Zeile wird hart an der Zeilenbreite getrennt.
function wrapWords(text: string, firstWidth: number, restWidth: number): string[] {
  const lines: string[] = [];
  const limit = (): number => Math.max(1, lines.length === 0 ? firstWidth : restWidth);
  let current = '';
  for (const word of text.split(/\s+/).filter((part) => part !== '')) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (candidate.length <= limit()) {
      current = candidate;
      continue;
    }
    if (current !== '') lines.push(current);
    let rest = word;
    for (let size = limit(); rest.length > size; size = limit()) {
      lines.push(rest.slice(0, size));
      rest = rest.slice(size);
    }
    current = rest;
  }
  if (current !== '') lines.push(current);
  return lines;
}

// Fehlende und leere Teile fallen weg; ein Teil, von dem nach der Umschreibung nichts bleibt, steht als Platzhalter da.
function joinPresent(parts: readonly (string | null)[], separator: string): string {
  return parts
    .filter((part): part is string => part !== null && part !== '')
    .map(shown)
    .join(separator);
}

// Ein eingegebener Wert, von dem nach der Umschreibung (E6) nichts Druckbares bleibt (nur Emojis, fremde Steuer- oder
// Formatzeichen), verschwindet nicht still: die Kueche soll sehen, dass dort etwas stand. Ein leerer Wert bleibt leer.
function shown(value: string): string {
  if (value.trim() === '') return value;
  return toPrintableText(value).trim() === '' ? UNPRINTABLE : value;
}

// Betrag ohne Vorzeichen in deutscher Schreibweise: 125000 → „1.250,00 €“. Ganzzahlig gerechnet, nie ueber
// Gleitkomma; ein normales Leerzeichen vor dem Euro-Zeichen, weil der Drucker kein geschuetztes kennt.
// Nur fuer nicht negative Betraege; ein Vorzeichen setzt der Aufrufer selbst (Aufpreis/Nachlass).
function euros(cents: Cents): string {
  if (cents < 0) throw new Error('euros: negative amount');
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${whole},${String(cents % 100).padStart(2, '0')} €`;
}

// „Nachdruck 20:05 · Erstdruck 19:43“ in der Zeitzone des Restaurants; ohne bestaetigten Erstdruck nur die Zeit des
// Nachdrucks.
function reprintTimes(reprint: ReprintTimes, timezone: string): string {
  const reprinted = `Nachdruck ${clockIn(new Date(reprint.reprinted_at), timezone)}`;
  if (reprint.first_printed_at === null) return reprinted;
  return `${reprinted} · Erstdruck ${clockIn(new Date(reprint.first_printed_at), timezone)}`;
}

// Kalenderdatum in der Zeitzone des Restaurants, z. B. „Mi 11.11.2026“. Tagesgrenze 00:00, nicht die des
// Geschaeftstags: auf den Bon gehoert der Kalendertag.
function dateIn(instant: Date, timezone: string): string {
  const date = businessDateFor(instant, timezone, '00:00');
  const [year, month, day] = date.split('-');
  const weekday = WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${weekday ?? ''} ${day ?? ''}.${month ?? ''}.${year ?? ''}`;
}
