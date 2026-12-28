import { describe, expect, it } from 'vitest';
import { largeOrderVerdict } from '../src/large-order-rule.js';

// Grossbestellung am Telefon (FA-01 9b): Mehr Artikel als die Grenze nimmt die KI nur mit genug Vorlauf selbst an.
// Gezaehlt werden Stuecke: jede Position mit ihrer Menge, Getraenke und Kombi-Teile auch, Extras nicht.

const NOW = new Date('2026-10-24T16:00:00.000Z');
const BOUNDS = { threshold_items: 30, lead_hours: 24 };
const hoursLater = (hours: number, minutes = 0): Date =>
  new Date(NOW.getTime() + (hours * 60 + minutes) * 60_000);
const items = (...quantities: number[]) => quantities.map((quantity) => ({ quantity }));

describe('a large order on the phone', () => {
  it('begins above the threshold, not at it', () => {
    const verdict = (...quantities: number[]) =>
      largeOrderVerdict({ items: items(...quantities), requestedAt: null }, BOUNDS, NOW);
    expect(verdict(30)).toBe('accepted');
    expect(verdict(31)).toBe('needs_human');
  });

  it('counts pieces over all positions, not positions', () => {
    const verdict = (...quantities: number[]) =>
      largeOrderVerdict({ items: items(...quantities), requestedAt: null }, BOUNDS, NOW);
    expect(verdict(10, 10, 10)).toBe('accepted');
    expect(verdict(10, 10, 10, 1)).toBe('needs_human');
  });

  it('counts no extras', () => {
    const topped = Array.from({ length: 30 }, () => ({ quantity: 1, option_ids: ['x', 'y'] }));
    expect(largeOrderVerdict({ items: topped, requestedAt: null }, BOUNDS, NOW)).toBe('accepted');
  });

  it('is accepted as a pre-order with the lead time, to the minute', () => {
    const verdict = (requestedAt: Date) =>
      largeOrderVerdict({ items: items(31), requestedAt }, BOUNDS, NOW);
    expect(verdict(hoursLater(24))).toBe('accepted');
    expect(verdict(hoursLater(23, 59))).toBe('needs_human');
  });

  it('needs no lead time for a small pre-order', () => {
    const order = { items: items(30), requestedAt: hoursLater(1) };
    expect(largeOrderVerdict(order, BOUNDS, NOW)).toBe('accepted');
  });

  it('goes by the bounds of the restaurant', () => {
    const own = { threshold_items: 5, lead_hours: 48 };
    const order = (quantity: number, requestedAt: Date | null) => ({
      items: items(quantity),
      requestedAt,
    });
    expect(largeOrderVerdict(order(5, null), own, NOW)).toBe('accepted');
    expect(largeOrderVerdict(order(6, null), own, NOW)).toBe('needs_human');
    expect(largeOrderVerdict(order(6, hoursLater(47)), own, NOW)).toBe('needs_human');
    expect(largeOrderVerdict(order(6, hoursLater(48)), own, NOW)).toBe('accepted');
  });
});
