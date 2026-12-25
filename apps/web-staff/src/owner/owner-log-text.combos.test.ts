import { describe, expect, it } from 'vitest';
import type { OwnerLogChange } from '@fluvo/schemas';
import { ownerLogText } from './owner-log-text';

// Kombis im Protokoll (ADR 0065, Nachtrag 2026-11-19): ersetzte Bestandteile einer Kombi und die Kombis einer
// angelegten oder geänderten Bestellung als Text, mit dem heutigen Namen; nie ein Betrag. Erfundene Namen.

const order = { id: 'bbbbbbbb-0000-4000-8000-000000000012', number: '0412' };

const unchanged = {
  name_changed: false,
  dishes_added: 0,
  dishes_removed: 0,
  dishes_resized: 0,
  exceptions_added: 0,
  exceptions_removed: 0,
} as const;

describe('ownerLogText for a combo offer', () => {
  it('says that the components of a combo were replaced', () => {
    const change: OwnerLogChange = {
      type: 'menu_offer.updated',
      offer: 'Familienkombi (erfunden)',
      ...unchanged,
      components_changed: true,
    };
    expect(ownerLogText(change)).toBe(
      'Angebot Familienkombi (erfunden) geändert: Bestandteile geändert',
    );
  });

  it('says nothing about components when they stayed', () => {
    const change: OwnerLogChange = {
      type: 'menu_offer.updated',
      offer: 'Familienkombi (erfunden)',
      ...unchanged,
      name_changed: true,
      components_changed: false,
    };
    expect(ownerLogText(change)).toBe('Angebot Familienkombi (erfunden) geändert: umbenannt');
  });
});

describe('ownerLogText for an order with combos', () => {
  it('names the combo of an order with a manual total', () => {
    const change: OwnerLogChange = {
      type: 'order.created',
      order,
      manual_total: true,
      combos: ['Familienkombi (erfunden)'],
    };
    expect(ownerLogText(change)).toBe(
      'Gesamtpreis von Bestellung 0412 von Hand gesetzt, mit Kombi Familienkombi (erfunden)',
    );
  });

  it('names several combos of an amended order once each, with their count', () => {
    const change: OwnerLogChange = {
      type: 'order.amended',
      order,
      revision: 2,
      manual_total_cleared: false,
      combos: ['Familienkombi (erfunden)', 'Pizza-Abend (erfunden)', 'Familienkombi (erfunden)'],
    };
    expect(ownerLogText(change)).toBe(
      'Bestellung 0412 geändert (Fassung 2), mit 3 Kombis (Familienkombi (erfunden) und Pizza-Abend (erfunden))',
    );
  });

  it('says “a combo” when its name can no longer be read', () => {
    const one: OwnerLogChange = {
      type: 'order.created',
      order,
      manual_total: true,
      combos: [null],
    };
    expect(ownerLogText(one)).toBe(
      'Gesamtpreis von Bestellung 0412 von Hand gesetzt, mit einer Kombi',
    );
    const two: OwnerLogChange = {
      type: 'order.amended',
      order,
      revision: 3,
      manual_total_cleared: true,
      combos: [null, null],
    };
    expect(ownerLogText(two)).toBe(
      'Bestellung 0412 geändert (Fassung 3), Gesamtpreis von Hand entfallen, mit 2 Kombis',
    );
  });
});
