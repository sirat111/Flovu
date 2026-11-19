import type { DailyPriceOffer } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { dailyPriceFor, offerEffectFor } from '../src/offer-pricing.js';
import {
  ownerOffersOf,
  type OwnerOfferEntryRow,
  type OwnerOfferRow,
  type OwnerOfferTarget,
} from '../src/offer-owner-reads.js';

// Die Hinweise der Inhaber-Seite folgen derselben Regel wie die Rechnung (ADR 0065 Punkt 3): Fuer dieselben Daten sagt
// der Hinweis „wirkt“ genau dann, wenn `dailyPriceFor` ein Angebot liefert. Dazu die Faelle, die sich in der Datenbank
// nicht herstellen lassen, weil ihre CHECKs sie verhindern: ein Angebot, das die Pruefung der Rechnung nicht besteht,
// und eines, das sich nicht einmal lesen laesst. Erfundene IDs und Namen.

const PIZZA = '00000000-0000-4000-8000-0000000000c1';
const PASTA = '00000000-0000-4000-8000-0000000000c2';
const S28 = '00000000-0000-4000-8000-000000000028';
const S32 = '00000000-0000-4000-8000-000000000032';
const MARGHERITA = '00000000-0000-4000-8000-0000000000b1';
const SALAMI = '00000000-0000-4000-8000-0000000000b2';
const FUNGHI = '00000000-0000-4000-8000-0000000000b3';
const PENNE = '00000000-0000-4000-8000-0000000000b4';
const OFFER = '00000000-0000-4000-8000-0000000000f1';

// Je Gericht genau ein Preis: So ist „das Gericht“ dasselbe wie „die Variante“. Die Nummern laufen gegen die IDs,
// damit eine Reihenfolge nach Nummer sichtbar anders ist als eine nach ID.
const TARGETS: readonly OwnerOfferTarget[] = [
  {
    item_id: MARGHERITA,
    category_id: PIZZA,
    size_id: S28,
    price_cents: 950,
    item_name: 'Margherita (erfunden)',
    item_number: '2',
  },
  {
    item_id: SALAMI,
    category_id: PIZZA,
    size_id: S32,
    price_cents: 1250,
    item_name: 'Salami (erfunden)',
    item_number: '1',
  },
  {
    item_id: FUNGHI,
    category_id: PIZZA,
    size_id: S28,
    price_cents: 700,
    item_name: 'Funghi (erfunden)',
    item_number: null,
  },
  {
    item_id: PENNE,
    category_id: PASTA,
    size_id: null,
    price_cents: 890,
    item_name: 'Penne (erfunden)',
    item_number: '10',
  },
];

const MONDAY_DATE = '2026-11-16';
const MONDAY_TODAY = { business_date: MONDAY_DATE, upcoming_holidays: [] } as const;
const MONDAY_PICKUP = { business_date: MONDAY_DATE, order_type: 'pickup' } as const;

type Selection = {
  readonly category_id: string | null;
  readonly size_id: string | null;
  readonly items: readonly {
    readonly item_id: string;
    readonly size_id: string | null;
    readonly role: 'include' | 'exclude';
  }[];
};

const SELECTIONS: readonly [string, Selection][] = [
  ['the category in every size', { category_id: PIZZA, size_id: null, items: [] }],
  ['the category in one size', { category_id: PIZZA, size_id: S28, items: [] }],
  [
    'the category with an exception',
    {
      category_id: PIZZA,
      size_id: S28,
      items: [{ item_id: FUNGHI, size_id: null, role: 'exclude' }],
    },
  ],
  [
    'a list in every size',
    {
      category_id: null,
      size_id: null,
      items: [
        { item_id: MARGHERITA, size_id: null, role: 'include' },
        { item_id: PENNE, size_id: null, role: 'include' },
      ],
    },
  ],
  [
    'a list with sizes, one of them not the dish’s',
    {
      category_id: null,
      size_id: null,
      items: [
        { item_id: SALAMI, size_id: S32, role: 'include' },
        { item_id: MARGHERITA, size_id: S32, role: 'include' },
      ],
    },
  ],
];

const PRICES = [1, 700, 890, 950, 1300];

function rowOf(selection: Selection, priceCents: number): OwnerOfferRow {
  return {
    id: OFFER,
    kind: 'daily_price',
    name: 'Pizzatag (erfunden)',
    price_cents: priceCents,
    weekdays: [1],
    holidays: false,
    order_types: ['pickup'],
    active: true,
    category_id: selection.category_id,
    size_id: selection.size_id,
    category_name: selection.category_id === null ? null : 'Pizza',
    category_archived: selection.category_id === null ? null : false,
    size_name: selection.size_id === null ? null : '28 cm',
    size_archived: selection.size_id === null ? null : false,
  };
}

function entryRowsOf(selection: Selection): OwnerOfferEntryRow[] {
  return selection.items.map((e) => ({
    offer_id: OFFER,
    item_id: e.item_id,
    size_id: e.size_id,
    role: e.role,
    item_name: `Gericht ${e.item_id.slice(-2)} (erfunden)`,
    item_number: null,
    item_archived: false,
    item_category_id: TARGETS.find((t) => t.item_id === e.item_id)?.category_id ?? PIZZA,
    size_name: e.size_id === null ? null : '32 cm',
    size_archived: e.size_id === null ? null : false,
    size_category_id: e.size_id === null ? null : PIZZA,
  }));
}

function ruleOf(selection: Selection, priceCents: number): DailyPriceOffer {
  return {
    id: OFFER,
    kind: 'daily_price',
    name: 'Pizzatag (erfunden)',
    price_cents: priceCents,
    weekdays: [1],
    holidays: false,
    order_types: ['pickup'],
    active: true,
    category_id: selection.category_id,
    size_id: selection.size_id,
    archived_at: null,
    items: selection.items.map((e) => ({ ...e, archived_at: null })),
  };
}

describe('the hint on the owner page follows the rule of the bill', () => {
  describe.each(SELECTIONS)('%s', (_label, selection) => {
    it.each(PRICES)('at %i cents: "works" exactly where dailyPriceFor finds the offer', (price) => {
      const read = ownerOffersOf(
        [rowOf(selection, price)],
        entryRowsOf(selection),
        TARGETS,
        MONDAY_TODAY,
      );
      const offer = read.offers[0];
      if (offer === undefined) throw new Error('test: offer not listed');
      const rule = ruleOf(selection, price);
      // Ein Preis von einem Cent liegt unter jedem Kartenpreis: Was er trifft, waehlt das Angebot aus.
      const selected = TARGETS.filter(
        (t) =>
          dailyPriceFor(t, { offers: [ruleOf(selection, 1)], on: MONDAY_PICKUP, is_holiday: false })
            .kind === 'offer',
      );
      const notCheaper = offer.not_cheaper_items.map((dish) => dish.id);
      for (const target of TARGETS) {
        const works =
          dailyPriceFor(target, { offers: [rule], on: MONDAY_PICKUP, is_holiday: false }).kind ===
          'offer';
        const isSelected = selected.includes(target);
        expect(notCheaper.includes(target.item_id)).toBe(isSelected && !works);
        expect(offerEffectFor(rule, target)).toBe(
          !isSelected ? 'not_selected' : works ? 'cheaper' : 'not_cheaper',
        );
      }
      expect(offer.matched_item_count).toBe(selected.length);
    });
  });
});

// Die Seite nennt die Gerichte, fuer die ein Angebot nicht wirkt, ohne die Karte nachzuladen: Der Server liefert sie mit
// Nummer und Namen, auch Gerichte der Kategorie, die in keinem Eintrag stehen.
describe('the dishes where an offer does not work', () => {
  it('come with id, number and name, numbered ones by number first, then by name', () => {
    const selection: Selection = { category_id: PIZZA, size_id: null, items: [] };
    const read = ownerOffersOf([rowOf(selection, 1300)], [], TARGETS, MONDAY_TODAY);
    expect(read.offers[0]?.not_cheaper_items).toEqual([
      { id: SALAMI, item_number: '1', name: 'Salami (erfunden)' },
      { id: MARGHERITA, item_number: '2', name: 'Margherita (erfunden)' },
      { id: FUNGHI, item_number: null, name: 'Funghi (erfunden)' },
    ]);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'never_cheaper' }]);
  });

  it('name only the dishes where it does not work', () => {
    const selection: Selection = { category_id: PIZZA, size_id: null, items: [] };
    const read = ownerOffersOf([rowOf(selection, 960)], [], TARGETS, MONDAY_TODAY);
    expect(read.offers[0]?.not_cheaper_items).toEqual([
      { id: MARGHERITA, item_number: '2', name: 'Margherita (erfunden)' },
      { id: FUNGHI, item_number: null, name: 'Funghi (erfunden)' },
    ]);
  });
});

// Ein Kategorie-Angebot, das heute kein Gericht trifft, ist dieselbe Art wie die Liste ohne wirksamen Eintrag — ausser
// eine entfernte Kategorie oder Groesse nennt schon den genaueren Grund.
describe('a category offer that matches no dish today', () => {
  const EMPTY = '00000000-0000-4000-8000-0000000000c3';
  const S40 = '00000000-0000-4000-8000-000000000040';

  it.each<[string, Selection]>([
    [
      'every dish of the size excluded',
      {
        category_id: PIZZA,
        size_id: S28,
        items: [
          { item_id: MARGHERITA, size_id: null, role: 'exclude' },
          { item_id: FUNGHI, size_id: null, role: 'exclude' },
        ],
      },
    ],
    ['no dish priced in the size', { category_id: PIZZA, size_id: S40, items: [] }],
    ['an empty category', { category_id: EMPTY, size_id: null, items: [] }],
  ])('%s: no_effective_item', (_label, selection) => {
    const read = ownerOffersOf(
      [rowOf(selection, 700)],
      entryRowsOf(selection),
      TARGETS,
      MONDAY_TODAY,
    );
    expect(read.offers[0]?.matched_item_count).toBe(0);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'no_effective_item' }]);
  });

  it('a removed category is named as such, not as matching nothing', () => {
    const row = { ...rowOf({ category_id: EMPTY, size_id: null, items: [] }, 700) };
    const read = ownerOffersOf([{ ...row, category_archived: true }], [], TARGETS, MONDAY_TODAY);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'category_archived' }]);
  });

  it('a removed size is named as such, not as matching nothing', () => {
    const row = rowOf({ category_id: PIZZA, size_id: S40, items: [] }, 700);
    const read = ownerOffersOf([{ ...row, size_archived: true }], [], TARGETS, MONDAY_TODAY);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'size_archived' }]);
  });
});

// Eine Liste, die nichts mehr trifft, weil ein Gericht von der Karte genommen ist, nennt genau diesen Grund — wie die
// entfernte Groesse eines Eintrags. `no_effective_item` steht nur, wenn keine genauere Art den Grund nennt.
describe('a list whose dish was taken off the menu', () => {
  // Ein Gericht ohne Variante auf der heutigen Karte; die Rechnung kennt es nicht mehr.
  const GONE = '00000000-0000-4000-8000-0000000000b9';

  function listOf(items: Selection['items'], archived: ReadonlySet<string>) {
    const selection: Selection = { category_id: null, size_id: null, items };
    const entries = entryRowsOf(selection).map((e) => ({
      ...e,
      item_archived: archived.has(e.item_id),
    }));
    return ownerOffersOf([rowOf(selection, 700)], entries, TARGETS, MONDAY_TODAY);
  }

  it('its only dish taken off the menu: item_archived only', () => {
    const read = listOf([{ item_id: GONE, size_id: null, role: 'include' }], new Set([GONE]));
    expect(read.offers[0]?.matched_item_count).toBe(0);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'item_archived' }]);
  });

  it('one dish taken off the menu and one still working: item_archived, no no_effective_item', () => {
    const read = listOf(
      [
        { item_id: GONE, size_id: null, role: 'include' },
        { item_id: MARGHERITA, size_id: null, role: 'include' },
      ],
      new Set([GONE]),
    );
    expect(read.offers[0]?.matched_item_count).toBe(1);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'item_archived' }]);
  });

  it('a list that matches nothing for another reason: no_effective_item', () => {
    const read = listOf([{ item_id: GONE, size_id: null, role: 'include' }], new Set());
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'no_effective_item' }]);
  });
});

describe('an offer the bill cannot use', () => {
  const CATEGORY_DAY: Selection = { category_id: PIZZA, size_id: S28, items: [] };

  it('stays listed with what can be read, matches nothing and is reported once', () => {
    const row = { ...rowOf(CATEGORY_DAY, 700), weekdays: [1, 1] };
    const read = ownerOffersOf([row], [], TARGETS, MONDAY_TODAY);
    expect(read.offers).toEqual([
      {
        id: OFFER,
        name: 'Pizzatag (erfunden)',
        price_cents: 700,
        weekdays: [1, 1],
        holidays: false,
        order_types: ['pickup'],
        active: true,
        selection: {
          mode: 'category',
          category: { id: PIZZA, name: 'Pizza', archived: false },
          size: { id: S28, name: '28 cm', archived: false },
        },
        entries: [],
        matched_item_count: 0,
        not_cheaper_items: [],
        // Die Rechnung laesst es weg: Es gilt an keinem Tag, auch nicht an einem seiner Wochentage.
        applies_today: false,
      },
    ]);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'invalid_offer' }]);
  });

  it('names the field paths of the failed check of the bill, never the values', () => {
    const row = { ...rowOf(CATEGORY_DAY, 700), weekdays: [1, 1] };
    const noted: { offerId: string; issues: readonly { path: string; code: string }[] }[] = [];
    const read = ownerOffersOf([row], [], TARGETS, MONDAY_TODAY, {
      onInvalid: (offerId, issues) => noted.push({ offerId, issues }),
    });
    expect(read.offers.map((o) => o.id)).toEqual([OFFER]);
    expect(noted).toEqual([{ offerId: OFFER, issues: [{ path: 'weekdays', code: 'custom' }] }]);
  });

  it('is left out of the list when it cannot be read either, and names only field paths', () => {
    const row = { ...rowOf(CATEGORY_DAY, 700), name: null };
    const other = { ...rowOf(CATEGORY_DAY, 650), id: '00000000-0000-4000-8000-0000000000f2' };
    const noted: { offerId: string; issues: readonly { path: string; code: string }[] }[] = [];
    const read = ownerOffersOf([row, other], [], TARGETS, MONDAY_TODAY, {
      onInvalid: (offerId, issues) => noted.push({ offerId, issues }),
    });
    expect(read.offers.map((o) => o.id)).toEqual([other.id]);
    expect(read.incomplete).toEqual([{ offer_id: OFFER, problem: 'invalid_offer' }]);
    expect(noted).toEqual([{ offerId: OFFER, issues: [{ path: 'name', code: 'invalid_type' }] }]);
  });
});

// „Gilt heute nicht“ sagt der Server (ADR 0065 Punkt 5): nur nach dem Wochentag des Geschaeftstags, unabhaengig von
// an/aus und Bestellart, und nur fuer ein Angebot, das die Rechnung ueberhaupt lesen kann.
describe('applies_today', () => {
  const CATEGORY_DAY: Selection = { category_id: PIZZA, size_id: S28, items: [] };
  const appliesOn = (
    row: OwnerOfferRow,
    businessDate: string,
    isHoliday = false,
  ): boolean | undefined =>
    ownerOffersOf([row], [], TARGETS, {
      business_date: businessDate,
      upcoming_holidays: isHoliday ? [{ id: OFFER, holiday_date: businessDate, label: null }] : [],
    }).offers[0]?.applies_today;

  it('a Monday offer applies on a Monday and not on a Wednesday', () => {
    const row = rowOf(CATEGORY_DAY, 700);
    expect(appliesOn(row, MONDAY_DATE)).toBe(true);
    expect(appliesOn(row, '2026-11-18')).toBe(false);
  });

  it('counts the weekday only: a switched-off offer and one for another order type still apply on their day', () => {
    expect(appliesOn({ ...rowOf(CATEGORY_DAY, 700), active: false }, MONDAY_DATE)).toBe(true);
    expect(appliesOn({ ...rowOf(CATEGORY_DAY, 700), order_types: ['delivery'] }, MONDAY_DATE)).toBe(
      true,
    );
  });

  it('a Sunday offer applies on a Sunday: weekday 0', () => {
    expect(appliesOn({ ...rowOf(CATEGORY_DAY, 700), weekdays: [0] }, '2026-11-15')).toBe(true);
    expect(appliesOn({ ...rowOf(CATEGORY_DAY, 700), weekdays: [0] }, MONDAY_DATE)).toBe(false);
  });

  // Feiertage (ADR 0065, Variante B): Gilt das Angebot an Feiertagen und ist der Tag eingetragen, gilt es heute.
  it('an offer for holidays applies on a day entered as a holiday, and only then', () => {
    const sundayAndHoliday = { ...rowOf(CATEGORY_DAY, 700), weekdays: [0], holidays: true };
    const holidayOnly = { ...rowOf(CATEGORY_DAY, 700), weekdays: [], holidays: true };
    expect(appliesOn(sundayAndHoliday, '2026-11-18', true)).toBe(true);
    expect(appliesOn(sundayAndHoliday, '2026-11-18', false)).toBe(false);
    expect(appliesOn(holidayOnly, '2026-11-18', true)).toBe(true);
    expect(appliesOn(holidayOnly, '2026-11-18', false)).toBe(false);
  });

  it('a holiday adds to the weekdays: no offer without holidays gains a day, none loses its weekday', () => {
    expect(appliesOn({ ...rowOf(CATEGORY_DAY, 700), weekdays: [0] }, '2026-11-18', true)).toBe(
      false,
    );
    expect(appliesOn(rowOf(CATEGORY_DAY, 700), MONDAY_DATE, true)).toBe(true);
  });
});
