import { describe, expect, it } from 'vitest';
// Gelesene Kombi-Zeilen einer Fassung (ADR 0065, Nachtrag 2026-11-19): Eine Kombi-Zeile traegt Kartenpreis und Gruppe,
// aber kein Angebot; Angebot und Name stehen nur an der Gruppe. Beim Lesen der Fassung muss jede Gruppe Zeilen haben,
// ihre Anteile ergeben genau den Kombipreis und ihre Kartenpreise genau die gespeicherte Summe. Sonst ist das eine
// verletzte Invariante; die Meldung nennt keine Inhalte. Erfundene Werte.
import {
  checkRevisionCombos,
  frozenComboOf,
  frozenOfferOf,
  type RevisionComboGroup,
} from '../src/order-revision-write.js';

const OFFER = '55555555-5555-4555-8555-555555555555';
const NAME = 'Pizza-Duo (erfunden)';

const group: RevisionComboGroup = {
  group_no: 1,
  offer_id: OFFER,
  name: NAME,
  combo_price_cents: 1500,
  list_price_sum_cents: 1800,
};

const bound = (unit: number, list: number, groupNo = 1) => ({
  quantity: 1,
  unit_price_cents: unit,
  combo: { group_no: groupNo, list_price_cents: list },
});
const free = { quantity: 2, unit_price_cents: 300, combo: null };

describe('the frozen price columns of a line', () => {
  const columns = {
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: 1000,
    unit_price_cents: 834,
    combo_group_no: 1,
  };

  it('reads a combo line as bound to its group, without an offer', () => {
    expect(frozenOfferOf(columns)).toBeNull();
    expect(frozenComboOf(columns)).toEqual({ group_no: 1, list_price_cents: 1000 });
  });

  it('reads a share equal to the menu price', () => {
    expect(frozenComboOf({ ...columns, unit_price_cents: 1000 })).toEqual({
      group_no: 1,
      list_price_cents: 1000,
    });
  });

  it('reads a line without group as no combo', () => {
    expect(frozenComboOf({ ...columns, list_price_cents: null, combo_group_no: null })).toBeNull();
  });

  it.each([
    ['without a menu price', { list_price_cents: null }],
    ['with a share above the menu price', { unit_price_cents: 1001 }],
    ['with an offer', { offer_id: OFFER, offer_name_snapshot: NAME }],
  ])('rejects a combo line %s', (_name, change) => {
    const broken = { ...columns, ...change };
    expect(() => frozenComboOf(broken)).toThrow('invariant');
    expect(() => frozenOfferOf(broken)).toThrow('invariant');
  });
});

describe('the combo groups of a revision', () => {
  it('accepts groups whose shares and menu prices add up', () => {
    expect(() =>
      checkRevisionCombos([group], [bound(834, 1000), free, bound(666, 800)]),
    ).not.toThrow();
  });

  it('accepts a revision without combos', () => {
    expect(() => checkRevisionCombos([], [free])).not.toThrow();
  });

  it.each([
    ['shares above the combo price', [bound(835, 1000), bound(666, 800)], [group]],
    ['menu prices off the stored sum', [bound(834, 1000), bound(666, 900)], [group]],
    [
      'a group without lines',
      [bound(834, 1000), bound(666, 800)],
      [group, { ...group, group_no: 2 }],
    ],
    ['a line of a missing group', [bound(834, 1000), bound(666, 800), bound(10, 20, 3)], [group]],
    [
      'a bound line with two pieces',
      [{ ...bound(834, 1000), quantity: 2 }, bound(666, 800)],
      [group],
    ],
  ])('rejects %s without naming any content', (_name, lines, groups) => {
    let message = '';
    try {
      checkRevisionCombos(groups, lines);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('invariant');
    expect(message).not.toContain(NAME);
    expect(message).not.toContain(OFFER);
    expect(message).not.toMatch(/\d{3}/);
  });
});
