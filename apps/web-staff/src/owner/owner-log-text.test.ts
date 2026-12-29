import { describe, expect, it } from 'vitest';
import {
  OwnerLogActorSchema,
  OwnerLogOperatorStepSchema,
  type OwnerLogActor,
  type OwnerLogChange,
  type OwnerLogOperatorStep,
  type TenantContactField,
} from '@fluvo/schemas';
import { formatBusinessDay, formatCents } from '../orders/format';
import {
  ownerLogDay,
  ownerLogOrderId,
  ownerLogText,
  ownerLogWho,
  ownerOrderWho,
} from './owner-log-text';

// Lesbare Sätze des Protokolls aus den Werten des Servers, an einer Stelle. Erfundene Namen.

const sentence = (change: OwnerLogChange) => ownerLogText(change);

describe('ownerLogText', () => {
  it('says what happened to an item on the menu', () => {
    expect(
      sentence({ type: 'menu_item.availability_changed', item: 'Cola 0,33 l', available: false }),
    ).toBe('Cola 0,33 l auf „momentan aus“ gestellt');
    expect(
      sentence({ type: 'menu_item.availability_changed', item: 'Cola 0,33 l', available: true }),
    ).toBe('Cola 0,33 l wieder verfügbar');
    expect(sentence({ type: 'menu_item.archived', item: 'Pizza Hawaii' })).toBe(
      'Pizza Hawaii von der Karte genommen',
    );
    expect(sentence({ type: 'menu_item.restored', item: 'Pizza Hawaii' })).toBe(
      'Pizza Hawaii wieder auf die Karte genommen',
    );
    expect(sentence({ type: 'menu_item.created', item: 'Pizza Tonno' })).toBe(
      'Pizza Tonno neu auf der Karte',
    );
  });

  it('names price, allergens and tax rate with old and new value', () => {
    expect(
      sentence({
        type: 'menu_item.price_changed',
        item: 'Pizza Salami',
        variant: 'groß',
        from_cents: 950,
        to_cents: 1050,
      }),
    ).toBe(`Preis von Pizza Salami (groß) geändert: ${formatCents(950)} auf ${formatCents(1050)}`);
    expect(
      sentence({
        type: 'menu_item.allergens_changed',
        item: 'Pizza Salami',
        added: ['mustard'],
        removed: [],
      }),
    ).toBe('Allergene von Pizza Salami geändert: Senf ergänzt');
    expect(
      sentence({
        type: 'menu_item.allergens_changed',
        item: 'Pizza Salami',
        added: ['mustard', 'celery'],
        removed: ['milk'],
      }),
    ).toBe('Allergene von Pizza Salami geändert: Senf und Sellerie ergänzt, Milch entfernt');
    expect(
      sentence({
        type: 'menu_item.tax_rate_changed',
        item: 'Cola',
        from: 'reduced',
        to: 'standard',
      }),
    ).toBe('Steuersatz von Cola geändert: 7 % auf 19 %');
    expect(
      sentence({
        type: 'menu_item.details_changed',
        item: 'Pizza Salami',
        name_changed: true,
        item_number_changed: false,
        category_changed: true,
      }),
    ).toBe('Angaben von Pizza Salami geändert: Name und Kategorie');
  });

  it('names ingredients with their item', () => {
    expect(
      sentence({
        type: 'menu_ingredient.updated',
        item: 'Pizza Salami',
        ingredient: 'Zwiebeln',
        name_changed: false,
        credit_from_cents: 0,
        credit_to_cents: 50,
      }),
    ).toBe(
      `Zutat Zwiebeln bei Pizza Salami geändert: Ausgleich ${formatCents(0)} auf ${formatCents(50)}`,
    );
    expect(
      sentence({
        type: 'menu_ingredient.archived',
        item: 'Pizza Salami',
        ingredient: 'Zwiebeln',
      }),
    ).toBe('Zutat Zwiebeln bei Pizza Salami entfernt');
  });

  it('names extras with their dish, the size and the surcharge', () => {
    expect(
      sentence({
        type: 'menu_option.created',
        item: 'Pizza Salami',
        option: 'Käse',
        surcharges: [
          { variant: 'klein', surcharge_cents: 100 },
          { variant: 'groß', surcharge_cents: 150 },
        ],
      }),
    ).toBe(
      `Extra Käse bei Pizza Salami angelegt: klein ${formatCents(100)}, groß ${formatCents(150)}`,
    );
    expect(
      sentence({
        type: 'menu_option.price_changed',
        item: 'Pizza Salami',
        option: 'Käse',
        variant: 'groß',
        from_cents: 150,
        to_cents: 180,
      }),
    ).toBe(
      `Aufpreis von Extra Käse bei Pizza Salami (groß) geändert: ${formatCents(150)} auf ${formatCents(180)}`,
    );
    expect(
      sentence({
        type: 'menu_option.price_changed',
        item: 'Pizza Salami',
        option: 'Käse',
        variant: 'groß',
        from_cents: null,
        to_cents: 180,
      }),
    ).toBe(`Aufpreis von Extra Käse bei Pizza Salami (groß) gesetzt: ${formatCents(180)}`);
    expect(sentence({ type: 'menu_option.archived', item: 'Pizza Salami', option: 'Käse' })).toBe(
      'Extra Käse bei Pizza Salami entfernt',
    );
    expect(sentence({ type: 'menu_option.restored', item: 'Pizza Salami', option: 'Käse' })).toBe(
      'Extra Käse bei Pizza Salami wiederhergestellt',
    );
  });

  it('names an extra, a dish or a size that no longer exists by its kind', () => {
    expect(sentence({ type: 'menu_option.archived', item: null, option: null })).toBe(
      'Ein Extra bei einem Artikel entfernt',
    );
    expect(
      sentence({
        type: 'menu_option.created',
        item: 'Pizza Salami',
        option: 'Käse',
        surcharges: [{ variant: null, surcharge_cents: 100 }],
      }),
    ).toBe(`Extra Käse bei Pizza Salami angelegt: ${formatCents(100)}`);
  });

  it('names choice groups and their options with the dish and the flat surcharge (ADR 0055)', () => {
    const choices = [
      { choice: 'Spaghetti', surcharge_cents: 0 },
      { choice: 'Rigatoni', surcharge_cents: 50 },
    ];
    expect(
      sentence({ type: 'menu_choice_group.created', item: 'Pasta', group: 'Nudelsorte', choices }),
    ).toBe(
      `Wahlgruppe Nudelsorte bei Pasta angelegt: Spaghetti ${formatCents(0)}, Rigatoni ${formatCents(50)}`,
    );
    expect(
      sentence({
        type: 'menu_choice_group.created',
        item: 'Lasagne',
        group: 'Nudelsorte',
        choices,
        from_item: 'Pasta',
      }),
    ).toBe(
      `Wahlgruppe Nudelsorte bei Lasagne übernommen von Pasta: Spaghetti ${formatCents(0)}, Rigatoni ${formatCents(50)}`,
    );
    expect(
      sentence({ type: 'menu_choice_group.renamed', item: 'Pasta', group: 'Nudelsorte' }),
    ).toBe('Wahlgruppe Nudelsorte bei Pasta umbenannt');
    expect(
      sentence({ type: 'menu_choice_group.archived', item: 'Pasta', group: 'Nudelsorte' }),
    ).toBe('Wahlgruppe Nudelsorte bei Pasta entfernt');
    expect(
      sentence({
        type: 'menu_choice.created',
        item: 'Pasta',
        group: 'Nudelsorte',
        choice: 'Penne',
        surcharge_cents: 20,
      }),
    ).toBe(`Option Penne in Nudelsorte bei Pasta angelegt: ${formatCents(20)}`);
    expect(
      sentence({
        type: 'menu_choice.updated',
        item: 'Pasta',
        group: 'Nudelsorte',
        choice: 'Penne',
        name_changed: true,
        surcharge_from_cents: 20,
        surcharge_to_cents: 30,
      }),
    ).toBe(
      `Option Penne in Nudelsorte bei Pasta geändert: umbenannt, Aufpreis ${formatCents(20)} auf ${formatCents(30)}`,
    );
    expect(
      sentence({
        type: 'menu_choice.archived',
        item: 'Pasta',
        group: 'Nudelsorte',
        choice: 'Penne',
      }),
    ).toBe('Option Penne in Nudelsorte bei Pasta entfernt');
  });

  it('names a choice group, option or dish that no longer exists by its kind', () => {
    expect(sentence({ type: 'menu_choice.archived', item: null, group: null, choice: null })).toBe(
      'Eine Option in einer Wahlgruppe bei einem Artikel entfernt',
    );
    expect(
      sentence({
        type: 'menu_choice_group.created',
        item: 'Lasagne',
        group: null,
        choices: [{ choice: null, surcharge_cents: 0 }],
        from_item: null,
      }),
    ).toBe(
      `Eine Wahlgruppe bei Lasagne übernommen von einem Artikel: eine Option ${formatCents(0)}`,
    );
  });

  it('says what happened to a size of a category and to a price in it', () => {
    expect(sentence({ type: 'menu_category_size.created', category: 'Pizza', size: 'Party' })).toBe(
      'Größe Party bei Pizza angelegt',
    );
    expect(
      sentence({ type: 'menu_category_size.renamed', category: 'Pizza', size: 'Familie' }),
    ).toBe('Größe Familie bei Pizza umbenannt');
    expect(
      sentence({
        type: 'menu_category_size.moved',
        category: 'Pizza',
        size: 'Party',
        from_position: 2,
        to_position: 0,
      }),
    ).toBe('Größe Party bei Pizza von Platz 3 auf Platz 1 verschoben');
    expect(sentence({ type: 'menu_category_size.archived', category: null, size: null })).toBe(
      'Eine Größe bei einer Kategorie entfernt',
    );
    expect(
      sentence({
        type: 'menu_item.price_changed',
        item: 'Pizza Salami',
        variant: 'Party',
        from_cents: null,
        to_cents: 1890,
      }),
    ).toBe(`Preis von Pizza Salami (Party) gesetzt: ${formatCents(1890)}`);
    expect(
      sentence({ type: 'menu_item.price_removed', item: 'Pizza Salami', variant: 'Party' }),
    ).toBe('Preis von Pizza Salami (Party) entfernt, in dieser Größe nicht mehr bestellbar');
  });

  it('says what happened to a category, places counted from 1', () => {
    expect(sentence({ type: 'menu_category.created', category: 'Dessert' })).toBe(
      'Kategorie Dessert angelegt',
    );
    expect(sentence({ type: 'menu_category.renamed', category: 'Nachtisch' })).toBe(
      // Der Name kommt beim Lesen aus den Stammdaten: Bei mehreren Umbenennungen nennt jeder Eintrag den heutigen Namen.
      'Kategorie Nachtisch umbenannt',
    );
    expect(
      sentence({
        type: 'menu_category.moved',
        category: 'Dessert',
        from_position: 4,
        to_position: 0,
      }),
    ).toBe('Kategorie Dessert von Platz 5 auf Platz 1 verschoben');
    expect(sentence({ type: 'menu_category.archived', category: 'Dessert' })).toBe(
      'Kategorie Dessert entfernt',
    );
    expect(sentence({ type: 'menu_category.archived', category: null })).toBe(
      'Eine Kategorie entfernt',
    );
    expect(sentence({ type: 'menu_category.renamed', category: null })).toBe(
      'Eine Kategorie umbenannt',
    );
  });

  it('says when a zone moved to another postal code or got its first one', () => {
    const moved = {
      type: 'delivery_zone.updated',
      zone: 'Neudorf/Nord',
      name_changed: false,
      delivery_time_from: 45,
      delivery_time_to: 45,
      delivery_fee_from_cents: 250,
      delivery_fee_to_cents: 250,
      min_order_from_cents: 1500,
      min_order_to_cents: 1500,
    } as const;
    expect(sentence({ ...moved, postal_code_from: '99901', postal_code_to: '99902' })).toBe(
      'Neudorf/Nord: PLZ 99902 statt 99901',
    );
    expect(sentence({ ...moved, postal_code_from: null, postal_code_to: '99902' })).toBe(
      'Neudorf/Nord: PLZ 99902 eingetragen',
    );
  });

  it('says what changed in zones, pickup time, opening hours and closures', () => {
    expect(
      sentence({
        type: 'delivery_zone.updated',
        zone: 'Zone 2',
        name_changed: false,
        delivery_time_from: 45,
        delivery_time_to: 60,
        delivery_fee_from_cents: 250,
        delivery_fee_to_cents: 250,
        min_order_from_cents: 1500,
        min_order_to_cents: 1500,
      }),
    ).toBe('Zone 2: Lieferzeit 60 statt 45 Min');
    expect(
      sentence({
        type: 'delivery_zone.area_added',
        zone: 'Zone 2',
        postal_code: '10115',
        district: 'Mitte',
      }),
    ).toBe('10115 Mitte zu Zone 2 hinzugefügt');
    expect(sentence({ type: 'pickup_time.changed', from_minutes: 15, to_minutes: 20 })).toBe(
      'Abholzeit 20 statt 15 Min',
    );
    expect(
      sentence({
        type: 'opening_hours.changed',
        weekday: 1,
        windows: [
          { open: '11:30', close: '14:00' },
          { open: '17:00', close: '23:00' },
        ],
      }),
    ).toBe('Öffnungszeiten Montag: 11:30–14:00 und 17:00–23:00');
    expect(sentence({ type: 'opening_hours.changed', weekday: 0, windows: [] })).toBe(
      'Öffnungszeiten Sonntag: geschlossen',
    );
    expect(
      sentence({
        type: 'closure.added',
        kind: 'feiertag',
        date_from: '2026-12-24',
        date_to: '2026-12-24',
        special_open: null,
        special_close: null,
      }),
    ).toBe(`${formatBusinessDay('2026-12-24')} als Feiertag eingetragen`);
    expect(
      sentence({
        type: 'closure.removed',
        kind: 'urlaub',
        date_from: '2026-08-03',
        date_to: '2026-08-14',
        special_open: null,
        special_close: null,
      }),
    ).toBe(
      `Urlaub ${formatBusinessDay('2026-08-03')} bis ${formatBusinessDay('2026-08-14')} entfernt`,
    );
  });

  it('names people and devices, and says so when a name is gone', () => {
    expect(sentence({ type: 'staff.pin_set', person: 'Jana' })).toBe('PIN von Jana neu gesetzt');
    expect(sentence({ type: 'staff.deactivated', person: null })).toBe('Eine Person deaktiviert');
    expect(sentence({ type: 'device.revoked', device: 'Theke alt', kind: 'annahme_tablet' })).toBe(
      'Annahme-Tablet „Theke alt“ gesperrt',
    );
    expect(sentence({ type: 'device.registered', device: null, kind: 'owner_phone' })).toBe(
      'Inhaber-Handy eingerichtet',
    );
    expect(sentence({ type: 'menu_item.archived', item: null })).toBe(
      'Ein Artikel von der Karte genommen',
    );
  });
});

describe('ownerLogText for an order', () => {
  const order = { id: 'bbbbbbbb-0000-4000-8000-000000000002', number: '0412' };

  it('says what happened to an order, with the reason as a word', () => {
    expect(sentence({ type: 'order.cancelled', order, reason: 'kunde_abgesagt' })).toBe(
      'Bestellung 0412 storniert: Kunde hat abgesagt',
    );
    expect(sentence({ type: 'order.ended_unpaid', order, reason: 'nicht_abgeholt' })).toBe(
      'Bestellung 0412: Nicht abgeholt',
    );
    expect(sentence({ type: 'order.ended_unpaid', order, reason: 'sonstiges' })).toBe(
      'Bestellung 0412: Beendet ohne Übergabe',
    );
    expect(
      sentence({
        type: 'order.amended',
        order,
        revision: 2,
        manual_total_cleared: false,
        combos: [],
      }),
    ).toBe('Bestellung 0412 geändert (Fassung 2)');
    expect(
      sentence({
        type: 'order.amended',
        order,
        revision: 3,
        manual_total_cleared: true,
        combos: [],
      }),
    ).toBe('Bestellung 0412 geändert (Fassung 3), Gesamtpreis von Hand entfallen');
    expect(sentence({ type: 'order.created', order, manual_total: true, combos: [] })).toBe(
      'Gesamtpreis von Bestellung 0412 von Hand gesetzt',
    );
  });

  it('names which contact data of the restaurant changed, never the value', () => {
    const contact = (...fields: TenantContactField[]) =>
      sentence({ type: 'tenant.contact_changed', fields });
    expect(contact('phone')).toBe('Telefon des Restaurants geändert');
    expect(contact('street_line')).toBe('Adresse des Restaurants geändert');
    expect(contact('street_line', 'postal_code', 'city')).toBe('Adresse des Restaurants geändert');
    expect(contact('street_line', 'phone')).toBe('Adresse und Telefon des Restaurants geändert');
  });

  it('says so when the number cannot be read', () => {
    const gone = { ...order, number: null };
    expect(sentence({ type: 'order.cancelled', order: gone, reason: 'fehleingabe' })).toBe(
      'Eine Bestellung storniert: Fehleingabe oder doppelt angelegt',
    );
    expect(sentence({ type: 'order.created', order: gone, manual_total: true, combos: [] })).toBe(
      'Gesamtpreis einer Bestellung von Hand gesetzt',
    );
  });

  // Vom eigenen Personal steht eine schlichte Anlage nicht im Protokoll, vom Betreiber schon.
  it('says of a plain order only that it was placed', () => {
    expect(sentence({ type: 'order.created', order, manual_total: false, combos: [] })).toBe(
      'Bestellung 0412 angelegt',
    );
    expect(
      sentence({
        type: 'order.created',
        order: { ...order, number: null },
        manual_total: false,
        combos: ['Familienkombi (erfunden)'],
      }),
    ).toBe('Eine Bestellung angelegt, mit Kombi Familienkombi (erfunden)');
  });

  const STEPS: Readonly<Record<OwnerLogOperatorStep, readonly [string, string]>> = {
    'order.acknowledged': ['Bestellung 0412 quittiert', 'Eine Bestellung quittiert'],
    'order.delivered': ['Bestellung 0412: Geliefert', 'Eine Bestellung: Geliefert'],
    'order.handed_over': ['Bestellung 0412: Übergeben', 'Eine Bestellung: Übergeben'],
    'order.note_changed': ['Notiz von Bestellung 0412 geändert', 'Notiz einer Bestellung geändert'],
    'order.time_changed': ['Zeit von Bestellung 0412 geändert', 'Zeit einer Bestellung geändert'],
    'order.delivery_address_completed': [
      'Adresse von Bestellung 0412 nachgetragen',
      'Adresse einer Bestellung nachgetragen',
    ],
    'order.reprint_decision': [
      'Frage nach einem neuen Bon beantwortet: Bestellung 0412',
      'Frage nach einem neuen Bon beantwortet: eine Bestellung',
    ],
    'order.reprinted': [
      'Bon von Bestellung 0412 nachgedruckt',
      'Bon einer Bestellung nachgedruckt',
    ],
    'order.changed_bon_requested': [
      'Geänderten Bon von Bestellung 0412 angefordert',
      'Geänderten Bon einer Bestellung angefordert',
    ],
    'consent.recorded': [
      'Frage „Adresse merken?“ beantwortet: Bestellung 0412',
      'Frage „Adresse merken?“ beantwortet: eine Bestellung',
    ],
  };

  it.each(OwnerLogOperatorStepSchema.options)(
    'has a sentence for the step %s of the operator, and opens its order',
    (type) => {
      const [numbered, unnumbered] = STEPS[type];
      expect(sentence({ type, order })).toBe(numbered);
      expect(sentence({ type, order: { ...order, number: null } })).toBe(unnumbered);
      expect(ownerLogOrderId({ type, order })).toBe(order.id);
    },
  );

  it('gives the order to open only for a row of an order', () => {
    expect(ownerLogOrderId({ type: 'order.created', order, manual_total: true, combos: [] })).toBe(
      order.id,
    );
    expect(ownerLogOrderId({ type: 'menu_item.archived', item: 'Pizza Hawaii' })).toBeNull();
  });
});

describe('ownerLogWho and ownerLogDay', () => {
  const jana: OwnerLogActor = { kind: 'staff', name: 'Jana', role: 'annahme' };

  it('names the person, or what acted instead', () => {
    expect(ownerLogWho(jana)).toBe('Jana');
    expect(ownerLogWho({ kind: 'staff', name: null, role: null })).toBe('Person');
    expect(ownerLogWho({ kind: 'system', name: null, role: null })).toBe('flovu');
    expect(ownerLogWho({ kind: 'device', name: null, role: null })).toBe('Gerät');
    expect(ownerLogWho({ kind: 'voice', name: null, role: null })).toBe('KI');
  });

  // ADR 0075 Punkt 3: Der Betreiber steht als „Betreiber“ im Protokoll und im Verlauf einer Bestellung, ohne Namen.
  it('names the operator as Betreiber, in the log and in the history of an order', () => {
    const operator = OwnerLogActorSchema.parse({ kind: 'operator', name: null, role: null });
    expect(ownerLogWho(operator)).toBe('Betreiber');
    expect(ownerOrderWho(operator)).toBe('Betreiber');
  });

  // ADR 0081 Punkt 1: Die Website ist ein eigener Akteur und steht als „Website“ da, im Protokoll und im Verlauf.
  it('names the website as Website, in the log and in the history of an order', () => {
    const website = OwnerLogActorSchema.parse({ kind: 'website', name: null, role: null });
    expect(ownerLogWho(website)).toBe('Website');
    expect(ownerOrderWho(website)).toBe('Website');
  });

  it('groups by the day in the time zone of the restaurant', () => {
    // 22:30 UTC ist in Berlin schon 00:30 am nächsten Tag.
    expect(ownerLogDay('2026-10-15T22:30:00.000Z', 'Europe/Berlin')).toBe('2026-10-16');
    expect(ownerLogDay('2026-10-15T21:30:00.000Z', 'Europe/Berlin')).toBe('2026-10-15');
  });
});

describe('ownerLogText for a single price turned into a size', () => {
  it('names the dish and the size, or what they were', () => {
    expect(
      sentence({ type: 'menu_item.price_size_assigned', item: 'Pizza Salami', size: 'groß' }),
    ).toBe('Einheitspreis von Pizza Salami gilt jetzt für Größe groß');
    expect(sentence({ type: 'menu_item.price_size_assigned', item: null, size: null })).toBe(
      'Einheitspreis von einem Artikel gilt jetzt für eine Größe',
    );
  });
});

describe('ownerLogText for a move that dropped prices', () => {
  it('names the sizes whose price fell away, or that one did', () => {
    expect(
      sentence({
        type: 'menu_item.details_changed',
        item: 'Pizza Salami',
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
        dropped_sizes: ['groß', 'Party'],
      }),
    ).toBe('Angaben von Pizza Salami geändert: Kategorie; Preis für groß und Party entfernt');
    expect(
      sentence({
        type: 'menu_item.details_changed',
        item: 'Pizza Salami',
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
        dropped_sizes: [null],
      }),
    ).toBe('Angaben von Pizza Salami geändert: Kategorie; Preis für eine Größe entfernt');
  });
});

describe('Speisekarte importiert', () => {
  it('nennt nur Anzahlen, in Einzahl und Mehrzahl, und lässt Leeres weg', () => {
    expect(
      sentence({
        type: 'menu.imported',
        categories: 12,
        sizes: 4,
        items: 150,
        ingredients: 30,
        extras: 20,
        choice_groups: 2,
        choices: 5,
      }),
    ).toBe(
      'Speisekarte importiert: 12 Kategorien, 4 Größen, 150 Gerichte, 30 Zutaten, 20 Extras, 2 Wahlgruppen, 5 Auswahlen',
    );
    expect(
      sentence({
        type: 'menu.imported',
        categories: 1,
        sizes: 1,
        items: 1,
        ingredients: 1,
        extras: 1,
        choice_groups: 1,
        choices: 1,
      }),
    ).toBe(
      'Speisekarte importiert: 1 Kategorie, 1 Größe, 1 Gericht, 1 Zutat, 1 Extra, 1 Wahlgruppe, 1 Auswahl',
    );
    expect(
      sentence({
        type: 'menu.imported',
        categories: 2,
        sizes: 0,
        items: 9,
        ingredients: 0,
        extras: 0,
        choice_groups: 0,
        choices: 0,
      }),
    ).toBe('Speisekarte importiert: 2 Kategorien, 9 Gerichte');
  });

  it('says that an offer was created, with its price, also when its name is gone', () => {
    expect(
      sentence({ type: 'menu_offer.created', offer: 'Pizzatag (erfunden)', price_cents: 700 }),
    ).toBe(`Angebot Pizzatag (erfunden) angelegt: ${formatCents(700)}`);
    expect(sentence({ type: 'menu_offer.created', offer: null, price_cents: 700 })).toBe(
      `Ein Angebot angelegt: ${formatCents(700)}`,
    );
  });

  const unchangedDishes = {
    name_changed: false,
    dishes_added: 0,
    dishes_removed: 0,
    dishes_resized: 0,
    exceptions_added: 0,
    exceptions_removed: 0,
  } as const;

  it('says how an offer was changed: the price with old and new value', () => {
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Pizzatag (erfunden)',
        ...unchangedDishes,
        price: { from_cents: 700, to_cents: 650 },
      }),
    ).toBe(`Angebot Pizzatag (erfunden) geändert: Preis ${formatCents(700)} → ${formatCents(650)}`);
  });

  it('sums up several changes of an offer briefly, with counts instead of dish names', () => {
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Pizzatag (erfunden)',
        ...unchangedDishes,
        name_changed: true,
        weekdays: { from: [1], to: [1, 5] },
        order_types: { from: ['delivery', 'pickup'], to: ['pickup'] },
        dishes_added: 2,
        dishes_removed: 1,
      }),
    ).toBe(
      'Angebot Pizzatag (erfunden) geändert: umbenannt, Tage Montag und Freitag, für Abholung, 2 Gerichte hinzugefügt, 1 Gericht entfernt',
    );
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: null,
        ...unchangedDishes,
        order_types: { from: ['pickup'], to: ['delivery', 'pickup', 'takeaway'] },
        exceptions_added: 1,
        exceptions_removed: 2,
      }),
    ).toBe(
      'Ein Angebot geändert: für alle Bestellarten, 1 Ausnahme hinzugefügt, 2 Ausnahmen zurückgenommen',
    );
    expect(sentence({ type: 'menu_offer.updated', offer: 'Pizzatag', ...unchangedDishes })).toBe(
      'Angebot Pizzatag geändert',
    );
  });

  // Feiertage (ADR 0065, Variante B): an oder ab, und eine leere Tagesliste ohne leere Aufzählung.
  it('says whether holidays were switched on or off, and an empty set of weekdays in words', () => {
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Sonntagspizza (erfunden)',
        ...unchangedDishes,
        weekdays: { from: [0], to: [] },
        holidays: { from: false, to: true },
      }),
    ).toBe('Angebot Sonntagspizza (erfunden) geändert: keine Wochentage mehr, an Feiertagen');
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Sonntagspizza (erfunden)',
        ...unchangedDishes,
        holidays: { from: true, to: false },
      }),
    ).toBe('Angebot Sonntagspizza (erfunden) geändert: nicht mehr an Feiertagen');
  });

  it('names an added and a removed holiday with weekday, date and label of today', () => {
    expect(
      sentence({ type: 'offer_holiday.added', holiday_date: '2026-12-25', label: 'Weihnachten' }),
    ).toBe('Feiertag Fr., 25.12. (Weihnachten) eingetragen');
    expect(
      sentence({ type: 'offer_holiday.removed', holiday_date: '2026-12-26', label: null }),
    ).toBe('Feiertag Sa., 26.12. entfernt');
  });

  it('names a single offer day as the only one', () => {
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Pizzatag (erfunden)',
        ...unchangedDishes,
        weekdays: { from: [1, 5], to: [1] },
      }),
    ).toBe('Angebot Pizzatag (erfunden) geändert: nur montags');
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Pizzatag (erfunden)',
        ...unchangedDishes,
        weekdays: { from: [1], to: [0] },
      }),
    ).toBe('Angebot Pizzatag (erfunden) geändert: nur sonntags');
  });

  it('names two order types with their purpose and dishes with other sizes as resized', () => {
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Lieblinge (erfunden)',
        ...unchangedDishes,
        order_types: { from: ['pickup'], to: ['delivery', 'pickup'] },
        dishes_added: 1,
        dishes_resized: 1,
      }),
    ).toBe(
      'Angebot Lieblinge (erfunden) geändert: für Lieferung und Abholung, 1 Gericht hinzugefügt, Größen bei 1 Gericht geändert',
    );
    expect(
      sentence({
        type: 'menu_offer.updated',
        offer: 'Lieblinge (erfunden)',
        ...unchangedDishes,
        dishes_resized: 2,
      }),
    ).toBe('Angebot Lieblinge (erfunden) geändert: Größen bei 2 Gerichten geändert');
  });

  it('says that an offer was switched on or off, or removed', () => {
    expect(
      sentence({ type: 'menu_offer.active_changed', offer: 'Pizzatag (erfunden)', active: false }),
    ).toBe('Angebot Pizzatag (erfunden) ausgeschaltet');
    expect(sentence({ type: 'menu_offer.active_changed', offer: null, active: true })).toBe(
      'Ein Angebot eingeschaltet',
    );
    expect(sentence({ type: 'menu_offer.archived', offer: 'Pizzatag (erfunden)' })).toBe(
      'Angebot Pizzatag (erfunden) entfernt',
    );
    expect(sentence({ type: 'menu_offer.archived', offer: null })).toBe('Ein Angebot entfernt');
  });
});
