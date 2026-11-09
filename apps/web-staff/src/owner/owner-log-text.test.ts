import { describe, expect, it } from 'vitest';
import type { OwnerLogActor, OwnerLogChange } from '@fluvo/schemas';
import { formatBusinessDay, formatCents } from '../orders/format';
import { ownerLogDay, ownerLogText, ownerLogWho } from './owner-log-text';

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

describe('ownerLogWho and ownerLogDay', () => {
  const jana: OwnerLogActor = { kind: 'staff', name: 'Jana', role: 'annahme' };

  it('names the person, or what acted instead', () => {
    expect(ownerLogWho(jana)).toBe('Jana');
    expect(ownerLogWho({ kind: 'staff', name: null, role: null })).toBe('Person');
    expect(ownerLogWho({ kind: 'system', name: null, role: null })).toBe('fluvo');
    expect(ownerLogWho({ kind: 'device', name: null, role: null })).toBe('Gerät');
    expect(ownerLogWho({ kind: 'voice', name: null, role: null })).toBe('KI');
  });

  it('groups by the day in the time zone of the restaurant', () => {
    // 22:30 UTC ist in Berlin schon 00:30 am nächsten Tag.
    expect(ownerLogDay('2026-10-15T22:30:00.000Z', 'Europe/Berlin')).toBe('2026-10-16');
    expect(ownerLogDay('2026-10-15T21:30:00.000Z', 'Europe/Berlin')).toBe('2026-10-15');
  });
});
