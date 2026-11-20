import type { OwnerCombo, OwnerComboWarning } from '@fluvo/schemas';
import { formatCents } from '../orders/format';
import { categoryChoice } from './offer-form';
import type { ComboPart } from './combo-form';
import type { PickMenu } from './offer-menu';
import { dishList, type DishLabel, type GapNote, WEEK } from './offers-text';
import type { PickWording } from './offer-sheet-text';

// Texte der Kombis auf der Seite „Angebote“ (Prototyp inhaber-angebote/kombi.js): Bestandteile in Kurzform aus den
// Namen, die der Server nennt, die Warnungen des Servers als Sätze, Zustand als Wort. Gerechnet wird hier nichts; ob
// eine Kombi wirkt und ob sie günstiger ist, sagt der Server (`warnings`, `cheapest_list_price_sum_cents`).

export const COMBO_SAVED_RULE =
  'Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten Kombi und Preis.';
export const COMBO_RULE =
  'Passt eine Bestellung, bekommt die Annahme die Kombi vorgeschlagen und wählt sie aus; es zählt der Tag, an dem das Essen rausgeht.';

export const COMBO_WORDING: PickWording = {
  heading: 'p',
  modeHint: null,
  locked: null,
  oneSize: 'Eine Größe je Bestandteil. Für „klein oder groß“ einzelne Gerichte wählen.',
  noSizes: (category) => `${category} hat keine Größen: Jedes Gericht der Kategorie passt.`,
  newDishes: {
    title: 'Neue Gerichte passen automatisch',
    detail: 'Gerichte, die später in dieser Kategorie angelegt werden, passen automatisch.',
  },
  inSelection: 'passt',
  chosenTitle: 'Gerichte zur Wahl',
  chosenHint: 'Der Gast wählt eins davon je Stück, zum Beispiel Cola oder Fanta.',
};

type Component = OwnerCombo['components'][number];
type Entry = Component['entries'][number];

const removed = (ref: { readonly name: string; readonly archived: boolean }) =>
  ref.archived ? `${ref.name} (entfernt)` : ref.name;

export function includedText(count: number): string {
  return `${count} ${count === 1 ? 'Belag' : 'Beläge'} inkl.`;
}

const dishOf = (entry: Entry, suffix?: string): DishLabel => ({
  number: entry.item.item_number,
  name: entry.item.name,
  ...(suffix === undefined ? {} : { suffix }),
});

// Je Gericht seine Größen („groß/klein“); eins ohne Größe gilt in jeder.
function chosenDishes(
  entries: readonly Entry[],
): { readonly entry: Entry; readonly sizes: string }[] {
  const byItem = new Map<string, Entry[]>();
  for (const entry of entries.filter((e) => e.role === 'include' && !e.item.archived)) {
    byItem.set(entry.item.id, [...(byItem.get(entry.item.id) ?? []), entry]);
  }
  return [...byItem.values()].flatMap((group) => {
    const [first] = group;
    if (first === undefined) return [];
    const any = group.some((e) => e.size === null);
    const sizes = any ? '' : group.flatMap((e) => (e.size === null ? [] : [e.size.name])).join('/');
    return [{ entry: first, sizes }];
  });
}

// „Pizza 32 cm außer Nr. 21“, „Cola oder Fanta“, ab drei Gerichten „3 Gerichte: Nr. 23 groß, 28 groß, 30“.
function selectionText(component: Component): string {
  const { selection } = component;
  if (selection.mode === 'category') {
    const excluded = component.entries
      .filter((e) => e.role === 'exclude' && !e.item.archived)
      .map((e) => dishOf(e));
    return [
      removed(selection.category),
      ...(selection.size === null ? [] : [removed(selection.size)]),
      ...(excluded.length === 0 ? [] : [`außer ${dishList(excluded)}`]),
    ].join(' ');
  }
  const dishes = chosenDishes(component.entries);
  if (dishes.length === 0) return 'kein Gericht';
  if (dishes.length > 2) {
    const labels = dishes.map(({ entry, sizes }) => dishOf(entry, sizes === '' ? '' : ` ${sizes}`));
    return `${dishes.length} Gerichte: ${dishList(labels)}`;
  }
  return dishes
    .map(({ entry, sizes }) => (sizes === '' ? entry.item.name : `${entry.item.name} ${sizes}`))
    .join(' oder ');
}

function partShort(quantity: number, included: number, selection: string): string {
  return `${quantity > 1 ? `${quantity}× ` : ''}${selection}${
    included > 0 ? ` (${includedText(included)})` : ''
  }`;
}

export function componentText(component: Component): string {
  return partShort(component.quantity, component.included_topping_count, selectionText(component));
}

export function comboText(combo: OwnerCombo): string {
  return combo.components.map(componentText).join(' · ');
}

// Die Kurzform eines Bestandteils im Blatt, aus der geladenen Karte und, solange sie fehlt, den Namen des gespeicherten
// Bestandteils.
export interface PartNames {
  readonly menu: PickMenu | null;
  readonly saved: Component | null;
  readonly dishOf: (itemId: string) => { readonly number: string | null; readonly name: string };
}

function categoryName(id: string, names: PartNames): string {
  const fromMenu = names.menu?.categories.find((c) => c.id === id)?.name;
  if (fromMenu !== undefined) return fromMenu;
  const saved = names.saved?.selection;
  return saved?.mode === 'category' && saved.category.id === id ? saved.category.name : 'Kategorie';
}

function sizeName(id: string, names: PartNames): string {
  const fromMenu = names.menu?.categories.flatMap((c) => c.sizes).find((s) => s.id === id)?.name;
  if (fromMenu !== undefined) return fromMenu;
  const saved = names.saved;
  if (saved?.selection.mode === 'category' && saved.selection.size?.id === id) {
    return saved.selection.size.name;
  }
  return saved?.entries.find((e) => e.size?.id === id)?.size?.name ?? 'Größe';
}

export function partSummary(part: ComboPart, names: PartNames): string {
  const { pick } = part;
  if (pick.mode === null) return 'noch leer';
  if (pick.mode === 'category') {
    if (pick.categoryId === null) return 'Ganze Kategorie · noch nichts gewählt';
    const { sizeId, excluded } = categoryChoice(pick);
    const out = excluded.map((id) => names.dishOf(id));
    const text = [
      categoryName(pick.categoryId, names),
      ...(sizeId === null ? [] : [sizeName(sizeId, names)]),
      ...(out.length === 0 ? [] : [`außer ${dishList(out)}`]),
    ].join(' ');
    return partShort(part.quantity, part.included, text);
  }
  if (pick.items.length === 0) return 'Einzelne Gerichte · noch nichts gewählt';
  const dishes = pick.items.map((item) => {
    const dish = names.dishOf(item.itemId);
    const sizes = item.sizes === null ? '' : item.sizes.map((id) => sizeName(id, names)).join('/');
    return { dish, sizes };
  });
  const text =
    dishes.length > 2
      ? `${dishes.length} Gerichte: ${dishList(
          dishes.map(({ dish, sizes }) => ({ ...dish, suffix: sizes === '' ? '' : ` ${sizes}` })),
        )}`
      : dishes
          .map(({ dish, sizes }) => (sizes === '' ? dish.name : `${dish.name} ${sizes}`))
          .join(' oder ');
  return partShort(part.quantity, part.included, text);
}

// --- Zustand und Warnungen ----------------------------------------------------------------------------------------

type ComponentCode = Extract<OwnerComboWarning, { readonly component_index: number }>['code'];

// Arten, nach denen der Bestandteil (und damit die Kombi) nicht wirkt.
const GAPS: readonly ComponentCode[] = [
  'category_archived',
  'size_archived',
  'item_archived',
  'size_not_in_item_category',
  'no_effective_item',
];

export function isIncomplete(combo: OwnerCombo): boolean {
  return combo.warnings.some(
    (w) => w.code === 'invalid_offer' || (w.component_index !== null && GAPS.includes(w.code)),
  );
}

export function comboStateWord(combo: OwnerCombo): string {
  const word = !combo.active ? 'aus' : combo.applies_today ? 'an' : 'an · gilt heute nicht';
  return isIncomplete(combo) ? `unvollständig · ${word}` : word;
}

const GAP_DETAIL =
  'Die Kombi wirkt deshalb nicht. Unter „Bearbeiten“ neu wählen oder den Bestandteil entfernen.';

function gapTitle(code: ComponentCode, component: Component): string {
  const { selection } = component;
  switch (code) {
    case 'category_archived':
      return selection.mode === 'category'
        ? `Die Kategorie ${selection.category.name} gibt es nicht mehr`
        : 'Die Kategorie gibt es nicht mehr';
    case 'size_archived':
      return selection.mode === 'category' && selection.size?.archived === true
        ? `Die Größe ${selection.size.name} gibt es in ${selection.category.name} nicht mehr`
        : 'Eine Größe gibt es nicht mehr';
    case 'item_archived': {
      const gone = component.entries.filter((e) => e.role === 'include' && e.item.archived);
      return gone.length === 0
        ? 'Ein Gericht steht nicht mehr auf der Karte'
        : `Nicht mehr auf der Karte: ${dishList(gone.map((e) => dishOf(e)))}`;
    }
    case 'size_not_in_item_category':
      return 'Ein Gericht hat die Kategorie gewechselt';
    default:
      return 'Kein Gericht passt mehr';
  }
}

// Die Hinweise eines Bestandteils in der Reihenfolge des Servers; ein nicht mehr angebotener Belag je Name.
export function componentIssues(
  combo: OwnerCombo,
  index: number,
): { readonly title: string; readonly detail: string }[] {
  const component = combo.components[index];
  if (component === undefined) return [];
  const offered = component.included_toppings.filter((t) => t.offered).length;
  const incl = component.included_topping_count;
  return combo.warnings
    .filter((w) => w.component_index === index)
    .flatMap((w) => {
      switch (w.code) {
        case 'toppings_fewer_than_included':
          return [
            {
              title: 'Weniger Beläge gewählt als inklusive',
              detail: `${incl} inklusive, aber nur ${offered} gewählt: Der Gast bekommt höchstens ${offered} gratis.`,
            },
          ];
        case 'toppings_without_included':
          return [
            {
              title: 'Beläge gewählt, aber 0 inklusive',
              detail: 'Es ist nichts gratis. Zahl erhöhen oder die Beläge abwählen.',
            },
          ];
        case 'topping_not_offered':
          return component.included_toppings
            .filter((t) => !t.offered)
            .map((t) => ({
              title: `„${t.name}“ gibt es bei keinem Gericht dieses Bestandteils`,
              detail:
                'Dieser Belag kostet deshalb wieder Aufpreis. Abwählen oder in der Speisekarte prüfen.',
            }));
        case 'not_cheaper':
        case 'invalid_offer':
        case 'no_upcoming_holiday':
          return [];
        default:
          return [{ title: `Unvollständig: ${gapTitle(w.code, component)}`, detail: GAP_DETAIL }];
      }
    });
}

export const COMBO_HOLIDAY_HINT: GapNote = {
  title: 'Kein kommender Feiertag eingetragen',
  detail: 'Die Kombi gilt nur an Feiertagen. Unten einen Feiertag eintragen oder Tage wählen.',
};

const INVALID_NOTE: GapNote = {
  title: 'Lässt sich nicht rechnen',
  detail:
    'Die gespeicherten Werte passen nicht. Die Annahme kann die Kombi nicht wählen. Unter „Bearbeiten“ prüfen oder die Kombi entfernen.',
};

// Hinweise der ganzen Kombi. „Nicht günstiger“ nur, wenn kein Bestandteil unvollständig ist: Dann sagen schon die
// Hinweise der Bestandteile, warum sie nicht wirkt.
export function comboNotes(combo: OwnerCombo): {
  readonly warnings: readonly GapNote[];
  readonly info: readonly GapNote[];
} {
  const codes = new Set(
    combo.warnings.filter((w) => w.component_index === null).map((w) => w.code),
  );
  const sum = combo.cheapest_list_price_sum_cents;
  const cheaper: GapNote = {
    title: 'Nicht bei jeder Wahl günstiger',
    detail: `${
      sum === null ? '' : `Die günstigste Wahl kostet einzeln ${formatCents(sum)} ohne Extras. `
    }Kostet die Wahl einzeln nicht mehr als ${formatCents(combo.price_cents)}, lässt sich die Kombi nicht wählen.`,
  };
  return {
    warnings: [
      ...(codes.has('invalid_offer') ? [INVALID_NOTE] : []),
      ...(codes.has('not_cheaper') && !isIncomplete(combo) ? [cheaper] : []),
    ],
    info: codes.has('no_upcoming_holiday') ? [COMBO_HOLIDAY_HINT] : [],
  };
}

export function unreadableCombosText(count: number): GapNote {
  return count === 1
    ? {
        title: 'Eine nicht lesbare Kombi',
        detail:
          'Ihre gespeicherten Werte passen nicht. Die Annahme bietet sie nicht an. Bitte beim Betreiber melden.',
      }
    : {
        title: `${count} nicht lesbare Kombis`,
        detail:
          'Ihre gespeicherten Werte passen nicht. Die Annahme bietet sie nicht an. Bitte beim Betreiber melden.',
      };
}

function weekPosition(day: number): number {
  const at = WEEK.findIndex((entry) => entry.day === day);
  return at === -1 ? WEEK.length : at;
}

export function firstComboDay(combo: OwnerCombo): number {
  return Math.min(WEEK.length, ...combo.weekdays.map(weekPosition));
}

// Unvollständige zuerst (nur dort ist etwas zu tun), dann nach dem ersten Wochentag, sonst wie der Server (nach Name).
// Nicht nach an/aus, damit eine Karte beim Umschalten nicht springt.
export function orderedCombos(combos: readonly OwnerCombo[]): OwnerCombo[] {
  return combos
    .map((combo, index) => ({ combo, index }))
    .sort(
      (a, b) =>
        Number(isIncomplete(b.combo)) - Number(isIncomplete(a.combo)) ||
        firstComboDay(a.combo) - firstComboDay(b.combo) ||
        a.index - b.index,
    )
    .map(({ combo }) => combo);
}
