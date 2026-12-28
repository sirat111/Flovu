import {
  DEFAULT_LARGE_ORDER_LEAD_HOURS,
  DEFAULT_LARGE_ORDER_THRESHOLD_ITEMS,
  LargeOrderSettingsSchema,
  SetLargeOrderSettingsInputSchema,
  TenantLargeOrderChangedPayloadSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Grossbestellung am Telefon (FA-01 9b): ab wie vielen Artikeln die KI uebergibt und mit wie viel Vorlauf sie eine
// grosse Vorbestellung doch selbst annimmt. Beides je Restaurant, beides Pflicht, damit ein Formular nie still einen
// Wert verliert. Erfundene Werte.

describe('large order settings', () => {
  it('start at 30 items and 24 hours', () => {
    expect(DEFAULT_LARGE_ORDER_THRESHOLD_ITEMS).toBe(30);
    expect(DEFAULT_LARGE_ORDER_LEAD_HOURS).toBe(24);
  });

  it.each([
    [1, 1],
    [30, 24],
    [200, 168],
  ])('take %i items and %i hours', (threshold_items, lead_hours) => {
    expect(LargeOrderSettingsSchema.parse({ threshold_items, lead_hours })).toEqual({
      threshold_items,
      lead_hours,
    });
  });

  it.each([
    ['no item at all', { threshold_items: 0, lead_hours: 24 }],
    ['more than 200 items', { threshold_items: 201, lead_hours: 24 }],
    ['half an item', { threshold_items: 30.5, lead_hours: 24 }],
    ['a number as text', { threshold_items: '30', lead_hours: 24 }],
    ['no lead time', { threshold_items: 30, lead_hours: 0 }],
    ['more than the week a pre-order reaches', { threshold_items: 30, lead_hours: 169 }],
    ['a missing lead time', { threshold_items: 30 }],
    ['a missing threshold', { lead_hours: 24 }],
    ['an unknown field', { threshold_items: 30, lead_hours: 24, enabled: false }],
  ])('refuse %s', (_label, value) => {
    expect(LargeOrderSettingsSchema.safeParse(value).success).toBe(false);
  });

  it('need role and actor for a change', () => {
    const values = { threshold_items: 40, lead_hours: 48 };
    expect(SetLargeOrderSettingsInputSchema.safeParse(values).success).toBe(false);
    expect(
      SetLargeOrderSettingsInputSchema.safeParse({
        ...values,
        role: 'owner',
        actor: 'user:0a11ce00-0000-4000-8000-000000000501',
      }).success,
    ).toBe(true);
  });
});

describe('the event of a change', () => {
  it('names old and new value of what changed, and nothing else', () => {
    expect(
      TenantLargeOrderChangedPayloadSchema.safeParse({ threshold_items: { from: 30, to: 40 } })
        .success,
    ).toBe(true);
    expect(TenantLargeOrderChangedPayloadSchema.safeParse({}).success).toBe(false);
    expect(
      TenantLargeOrderChangedPayloadSchema.safeParse({
        threshold_items: { from: 30, to: 40 },
        name: 'x',
      }).success,
    ).toBe(false);
  });

  it('stays readable when the bounds change later', () => {
    expect(
      TenantLargeOrderChangedPayloadSchema.safeParse({ lead_hours: { from: 500, to: 24 } }).success,
    ).toBe(true);
  });
});
