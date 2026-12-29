import type {
  Allergen,
  ClosureKind,
  MenuImportCounts,
  OwnerLogActor,
  OwnerLogChange,
  OwnerLogOrderRef,
  OrderType,
  TaxRate,
  UserRole,
} from '@fluvo/schemas';
import { formatBusinessDay, formatCents, ORDER_TYPE_LABEL } from '../orders/format';
import { REASON_LABEL } from '../orders/reason-labels';
import { ENDED_WITHOUT_HANDOVER_LABEL, STATUS_LABEL } from '../orders/status-labels';
import { HISTORY_ACTOR_LABEL } from '../today/history-labels';
import {
  businessDayLogText,
  isBusinessDayChange,
  type BusinessDayChange,
} from './business-day-log-text';
import { DEVICE_KIND_LABEL } from './device-text';
import { ALLERGENS, TAX_RATES } from './legal-text';
import { listText } from './menu-text';

// Lesbare Sätze des Protokolls (Prototyp inhaber-protokoll) aus den Werten des Servers, an einer Stelle für die Seite
// und die Übersicht. Hier wird nur formuliert, nichts gerechnet oder entschieden (Regel 5). Fehlt ein Name, weil es
// die Zeile nicht mehr gibt, steht die Art da („Ein Artikel“). Eine Bestellung steht nur mit ihrer Nummer da, der
// Grund mit dem Wort der Annahme; nie Kundendaten, nie ein Betrag.

const GONE = {
  category: 'Eine Kategorie',
  order: 'Eine Bestellung',
  // Nach „von“: „Gesamtpreis einer Bestellung von Hand gesetzt“.
  orderOf: 'einer Bestellung',
  item: 'Ein Artikel',
  ingredient: 'eine Zutat',
  option: 'Ein Extra',
  // Nach „bei“: „Ein Extra bei einem Artikel entfernt“.
  itemAfterAt: 'einem Artikel',
  zone: 'Eine Zone',
  person: 'Eine Person',
  offer: 'Ein Angebot',
} as const;

const CLOSURE_AS: Readonly<Record<ClosureKind, string>> = {
  urlaub: 'als Urlaub',
  feiertag: 'als Feiertag',
  ruhetag: 'als geschlossen',
  sonderzeit: 'mit anderen Zeiten',
};

const CLOSURE_NOUN: Readonly<Record<ClosureKind, string>> = {
  urlaub: 'Urlaub',
  feiertag: 'Feiertag',
  ruhetag: 'Geschlossen',
  sonderzeit: 'Andere Zeiten',
};

// 0 = Sonntag wie im Schema; der 4. Januar 2026 ist ein Sonntag.
const WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'long', timeZone: 'UTC' });
function weekdayName(weekday: number): string {
  return WEEKDAY.format(new Date(Date.UTC(2026, 0, 4 + weekday)));
}

function allergenLabel(id: Allergen): string {
  return ALLERGENS.find((a) => a.id === id)?.label ?? id;
}

function taxLabel(rate: TaxRate): string {
  return TAX_RATES.find((r) => r.id === rate)?.label ?? rate;
}

function cents(value: number | null): string {
  return value === null ? 'ohne Angabe' : formatCents(value);
}

function insteadOf<T>(
  label: string,
  from: T,
  to: T,
  show: (value: T) => string,
): readonly string[] {
  return from === to ? [] : [`${label} ${show(to)} statt ${show(from)}`];
}

// Wie im Prototyp: „Lieferzeit 60 statt 45 Min“; ein fehlender Wert heißt „ohne Angabe“.
function deliveryTimeText(from: number | null, to: number | null): readonly string[] {
  if (from === to) return [];
  if (from === null || to === null) {
    const show = (value: number | null) => (value === null ? 'ohne Angabe' : `${value} Min`);
    return [`Lieferzeit ${show(to)} statt ${show(from)}`];
  }
  return [`Lieferzeit ${to} statt ${from} Min`];
}

function daysText(from: string, to: string): string {
  return from === to
    ? formatBusinessDay(from)
    : `${formatBusinessDay(from)} bis ${formatBusinessDay(to)}`;
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// „Extra Käse bei Pizza Salami“; fehlt ein Name, steht die Art da. `inner`: mitten im Satz, klein.
function extraAt(option: string | null, item: string | null, inner = false): string {
  const extra =
    option === null ? (inner ? GONE.option.toLowerCase() : GONE.option) : `Extra ${option}`;
  return `${extra} bei ${item ?? GONE.itemAfterAt}`;
}

// „Wahlgruppe Nudelsorte bei Pasta“ (ADR 0055); fehlt ein Name, steht die Art da.
function groupAt(group: string | null, item: string | null): string {
  return `${group === null ? 'Eine Wahlgruppe' : `Wahlgruppe ${group}`} bei ${item ?? GONE.itemAfterAt}`;
}

// „Option Penne in Nudelsorte bei Pasta“.
function choiceAt(choice: string | null, group: string | null, item: string | null): string {
  const what = choice === null ? 'Eine Option' : `Option ${choice}`;
  return `${what} in ${group ?? 'einer Wahlgruppe'} bei ${item ?? GONE.itemAfterAt}`;
}

// „Größe Party bei Pizza“; fehlt ein Name, steht die Art da. Der Name ist der heutige (ADR 0052).
function sizeAt(size: string | null, category: string | null): string {
  return `${size === null ? 'Eine Größe' : `Größe ${size}`} bei ${category ?? 'einer Kategorie'}`;
}

function orderName(order: OwnerLogOrderRef): string {
  return order.number === null ? GONE.order : `Bestellung ${order.number}`;
}

// „Notiz von Bestellung 0412“, ohne lesbare Nummer „Notiz einer Bestellung“.
function ofOrder(order: OwnerLogOrderRef): string {
  return order.number === null ? GONE.orderOf : `von Bestellung ${order.number}`;
}

// Mitten im Satz.
function orderNameInside(order: OwnerLogOrderRef): string {
  return order.number === null ? 'eine Bestellung' : orderName(order);
}

// Was ein Speisekarten-Import angelegt hat (ADR 0057), in Einzahl oder Mehrzahl; was er nicht anlegte, fehlt.
const IMPORTED_PARTS: readonly (readonly [keyof MenuImportCounts, string, string])[] = [
  ['categories', 'Kategorie', 'Kategorien'],
  ['sizes', 'Größe', 'Größen'],
  ['items', 'Gericht', 'Gerichte'],
  ['ingredients', 'Zutat', 'Zutaten'],
  ['extras', 'Extra', 'Extras'],
  ['choice_groups', 'Wahlgruppe', 'Wahlgruppen'],
  ['choices', 'Auswahl', 'Auswahlen'],
];

function importedCounts(counts: MenuImportCounts): string {
  return IMPORTED_PARTS.filter(([key]) => counts[key] > 0)
    .map(([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`)
    .join(', ');
}

// „3 Gerichte“, „1 Ausnahme“.
function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

// Montag zuerst, wie die Woche im Restaurant; alle sieben heißen „täglich“, ein einzelner „nur montags“.
function offerDaysText(weekdays: readonly number[]): string {
  if (weekdays.length === 7) return 'täglich';
  // Ein Angebot nur für Feiertage hat keinen Wochentag; das steht als Wort da, nicht als leere Aufzählung.
  if (weekdays.length === 0) return 'keine Wochentage mehr';
  const names = [...weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(weekdayName);
  const [only] = names;
  if (names.length === 1 && only !== undefined) return `nur ${only.toLowerCase()}s`;
  return `Tage ${listText(names)}`;
}

// „für Lieferung und Abholung“; alle drei heißen „für alle Bestellarten“.
function offerOrderTypesText(types: readonly OrderType[]): string {
  if (types.length === Object.keys(ORDER_TYPE_LABEL).length) return 'für alle Bestellarten';
  return `für ${listText(types.map((type) => ORDER_TYPE_LABEL[type]))}`;
}

type OfferUpdated = Extract<OwnerLogChange, { readonly type: 'menu_offer.updated' }>;

// Knapp zusammengefasst; Gerichte nur als Anzahl, nie mit Namen.
function offerChanges(change: OfferUpdated): readonly string[] {
  return [
    ...(change.name_changed ? ['umbenannt'] : []),
    ...(change.price === undefined
      ? []
      : [`Preis ${formatCents(change.price.from_cents)} → ${formatCents(change.price.to_cents)}`]),
    ...(change.weekdays === undefined ? [] : [offerDaysText(change.weekdays.to)]),
    ...(change.holidays === undefined
      ? []
      : [change.holidays.to ? 'an Feiertagen' : 'nicht mehr an Feiertagen']),
    ...(change.order_types === undefined ? [] : [offerOrderTypesText(change.order_types.to)]),
    ...(change.dishes_added === 0
      ? []
      : [`${counted(change.dishes_added, 'Gericht', 'Gerichte')} hinzugefügt`]),
    ...(change.dishes_removed === 0
      ? []
      : [`${counted(change.dishes_removed, 'Gericht', 'Gerichte')} entfernt`]),
    ...(change.dishes_resized === 0
      ? []
      : [`Größen bei ${counted(change.dishes_resized, 'Gericht', 'Gerichten')} geändert`]),
    ...(change.exceptions_added === 0
      ? []
      : [`${counted(change.exceptions_added, 'Ausnahme', 'Ausnahmen')} hinzugefügt`]),
    ...(change.exceptions_removed === 0
      ? []
      : [`${counted(change.exceptions_removed, 'Ausnahme', 'Ausnahmen')} zurückgenommen`]),
    ...(change.components_changed === true ? ['Bestandteile geändert'] : []),
  ];
}

type OfferChange = Extract<OwnerLogChange, { readonly type: `menu_offer.${string}` }>;

// Die Zeilen zu einem Tagespreis-Angebot (ADR 0065); der Name ist der heutige.
function offerLogText(change: OfferChange): string {
  const offer = change.offer === null ? GONE.offer : `Angebot ${change.offer}`;
  switch (change.type) {
    case 'menu_offer.created':
      return `${offer} angelegt: ${formatCents(change.price_cents)}`;
    case 'menu_offer.updated': {
      const parts = offerChanges(change);
      return parts.length === 0 ? `${offer} geändert` : `${offer} geändert: ${parts.join(', ')}`;
    }
    case 'menu_offer.active_changed':
      return `${offer} ${change.active ? 'eingeschaltet' : 'ausgeschaltet'}`;
    case 'menu_offer.archived':
      return `${offer} entfernt`;
  }
}

type RetentionChange = Extract<OwnerLogChange, { readonly type: 'tenant.retention_changed' }>;

// Eine geaenderte Loeschfrist (ADR 0066): je geaenderter Frist neue und alte Monate; eine unveraenderte fehlt.
function retentionLogText(change: RetentionChange): string {
  const months = (label: string, value: RetentionChange['customer_entry_months']): string[] =>
    value === null ? [] : [`${label} ${value.to} statt ${value.from} Monate`];
  const parts = [
    ...months('Kundeneintrag', change.customer_entry_months),
    ...months('Kundendaten in Bestellungen', change.order_customer_data_months),
  ];
  return `Löschfrist geändert: ${parts.join(', ')}`;
}

type ContactChange = Extract<OwnerLogChange, { readonly type: 'tenant.contact_changed' }>;

// Adresse und Telefon auf dem Bon: nur was davon, nie der Wert.
function contactLogText(change: ContactChange): string {
  const parts = [
    ...(change.fields.some((field) => field !== 'phone') ? ['Adresse'] : []),
    ...(change.fields.includes('phone') ? ['Telefon'] : []),
  ];
  return `${listText(parts)} des Restaurants geändert`;
}

type SettingChange = Extract<
  OwnerLogChange,
  {
    readonly type: 'tenant.retention_changed' | 'tenant.contact_changed' | 'voice_intake.switched';
  }
>;

function isSettingChange(change: OwnerLogChange): change is SettingChange {
  return (
    change.type === 'tenant.retention_changed' ||
    change.type === 'tenant.contact_changed' ||
    change.type === 'voice_intake.switched'
  );
}

// Einstellungen des Restaurants ausserhalb von Karte und Zeiten: Loeschfrist, Adresse und Telefon, Schalter der
// KI-Annahme.
function settingLogText(change: SettingChange): string {
  switch (change.type) {
    case 'tenant.retention_changed':
      return retentionLogText(change);
    case 'tenant.contact_changed':
      return contactLogText(change);
    case 'voice_intake.switched':
      return change.to ? 'KI-Annahme eingeschaltet' : 'KI-Annahme ausgeschaltet';
  }
}

function isOfferChange(change: OwnerLogChange): change is OfferChange {
  return change.type.startsWith('menu_offer.');
}

// Die Kombis einer Fassung mit ihrem heutigen Namen, jeder Name einmal; ein nicht mehr lesbarer zählt nur mit. Leer
// ohne Kombi.
function combosSuffix(combos: readonly (string | null)[]): string {
  const [only] = combos;
  if (only === undefined) return '';
  if (combos.length === 1) return only === null ? ', mit einer Kombi' : `, mit Kombi ${only}`;
  const names = [...new Set(combos.flatMap((name) => (name === null ? [] : [name])))];
  return `, mit ${combos.length} Kombis${names.length === 0 ? '' : ` (${listText(names)})`}`;
}

// Die Zeilen zu einer Bestellung: nur ihre Nummer, nie Kundendaten.
function orderLogText(
  change: Extract<OwnerLogChange, { readonly order: OwnerLogOrderRef }>,
): string {
  switch (change.type) {
    case 'order.cancelled':
      return `${orderName(change.order)} storniert: ${REASON_LABEL[change.reason]}`;
    case 'order.ended_unpaid':
      // „Sonstiges“ sagt als Wort nichts; dann wie im Verlauf der allgemeine Stand.
      return `${orderName(change.order)}: ${
        change.reason === 'sonstiges' ? ENDED_WITHOUT_HANDOVER_LABEL : REASON_LABEL[change.reason]
      }`;
    case 'order.amended': {
      const amended = `${orderName(change.order)} geändert (Fassung ${change.revision})`;
      const cleared = change.manual_total_cleared ? ', Gesamtpreis von Hand entfallen' : '';
      return `${amended}${cleared}${combosSuffix(change.combos)}`;
    }
    case 'order.created': {
      const created = change.manual_total
        ? `Gesamtpreis ${ofOrder(change.order)} von Hand gesetzt`
        : `${orderName(change.order)} angelegt`;
      return `${created}${combosSuffix(change.combos)}`;
    }
    // Ab hier Schritte, die nur vom Betreiber im Protokoll stehen. Was er dabei eintrug, sagt die Zeile nicht.
    case 'order.acknowledged':
      return `${orderName(change.order)} quittiert`;
    case 'order.delivered':
      return `${orderName(change.order)}: ${STATUS_LABEL.delivered}`;
    case 'order.handed_over':
      return `${orderName(change.order)}: ${STATUS_LABEL.handed_over}`;
    case 'order.note_changed':
      return `Notiz ${ofOrder(change.order)} geändert`;
    case 'order.time_changed':
      return `Zeit ${ofOrder(change.order)} geändert`;
    case 'order.delivery_address_completed':
      return `Adresse ${ofOrder(change.order)} nachgetragen`;
    case 'order.reprint_decision':
      return `Frage nach einem neuen Bon beantwortet: ${orderNameInside(change.order)}`;
    case 'order.reprinted':
      return `Bon ${ofOrder(change.order)} nachgedruckt`;
    case 'order.changed_bon_requested':
      return `Geänderten Bon ${ofOrder(change.order)} angefordert`;
    case 'consent.recorded':
      return `Frage „Adresse merken?“ beantwortet: ${orderNameInside(change.order)}`;
    case 'order.incomplete_reviewed':
      return change.order.number === null
        ? 'Eine unvollständige Bestellung als gesehen markiert'
        : `Unvollständige Bestellung ${change.order.number} als gesehen markiert`;
  }
}

type OperatorAccessChange = Extract<OwnerLogChange, { readonly type: `operator.${string}` }>;

function isOperatorAccessChange(change: OwnerLogChange): change is OperatorAccessChange {
  return change.type.startsWith('operator.');
}

// Beginn und Ende eines Betreiber-Zugriffs (ADR 0075 Punkt 4): Die Zeile nennt nur das; wer zugriff, steht als
// „Betreiber“ daneben (`ownerLogWho`).
function operatorAccessText(change: OperatorAccessChange): string {
  switch (change.type) {
    case 'operator.entered':
      return 'Zugriff auf den Betrieb begonnen';
    case 'operator.left':
      return 'Zugriff auf den Betrieb beendet';
  }
}

// Alles, was an Bestellungen, Karte, Zeiten, Zonen, Personen und Geräten geändert wurde.
function changeLogText(
  change: Exclude<OwnerLogChange, OperatorAccessChange | BusinessDayChange>,
): string {
  if ('order' in change) return orderLogText(change);
  if (isOfferChange(change)) return offerLogText(change);
  if (isSettingChange(change)) return settingLogText(change);
  switch (change.type) {
    case 'menu_item.created':
      return `${change.item ?? GONE.item} neu auf der Karte`;
    case 'menu_item.archived':
      return `${change.item ?? GONE.item} von der Karte genommen`;
    case 'menu_item.restored':
      return `${change.item ?? GONE.item} wieder auf die Karte genommen`;
    case 'menu_item.availability_changed':
      return change.available
        ? `${change.item ?? GONE.item} wieder verfügbar`
        : `${change.item ?? GONE.item} auf „momentan aus“ gestellt`;
    case 'menu_item.price_changed': {
      const size = change.variant === null ? '' : ` (${change.variant})`;
      const at = `Preis von ${change.item ?? GONE.item.toLowerCase()}${size}`;
      // `null`: In dieser Größe gab es vorher keinen Preis (ADR 0054).
      return change.from_cents === null
        ? `${at} gesetzt: ${formatCents(change.to_cents)}`
        : `${at} geändert: ${formatCents(change.from_cents)} auf ${formatCents(change.to_cents)}`;
    }
    case 'menu_item.price_removed': {
      const size = change.variant === null ? '' : ` (${change.variant})`;
      return `Preis von ${change.item ?? GONE.item.toLowerCase()}${size} entfernt, in dieser Größe nicht mehr bestellbar`;
    }
    case 'menu_category_size.created':
    case 'menu_category_size.renamed':
    case 'menu_category_size.archived': {
      const verb = {
        'menu_category_size.created': 'angelegt',
        'menu_category_size.renamed': 'umbenannt',
        'menu_category_size.archived': 'entfernt',
      }[change.type];
      return `${sizeAt(change.size, change.category)} ${verb}`;
    }
    case 'menu_category_size.moved':
      return `${sizeAt(change.size, change.category)} von Platz ${change.from_position + 1} auf Platz ${change.to_position + 1} verschoben`;
    case 'menu_item.allergens_changed': {
      const parts = [
        ...(change.added.length === 0
          ? []
          : [`${listText(change.added.map(allergenLabel))} ergänzt`]),
        ...(change.removed.length === 0
          ? []
          : [`${listText(change.removed.map(allergenLabel))} entfernt`]),
      ];
      return `Allergene von ${change.item ?? GONE.item.toLowerCase()} geändert: ${parts.join(', ')}`;
    }
    case 'menu_item.tax_rate_changed':
      return `Steuersatz von ${change.item ?? GONE.item.toLowerCase()} geändert: ${taxLabel(change.from)} auf ${taxLabel(change.to)}`;
    case 'menu_item.details_changed': {
      const parts = [
        ...(change.name_changed ? ['Name'] : []),
        ...(change.item_number_changed ? ['Nummer'] : []),
        ...(change.category_changed ? ['Kategorie'] : []),
      ];
      const what = parts.length === 0 ? '' : `: ${listText(parts)}`;
      // Beim Wechsel der Kategorie weggefallene Preise (ADR 0054 Nachtrag), mit dem heutigen Namen der Größe.
      const dropped =
        change.dropped_sizes === undefined
          ? ''
          : `; Preis für ${listText(change.dropped_sizes.map((size) => size ?? 'eine Größe'))} entfernt`;
      return `Angaben von ${change.item ?? GONE.item.toLowerCase()} geändert${what}${dropped}`;
    }
    case 'menu_ingredient.created':
      return `Zutat ${change.ingredient ?? GONE.ingredient} bei ${change.item ?? GONE.item.toLowerCase()} angelegt`;
    case 'menu_ingredient.updated': {
      const parts = [
        ...(change.name_changed ? ['umbenannt'] : []),
        ...(change.credit_from_cents === change.credit_to_cents
          ? []
          : [
              `Ausgleich ${formatCents(change.credit_from_cents)} auf ${formatCents(change.credit_to_cents)}`,
            ]),
      ];
      const what = parts.length === 0 ? '' : `: ${parts.join(', ')}`;
      return `Zutat ${change.ingredient ?? GONE.ingredient} bei ${change.item ?? GONE.item.toLowerCase()} geändert${what}`;
    }
    case 'menu_ingredient.archived':
      return `Zutat ${change.ingredient ?? GONE.ingredient} bei ${change.item ?? GONE.item.toLowerCase()} entfernt`;
    case 'menu_option.created': {
      const prices = change.surcharges.map((s) =>
        s.variant === null || change.surcharges.length === 1
          ? formatCents(s.surcharge_cents)
          : `${s.variant} ${formatCents(s.surcharge_cents)}`,
      );
      return `${extraAt(change.option, change.item)} angelegt: ${prices.join(', ')}`;
    }
    case 'menu_option.price_changed': {
      const size = change.variant === null ? '' : ` (${change.variant})`;
      const at = `Aufpreis von ${extraAt(change.option, change.item, true)}${size}`;
      return change.from_cents === null
        ? `${at} gesetzt: ${formatCents(change.to_cents)}`
        : `${at} geändert: ${formatCents(change.from_cents)} auf ${formatCents(change.to_cents)}`;
    }
    case 'menu_option.archived':
      return `${extraAt(change.option, change.item)} entfernt`;
    case 'menu_option.restored':
      return `${extraAt(change.option, change.item)} wiederhergestellt`;
    case 'menu_choice_group.created': {
      const choices = change.choices.map(
        (c) => `${c.choice ?? 'eine Option'} ${formatCents(c.surcharge_cents)}`,
      );
      const how =
        change.from_item === undefined
          ? 'angelegt'
          : `übernommen von ${change.from_item ?? GONE.itemAfterAt}`;
      return `${groupAt(change.group, change.item)} ${how}: ${choices.join(', ')}`;
    }
    case 'menu_choice_group.renamed':
      return `${groupAt(change.group, change.item)} umbenannt`;
    case 'menu_choice_group.archived':
      return `${groupAt(change.group, change.item)} entfernt`;
    case 'menu_choice.created':
      return `${choiceAt(change.choice, change.group, change.item)} angelegt: ${formatCents(change.surcharge_cents)}`;
    case 'menu_choice.updated': {
      const parts = [
        ...(change.name_changed ? ['umbenannt'] : []),
        ...(change.surcharge_from_cents === change.surcharge_to_cents
          ? []
          : [
              `Aufpreis ${formatCents(change.surcharge_from_cents)} auf ${formatCents(change.surcharge_to_cents)}`,
            ]),
      ];
      const what = parts.length === 0 ? '' : `: ${parts.join(', ')}`;
      return `${choiceAt(change.choice, change.group, change.item)} geändert${what}`;
    }
    case 'menu_choice.archived':
      return `${choiceAt(change.choice, change.group, change.item)} entfernt`;
    case 'menu_category.created':
      return change.category === null
        ? `${GONE.category} angelegt`
        : `Kategorie ${change.category} angelegt`;
    // Der Name ist der heutige (ADR 0052): Ein „umbenannt in …“ wäre bei mehreren Umbenennungen für die älteren falsch.
    case 'menu_category.renamed':
      return change.category === null
        ? `${GONE.category} umbenannt`
        : `Kategorie ${change.category} umbenannt`;
    case 'menu_category.moved': {
      const what = change.category === null ? GONE.category : `Kategorie ${change.category}`;
      // Gespeichert ab 0, gesagt ab 1.
      return `${what} von Platz ${change.from_position + 1} auf Platz ${change.to_position + 1} verschoben`;
    }
    case 'menu_category.archived':
      return change.category === null
        ? `${GONE.category} entfernt`
        : `Kategorie ${change.category} entfernt`;
    case 'delivery_zone.created':
      return `${change.zone ?? GONE.zone} angelegt`;
    case 'delivery_zone.archived':
      return `${change.zone ?? GONE.zone} entfernt`;
    case 'delivery_zone.updated': {
      const parts = [
        ...(change.name_changed ? ['umbenannt'] : []),
        ...(change.postal_code_to === undefined
          ? []
          : [
              change.postal_code_from === null || change.postal_code_from === undefined
                ? `PLZ ${change.postal_code_to} eingetragen`
                : `PLZ ${change.postal_code_to} statt ${change.postal_code_from}`,
            ]),
        ...deliveryTimeText(change.delivery_time_from, change.delivery_time_to),
        ...insteadOf(
          'Liefergebühr',
          change.delivery_fee_from_cents,
          change.delivery_fee_to_cents,
          cents,
        ),
        ...insteadOf(
          'Mindestbestellwert',
          change.min_order_from_cents,
          change.min_order_to_cents,
          cents,
        ),
      ];
      return `${change.zone ?? GONE.zone}: ${parts.length === 0 ? 'geändert' : parts.join(', ')}`;
    }
    case 'delivery_zone.area_added':
    case 'delivery_zone.area_removed': {
      const place =
        change.district === null ? change.postal_code : `${change.postal_code} ${change.district}`;
      const zone = change.zone ?? GONE.zone.toLowerCase();
      return change.type === 'delivery_zone.area_added'
        ? `${place} zu ${zone} hinzugefügt`
        : `${place} aus ${zone} entfernt`;
    }
    case 'pickup_time.changed':
      return `Abholzeit ${change.to_minutes} statt ${change.from_minutes} Min`;
    case 'opening_hours.changed': {
      const times =
        change.windows.length === 0
          ? 'geschlossen'
          : listText(change.windows.map((w) => `${w.open}–${w.close}`));
      return `Öffnungszeiten ${weekdayName(change.weekday)}: ${times}`;
    }
    case 'closure.added': {
      const days = daysText(change.date_from, change.date_to);
      const times =
        change.special_open === null || change.special_close === null
          ? ''
          : ` (${change.special_open}–${change.special_close})`;
      return `${days} ${CLOSURE_AS[change.kind]}${times} eingetragen`;
    }
    case 'closure.removed':
      return `${CLOSURE_NOUN[change.kind]} ${daysText(change.date_from, change.date_to)} entfernt`;
    case 'staff.created':
      return `${change.person ?? GONE.person} angelegt`;
    case 'staff.pin_set':
      return `PIN von ${change.person ?? GONE.person.toLowerCase()} neu gesetzt`;
    case 'staff.deactivated':
      return `${change.person ?? GONE.person} deaktiviert`;
    case 'device.registered':
    case 'device.revoked': {
      const kind = change.kind === null ? 'Gerät' : DEVICE_KIND_LABEL[change.kind];
      const device = change.device === null ? kind : `${kind} „${change.device}“`;
      return `${capitalized(device)} ${change.type === 'device.registered' ? 'eingerichtet' : 'gesperrt'}`;
    }
    case 'menu_item.price_size_assigned': {
      const size = change.size === null ? 'eine Größe' : `Größe ${change.size}`;
      return `Einheitspreis von ${change.item ?? GONE.itemAfterAt} gilt jetzt für ${size}`;
    }
    case 'menu.imported':
      return `Speisekarte importiert: ${importedCounts(change)}`;
    case 'offer_holiday.added':
    case 'offer_holiday.removed': {
      const label = change.label === null ? '' : ` (${change.label})`;
      const day = daysText(change.holiday_date, change.holiday_date);
      return `Feiertag ${day}${label} ${change.type === 'offer_holiday.added' ? 'eingetragen' : 'entfernt'}`;
    }
  }
}

// Die Zeile einer Änderung, eines Tagesabschlusses oder, wenn der Betreiber im Betrieb war, von Beginn und Ende seines
// Zugriffs.
export function ownerLogText(change: OwnerLogChange): string {
  if (isOperatorAccessChange(change)) return operatorAccessText(change);
  if (isBusinessDayChange(change)) return businessDayLogText(change);
  return changeLogText(change);
}

// Die Bestellung, die eine Zeile öffnet; `null` für eine Zeile ohne Bestellung. Eine unvollständig gespeicherte
// Bestellung lässt sich nicht anzeigen (Q84), deshalb öffnet ihr „Gesehen“ nichts.
export function ownerLogOrderId(change: OwnerLogChange): string | null {
  if (change.type === 'order.incomplete_reviewed') return null;
  return 'order' in change ? change.order.id : null;
}

// Schlüssel der Zeile einer Bestellung (Protokoll und Übersicht), für den Fokus beim Zurückkommen.
export function orderFocusKey(orderId: string): string {
  return `order-${orderId}`;
}

// Wer geändert hat: die Person mit Namen, sonst die Art.
export function ownerLogWho(actor: OwnerLogActor): string {
  switch (actor.kind) {
    case 'staff':
      return actor.name ?? 'Person';
    case 'device':
      return 'Gerät';
    case 'system':
      return 'flovu';
    case 'voice':
      return 'KI';
    case 'website':
      return 'Website';
    case 'operator':
      return 'Betreiber';
  }
}

export const STAFF_ROLE_LABEL: Readonly<Record<UserRole, string>> = {
  owner: 'Inhaber',
  annahme: 'Annahme',
};

// Wer einen Schritt im Verlauf einer Bestellung getan hat: der Name, wo der Server ihn liefert (nur bei den
// Protokoll-Ereignissen), sonst die Rolle, sonst die Art wie im Verlauf der Annahme. Nie leer, damit ein Vorleser
// nach „durch“ etwas hört.
export function ownerOrderWho(actor: OwnerLogActor): string {
  if (actor.kind !== 'staff') return HISTORY_ACTOR_LABEL[actor.kind];
  return (
    actor.name ?? (actor.role === null ? HISTORY_ACTOR_LABEL.staff : STAFF_ROLE_LABEL[actor.role])
  );
}

// Kalendertag eines Zeitpunkts in der Zeitzone des Restaurants ('YYYY-MM-DD'), zum Gruppieren nach Tag.
export function ownerLogDay(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}
