import {
  isMenuEventType,
  markedMenuEventTypes,
  marksMenuEvent,
  menuEventEffect,
  type MenuEventEffect,
  type MenuEventType,
} from '@fluvo/module-voice';
import { OrderEventTypeSchema } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Feste, vollstaendige Einteilung der Kartenereignisse (ADR 0068 Punkt 6): Markiert wird, was die Namen aendern kann, die
// die KI hoeren soll — Gerichte anlegen, archivieren, zurueckholen, umbenennen oder umhaengen; Groessen und ihre Zuordnung,
// Wahlen, Extras, Kategorien, ein Import und Angebote (Kombis tragen Namen). Ein Preis markiert nur, wenn eine Größe
// eines Gerichts ihren ersten Preis bekommt (`from` ist leer): Erst dann trägt ein Gericht die Größe, und ihr Name kommt
// in die Liste. Nichts tun ein geänderter Preis, Verfuegbarkeit, Allergene, Steuersatz, Zutaten (gehen nie zum Anbieter)
// und die reine Reihenfolge. Taucht im Kern eine neue Kartenereignis-Art auf, wird dieser Test rot, bis sie eingeteilt
// ist.

const EXPECTED: Readonly<Record<MenuEventType, MenuEventEffect>> = {
  'menu_item.created': 'mark',
  'menu_item.archived': 'mark',
  'menu_item.restored': 'mark',
  'menu_item.details_changed': 'mark',
  'menu_item.price_removed': 'mark',
  'menu_item.price_size_assigned': 'mark',
  'menu_item.price_changed': 'mark_new_price',
  'menu_item.allergens_changed': 'ignore',
  'menu_item.tax_rate_changed': 'ignore',
  'menu_item.availability_changed': 'ignore',
  'menu_ingredient.created': 'ignore',
  'menu_ingredient.updated': 'ignore',
  'menu_ingredient.archived': 'ignore',
  'menu_option.created': 'mark',
  'menu_option.archived': 'mark',
  'menu_option.restored': 'mark',
  'menu_option.price_changed': 'ignore',
  'menu_category.created': 'mark',
  'menu_category.renamed': 'mark',
  'menu_category.archived': 'mark',
  'menu_category.moved': 'ignore',
  'menu_category_size.created': 'mark',
  'menu_category_size.renamed': 'mark',
  'menu_category_size.archived': 'mark',
  'menu_category_size.moved': 'ignore',
  'menu_choice_group.created': 'mark',
  'menu_choice_group.renamed': 'mark',
  'menu_choice_group.archived': 'mark',
  'menu_choice.created': 'mark',
  'menu_choice.updated': 'mark',
  'menu_choice.archived': 'mark',
  'menu.imported': 'mark',
  'menu_offer.created': 'mark',
  'menu_offer.updated': 'mark',
  'menu_offer.active_changed': 'mark',
  'menu_offer.archived': 'mark',
};

// Alle Kartenereignis-Arten, die der Kern heute kennt: was mit `menu_` oder `menu.` beginnt.
const MENU_TYPES = OrderEventTypeSchema.options.filter((type) => /^menu[._]/.test(type));

describe('menu event classification', () => {
  it('knows every menu event type of the core, and no other', () => {
    expect(MENU_TYPES.filter((type) => isMenuEventType(type))).toEqual(MENU_TYPES);
    expect(
      OrderEventTypeSchema.options.filter(
        (type) => !MENU_TYPES.includes(type) && isMenuEventType(type),
      ),
    ).toEqual([]);
  });

  it('this test classifies every menu event type of the core, so a new one is noticed', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...MENU_TYPES].sort());
  });

  it.each(Object.entries(EXPECTED))('classifies %s as %s', (type, effect) => {
    const parsed = OrderEventTypeSchema.parse(type);
    if (!isMenuEventType(parsed)) throw new Error(`Testaufbau: ${type} ist keine Kartenart`);
    expect(menuEventEffect(parsed)).toBe(effect);
  });

  it('lists the marking types in the order of the schema', () => {
    const effects = new Map<string, MenuEventEffect>(Object.entries(EXPECTED));
    expect(markedMenuEventTypes()).toEqual(
      MENU_TYPES.filter((type) => effects.get(type) !== 'ignore'),
    );
  });
});

const ITEM = '0a000000-0000-4000-8000-0000000000a1';
const VARIANT = '0a000000-0000-4000-8000-0000000000b1';

describe('whether a menu event marks', () => {
  it.each([
    [
      'a size that gets its first price',
      { item_id: ITEM, variant_id: VARIANT, from: null, to: 1190 },
      true,
    ],
    ['a price that changes', { item_id: ITEM, variant_id: VARIANT, from: 1190, to: 1290 }, false],
    ['a price whose content cannot be read', { item_id: ITEM }, true],
  ] as const)('menu_item.price_changed for %s: %s', (_label, payload, marks) => {
    expect(marksMenuEvent({ type: 'menu_item.price_changed', payload })).toBe(marks);
  });

  it('a marking type marks whatever its content, an ignored one never', () => {
    expect(marksMenuEvent({ type: 'menu_item.details_changed', payload: {} })).toBe(true);
    expect(marksMenuEvent({ type: 'menu_item.availability_changed', payload: {} })).toBe(false);
    expect(marksMenuEvent({ type: 'order.created', payload: {} })).toBe(false);
  });
});
