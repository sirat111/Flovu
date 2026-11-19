import {
  OrderTypeSchema,
  type OrderType,
  type OwnerOffer,
  type OwnerOfferProblem,
} from '@fluvo/schemas';

// Texte der Seite „Angebote“ (Prototyp shared/offers.js): Tage, Bestellarten und Auswahl in Kurzform, dazu die Hinweise
// zu den Arten von „unvollständig“, die der Server meldet. Hier wird nichts gerechnet; ob ein Angebot wirkt, sagt der
// Server (`matched_item_count`, `not_cheaper_items`, `incomplete`).

// Die Woche beginnt für den Inhaber am Montag; gespeichert ist 0 = Sonntag wie bei den Öffnungszeiten.
export const WEEK: readonly {
  readonly day: number;
  readonly short: string;
  readonly long: string;
}[] = [
  { day: 1, short: 'Mo', long: 'Montag' },
  { day: 2, short: 'Di', long: 'Dienstag' },
  { day: 3, short: 'Mi', long: 'Mittwoch' },
  { day: 4, short: 'Do', long: 'Donnerstag' },
  { day: 5, short: 'Fr', long: 'Freitag' },
  { day: 6, short: 'Sa', long: 'Samstag' },
  { day: 0, short: 'So', long: 'Sonntag' },
];

export const TYPE_NAME: Readonly<Record<OrderType, string>> = {
  delivery: 'Lieferung',
  pickup: 'Abholung',
  takeaway: 'Mitnehmen',
};

function weekPosition(day: number): number {
  const at = WEEK.findIndex((entry) => entry.day === day);
  return at === -1 ? WEEK.length : at;
}

// Die Wochentage und, wenn das Angebot an Feiertagen gilt, „Feiertage“ dahinter (ADR 0065, Variante B). An jedem Tag
// sind Feiertage ohnehin dabei. Ohne beides ist das Angebot kaputt; dann steht es als Wort da, nicht als leeres Feld.
export function daysText(weekdays: readonly number[], holidays = false): string {
  const week = weekText(weekdays);
  if (week === null) return holidays ? 'Nur an Feiertagen' : 'Kein Tag';
  return holidays && week !== 'Jeden Tag' ? `${week}, Feiertage` : week;
}

// `null`: kein Wochentag.
function weekText(weekdays: readonly number[]): string | null {
  const days = WEEK.filter((entry) => weekdays.includes(entry.day));
  if (days.length === 0) return null;
  if (days.length === WEEK.length) return 'Jeden Tag';
  const [only] = days;
  if (days.length === 1 && only !== undefined) return only.long;
  return days.map((entry) => entry.short).join(', ');
}

export const NOT_TODAY_TEXT = 'Gilt heute nicht';

// Die Tage einer Karte. Ob das Angebot heute gilt, sagt der Server (`applies_today`, Geschäftstag des Restaurants),
// nicht die Uhr des Geräts. Bei einem ausgeschalteten Angebot sagt schon „aus“, dass es nicht wirkt.
export function daysLine(offer: OwnerOffer): string {
  const days = daysText(offer.weekdays, offer.holidays);
  return offer.active && !offer.applies_today ? `${days} · ${NOT_TODAY_TEXT}` : days;
}

// Zustand der Karte als Wort; der Schalter liest ihn per `aria-describedby` vor. Dass ein eingeschaltetes Angebot heute
// nicht gilt, gehört dazu, sonst erführe es nur, wer die Tage liest.
export function stateWord(offer: OwnerOffer): string {
  if (!offer.active) return 'aus';
  return offer.applies_today ? 'an' : 'an · gilt heute nicht';
}

export function typesText(types: readonly OrderType[]): string {
  const names = OrderTypeSchema.options
    .filter((type) => types.includes(type))
    .map((type) => TYPE_NAME[type]);
  if (names.length === 0) return 'Keine Bestellart';
  if (names.length === OrderTypeSchema.options.length) return 'Alle Bestellarten';
  return names.length === 1 ? `Nur ${names[0] ?? ''}` : names.join(' und ');
}

// Ein Gericht, wie es in einer Aufzählung steht: mit Nummer, sonst mit Namen; dahinter etwa die Größen.
export interface DishLabel {
  readonly number: string | null;
  readonly name: string;
  readonly suffix?: string;
}

const byNumber = (a: string, b: string) => a.localeCompare(b, 'de-DE', { numeric: true });

// „Nr. 10, 21“, Gerichte ohne Nummer mit Namen dahinter.
export function dishList(dishes: readonly DishLabel[]): string {
  const numbered = dishes
    .flatMap((dish) => (dish.number === null ? [] : [{ number: dish.number, dish }]))
    .sort((a, b) => byNumber(a.number, b.number))
    .map(({ number, dish }) => `${number}${dish.suffix ?? ''}`);
  const named = dishes
    .filter((dish) => dish.number === null)
    .sort((a, b) => a.name.localeCompare(b.name, 'de-DE'))
    .map((dish) => `${dish.name}${dish.suffix ?? ''}`);
  return [...(numbered.length === 0 ? [] : [`Nr. ${numbered.join(', ')}`]), ...named].join(', ');
}

type Entry = OwnerOffer['entries'][number];

function dishOf(entry: Entry, suffix?: string): DishLabel {
  return {
    number: entry.item.item_number,
    name: entry.item.name,
    ...(suffix === undefined ? {} : { suffix }),
  };
}

const removed = (ref: { readonly name: string; readonly archived: boolean }) =>
  ref.archived ? `${ref.name} (entfernt)` : ref.name;

// Größen eines Gerichts in der Kurzform: „(klein, groß)“, entfernte getrennt dahinter „(klein; entfernt: groß)“. Ein
// Eintrag ohne Größe heißt jede Größe; dann steht nur, was entfernt ist.
function sizesSuffix(group: readonly Entry[]): string | undefined {
  const sizes = group.flatMap((entry) => (entry.size === null ? [] : [entry.size]));
  const anySize = group.some((entry) => entry.size === null);
  const current = sizes.filter((size) => !size.archived).map((size) => size.name);
  const gone = sizes.filter((size) => size.archived).map((size) => size.name);
  const parts = [
    ...(anySize || current.length === 0 ? [] : [current.join(', ')]),
    ...(gone.length === 0 ? [] : [`entfernt: ${gone.join(', ')}`]),
  ];
  return parts.length === 0 ? undefined : ` (${parts.join('; ')})`;
}

// Je Gericht ein Eintrag, seine Größen zusammen.
function includedDishes(entries: readonly Entry[]): {
  readonly current: DishLabel[];
  readonly gone: DishLabel[];
} {
  const byItem = new Map<string, Entry[]>();
  for (const entry of entries.filter((e) => e.role === 'include')) {
    byItem.set(entry.item.id, [...(byItem.get(entry.item.id) ?? []), entry]);
  }
  const current: DishLabel[] = [];
  const gone: DishLabel[] = [];
  for (const group of byItem.values()) {
    const [first] = group;
    if (first === undefined) continue;
    if (first.item.archived) gone.push(dishOf(first));
    else current.push(dishOf(first, sizesSuffix(group)));
  }
  return { current, gone };
}

function countOf(count: number): string {
  return count === 1 ? '1 Gericht' : `${count} Gerichte`;
}

// Kurzform der Auswahl: „Pizza · 28 cm · außer Nr. 10, 21“ bzw. „4 Gerichte: Nr. 125, 126, 127, 133“.
export function pickText(offer: OwnerOffer): string {
  const { selection } = offer;
  if (selection.mode === 'category') {
    // Eine entfernte Ausnahme trifft ohnehin nichts mehr.
    const excluded = offer.entries
      .filter((entry) => entry.role === 'exclude' && !entry.item.archived)
      .map((entry) => dishOf(entry));
    // Trifft das Angebot laut Server kein Gericht (etwa bei entfernter Kategorie oder Größe), zuerst das: „außer …“
    // läse sich, als wirke es für den Rest.
    const rest =
      offer.matched_item_count === 0
        ? 'kein Gericht'
        : excluded.length > 0
          ? `außer ${dishList(excluded)}`
          : 'alle Gerichte';
    return [
      removed(selection.category),
      ...(selection.size === null ? [] : [removed(selection.size)]),
      rest,
    ].join(' · ');
  }
  const { current, gone } = includedDishes(offer.entries);
  const head =
    current.length === 0 ? 'kein Gericht' : `${countOf(current.length)}: ${dishList(current)}`;
  return gone.length === 0 ? head : `${head} · nicht mehr auf der Karte: ${dishList(gone)}`;
}

// Die Gerichte, für die das Angebot nicht wirkt, wie der Server sie nennt.
export function notCheaperTitle(offer: OwnerOffer): string {
  const dishes = offer.not_cheaper_items.map((item) => ({
    number: item.item_number,
    name: item.name,
  }));
  return `Wirkt für ${dishList(dishes)} nicht`;
}

export function firstWeekPosition(offer: OwnerOffer): number {
  return Math.min(WEEK.length, ...offer.weekdays.map(weekPosition));
}

export interface GapNote {
  readonly title: string;
  readonly detail: string;
}

const NO_DISH = 'Das Angebot wirkt deshalb für kein Gericht.';

// Kein Mangel des Angebots: Es ist in Ordnung, ihm fehlt nur ein kommender Feiertag. Die Liste zeigt es als Hinweis.
export const HOLIDAY_HINT: GapNote = {
  title: 'Kein kommender Feiertag eingetragen',
  detail: 'Das Angebot gilt nur an Feiertagen. Unten einen Feiertag eintragen oder Tage wählen.',
};
const LOCKED_FIX =
  'Kategorie und Größe lassen sich nicht ändern: Angebot entfernen und neu anlegen.';
const ENTRY_FIX = 'Gerichte neu wählen oder das Angebot entfernen.';
const READ_FAILS = 'Annahme und KI rechnen ohne dieses Angebot. Bitte beim Betreiber melden.';

// Angebote, die der Server meldet, aber nicht listen konnte: ein Hinweis, mit Zahl, wenn es mehrere sind.
export function unreadableNote(count: number): GapNote {
  return count === 1
    ? {
        title: 'Ein nicht lesbares Angebot',
        detail: `Seine gespeicherten Werte passen nicht. ${READ_FAILS}`,
      }
    : {
        title: `${count} nicht lesbare Angebote`,
        detail:
          'Ihre gespeicherten Werte passen nicht. Annahme und KI rechnen ohne diese Angebote. Bitte beim Betreiber melden.',
      };
}

// Was die Art für die Wirkung heißt, sagt der Server: Meldet er „nirgends günstiger“, wirkt das Angebot nirgends; sonst
// wirkt es dort, wo es noch Gerichte trifft.
function effectOf(offer: OwnerOffer, problems: ReadonlySet<OwnerOfferProblem>): string {
  if (problems.has('never_cheaper')) return 'Das Angebot wirkt für kein Gericht.';
  return offer.matched_item_count === 0 ? NO_DISH : 'Für die übrigen Gerichte wirkt es.';
}

// Die Hinweise eines Angebots, je Art einer. Sind die Kategorie und ihre Größe entfernt, steht beides in einem Hinweis.
export function gapNotes(problems: readonly OwnerOfferProblem[], offer: OwnerOffer): GapNote[] {
  const set = new Set(problems);
  const effect = effectOf(offer, set);
  const { selection } = offer;
  const both =
    selection.mode === 'category' &&
    selection.category.archived &&
    selection.size?.archived === true
      ? { category: selection.category.name, size: selection.size.name }
      : null;
  const merged = both !== null && set.has('category_archived') && set.has('size_archived');
  return problems.flatMap((problem): GapNote[] => {
    if (!merged || both === null) return [gapNote(problem, offer, effect)];
    if (problem === 'size_archived') return [];
    if (problem !== 'category_archived') return [gapNote(problem, offer, effect)];
    return [
      {
        title: `Die Kategorie ${both.category} mit der Größe ${both.size} gibt es nicht mehr`,
        detail: `${effect} ${LOCKED_FIX}`,
      },
    ];
  });
}

function gapNote(problem: OwnerOfferProblem, offer: OwnerOffer, effect: string): GapNote {
  const { selection } = offer;
  switch (problem) {
    case 'category_archived':
      return {
        title:
          selection.mode === 'category'
            ? `Die Kategorie ${selection.category.name} gibt es nicht mehr`
            : 'Die Kategorie gibt es nicht mehr',
        detail: `${effect} ${LOCKED_FIX}`,
      };
    case 'size_archived':
      return sizeNote(offer, effect);
    case 'item_archived': {
      const { gone } = includedDishes(offer.entries);
      return {
        title:
          gone.length === 0
            ? 'Ein Gericht steht nicht mehr auf der Karte'
            : `Nicht mehr auf der Karte: ${dishList(gone)}`,
        detail: `${effect} ${ENTRY_FIX}`,
      };
    }
    case 'size_not_in_item_category':
      return {
        title: 'Ein Gericht hat die Kategorie gewechselt',
        detail: `Seine Größe passt dort nicht. ${effect} ${ENTRY_FIX}`,
      };
    case 'no_effective_item':
      return {
        title: 'Trifft kein Gericht der Karte',
        detail: `${NO_DISH} Die Auswahl prüfen oder das Angebot entfernen.`,
      };
    case 'never_cheaper':
      return {
        title: 'Nirgends günstiger als die Karte',
        detail:
          'Das Angebot wirkt deshalb für kein Gericht: Annahme und KI rechnen den Kartenpreis. Den Preis prüfen.',
      };
    case 'invalid_offer':
      return {
        title: 'Lässt sich nicht rechnen',
        detail: `Die gespeicherten Werte passen nicht. ${READ_FAILS}`,
      };
    case 'no_upcoming_holiday':
      return HOLIDAY_HINT;
  }
}

function sizeNote(offer: OwnerOffer, effect: string): GapNote {
  const { selection } = offer;
  if (selection.mode === 'category' && selection.size?.archived === true) {
    return {
      title: `Die Größe ${selection.size.name} gibt es in ${selection.category.name} nicht mehr`,
      detail: `${effect} ${LOCKED_FIX}`,
    };
  }
  const dishes = offer.entries.flatMap((entry) =>
    entry.size?.archived === true ? [dishOf(entry, ` (${entry.size.name})`)] : [],
  );
  return {
    title:
      dishes.length === 0
        ? 'Eine Größe gibt es nicht mehr'
        : `Eine Größe gibt es nicht mehr: ${dishList(dishes)}`,
    detail: `${effect} ${ENTRY_FIX}`,
  };
}
