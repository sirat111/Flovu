import { describe, expect, it } from 'vitest';
// Der Geschaeftstag einer Bestellung (ADR 0065 Punkt 5): ohne Wunschzeit der laufende Geschaeftstag, mit Wunschzeit
// der Geschaeftstag der Wunschzeit, in der Vorschau mit Datum ohne Uhrzeit das gewaehlte Datum. Derselbe Wert ist
// `orders.business_date` und der Tag, nach dem ein Tagespreis gilt. Uhr wird hereingereicht.
import type { RequestedTimeDraft } from '@fluvo/schemas';
import { orderBusinessDateOf, requestedScheduleOf } from '../src/order-time.js';

const TZ = 'Europe/Berlin';
const CUTOFF = '04:00';
// November 2026 = MEZ (UTC+1); 2026-11-14 ist ein Samstag, 2026-11-15 ein Sonntag, 2026-11-16 ein Montag.
const SATURDAY_NOON = new Date('2026-11-14T11:00:00.000Z');

// Wie in `createOrder`: der Zeitplan wird einmal bestimmt und dann hereingereicht.
function dayOf(requested: RequestedTimeDraft | undefined, now: Date, cutoff: string): string {
  return orderBusinessDateOf(requestedScheduleOf(requested, TZ, now), TZ, now, cutoff);
}

describe('orderBusinessDateOf', () => {
  it('counts an order at Sunday 00:30 without requested time to Saturday', () => {
    // 2026-11-14T23:30Z == Sonntag 00:30 MEZ, vor der Tagesgrenze 04:00.
    expect(dayOf(undefined, new Date('2026-11-14T23:30:00.000Z'), CUTOFF)).toBe('2026-11-14');
  });

  it('counts an order at Sunday 05:00 without requested time to Sunday', () => {
    expect(dayOf(undefined, new Date('2026-11-15T04:00:00.000Z'), CUTOFF)).toBe('2026-11-15');
  });

  it('honours the tenant cutoff', () => {
    // Sonntag 02:30 MEZ: mit Grenze 02:00 schon Sonntag, mit 04:00 noch Samstag.
    const now = new Date('2026-11-15T01:30:00.000Z');
    expect(dayOf(undefined, now, '02:00')).toBe('2026-11-15');
    expect(dayOf(undefined, now, '04:00')).toBe('2026-11-14');
  });

  it('takes the business day of the requested time', () => {
    expect(dayOf({ date: '2026-11-16', time: '18:00' }, SATURDAY_NOON, CUTOFF)).toBe('2026-11-16');
  });

  it('counts a requested time before the cutoff to the previous day', () => {
    expect(
      dayOf({ date: '2026-11-15', time: '01:30' }, new Date('2026-11-13T11:00:00.000Z'), CUTOFF),
    ).toBe('2026-11-14');
  });

  it('takes the chosen date while the time is still missing', () => {
    expect(dayOf({ date: '2026-11-16', time: null }, SATURDAY_NOON, CUTOFF)).toBe('2026-11-16');
  });

  it('falls back to the running business day for a requested time in the past', () => {
    // Die Wunschzeit wird abgelehnt; der Tag bleibt der laufende, wie fuer das Tagesabschluss-Tor.
    expect(dayOf({ date: '2026-11-14', time: '09:00' }, SATURDAY_NOON, CUTOFF)).toBe('2026-11-14');
    expect(
      dayOf({ date: '2026-11-14', time: '09:00' }, new Date('2026-11-15T01:00:00.000Z'), CUTOFF),
    ).toBe('2026-11-14');
  });

  it('stays on the calendar day across the spring daylight saving change', () => {
    // 2026-03-29 springt Europe/Berlin um 02:00 auf 03:00. 01:30Z == 03:30 MESZ, vor 04:00 → Samstag.
    expect(dayOf(undefined, new Date('2026-03-29T01:30:00.000Z'), CUTOFF)).toBe('2026-03-28');
    // 02:00Z == 04:00 MESZ → Sonntag.
    expect(dayOf(undefined, new Date('2026-03-29T02:00:00.000Z'), CUTOFF)).toBe('2026-03-29');
  });

  it('stays on the calendar day across the autumn daylight saving change', () => {
    // 2026-10-25 stellt Europe/Berlin um 03:00 auf 02:00 zurueck. 03:30 MEZ liegt vor 04:00 → Samstag.
    const now = new Date('2026-10-24T10:00:00.000Z');
    expect(dayOf({ date: '2026-10-25', time: '03:30' }, now, CUTOFF)).toBe('2026-10-24');
    expect(dayOf({ date: '2026-10-25', time: '04:00' }, now, CUTOFF)).toBe('2026-10-25');
  });
});
