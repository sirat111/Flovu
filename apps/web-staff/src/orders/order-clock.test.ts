import { describe, expect, it } from 'vitest';
import { dueSoonText, timeMarksOf } from './order-clock';

// Faelligkeit an der Uhr des Servers messen (FA-05-T19, T20): `due_at` und die Uhr kommen vom Server, hier wird
// nur verglichen. Eine heute faellige Vorbestellung wird im Fenster vor der Wunschzeit hervorgehoben, eine fuer
// morgen nie. Eine Bestellung ohne Zeit traegt keine Marke.

const DAY = '2026-11-04';
const NOW = Date.parse('2026-11-04T18:00:00.000Z');
const CLOCK = { nowMs: NOW, highlightMinutes: 30 };

function order(dueInMinutes: number | null, extra: { is_preorder?: boolean; day?: string } = {}) {
  return {
    due_at: dueInMinutes === null ? null : new Date(NOW + dueInMinutes * 60_000).toISOString(),
    is_preorder: extra.is_preorder ?? false,
    business_date: extra.day ?? DAY,
  };
}

describe('timeMarksOf', () => {
  it('a pre-order due in 25 minutes is highlighted', () => {
    expect(timeMarksOf(order(25, { is_preorder: true }), CLOCK, DAY)).toEqual({
      later: false,
      overdueMinutes: 0,
      soonMinutes: 25,
    });
  });

  it('highlights exactly at the window and not a minute before', () => {
    expect(timeMarksOf(order(30, { is_preorder: true }), CLOCK, DAY).soonMinutes).toBe(30);
    expect(timeMarksOf(order(31, { is_preorder: true }), CLOCK, DAY).soonMinutes).toBeNull();
  });

  it('follows the window of the restaurant', () => {
    const clock = { nowMs: NOW, highlightMinutes: 45 };
    expect(timeMarksOf(order(40, { is_preorder: true }), clock, DAY).soonMinutes).toBe(40);
  });

  it('a pre-order for tomorrow is later and never highlighted', () => {
    expect(timeMarksOf(order(25, { is_preorder: true, day: '2026-11-05' }), CLOCK, DAY)).toEqual({
      later: true,
      overdueMinutes: 0,
      soonMinutes: null,
    });
  });

  it('an immediate order is never highlighted, it only runs over', () => {
    expect(timeMarksOf(order(10), CLOCK, DAY)).toEqual({
      later: false,
      overdueMinutes: 0,
      soonMinutes: null,
    });
    expect(timeMarksOf(order(-12), CLOCK, DAY).overdueMinutes).toBe(12);
  });

  it('a pre-order past its time runs over as well', () => {
    expect(timeMarksOf(order(-3, { is_preorder: true }), CLOCK, DAY)).toEqual({
      later: false,
      overdueMinutes: 3,
      soonMinutes: null,
    });
  });

  it('without a time or a clock there is no mark', () => {
    expect(timeMarksOf(order(null), CLOCK, DAY)).toEqual({
      later: false,
      overdueMinutes: 0,
      soonMinutes: null,
    });
    expect(timeMarksOf(order(-12), undefined, DAY).overdueMinutes).toBe(0);
  });
});

describe('dueSoonText', () => {
  it('names the minutes, and says now at zero', () => {
    expect(dueSoonText(25)).toBe('in 25 Min fällig');
    expect(dueSoonText(0)).toBe('jetzt fällig');
  });
});
