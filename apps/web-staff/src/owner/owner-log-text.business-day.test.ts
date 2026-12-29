import { describe, expect, it } from 'vitest';
import { ReopenReasonSchema, type OwnerLogChange } from '@fluvo/schemas';
import { ownerLogText } from './owner-log-text';

// Die Zeilen des Protokolls zum Tagesabschluss und seinem Wieder-Öffnen (ADR 0082): der Geschäftstag und der Grund in
// Worten, nie ein Code oder eine Kennung.

const DAY = '2026-11-07';

describe('ownerLogText for closing and reopening a business day', () => {
  it('names the closed day', () => {
    const change: OwnerLogChange = { type: 'business_day.closed', business_date: DAY };
    expect(ownerLogText(change)).toBe('Geschäftstag Sa., 7.11. abgeschlossen');
  });

  it('names the reopened day and the reason', () => {
    const change: OwnerLogChange = {
      type: 'business_day.reopened',
      business_date: DAY,
      reason: 'closed_by_mistake',
    };
    expect(ownerLogText(change)).toBe(
      'Geschäftstag Sa., 7.11. wieder geöffnet: Aus Versehen abgeschlossen',
    );
  });

  it.each(ReopenReasonSchema.options)('says the reason %s in words, never as a code', (reason) => {
    const text = ownerLogText({ type: 'business_day.reopened', business_date: DAY, reason });
    expect(text).toMatch(/^Geschäftstag Sa\., 7\.11\. wieder geöffnet: \S/);
    expect(text).not.toContain(reason);
  });
});
