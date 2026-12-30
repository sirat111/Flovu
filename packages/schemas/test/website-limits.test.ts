import {
  DEFAULT_WEBSITE_ORDER_LIMITS,
  MAX_ORDER_TOTAL_CENTS,
  MAX_WEBSITE_OPEN_PER_PHONE,
  MAX_WEBSITE_WAITING,
  SetWebsiteOrderLimitsInputSchema,
  TenantWebsiteLimitsChangedPayloadSchema,
  WebsiteOrderLimitsSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Grenzen fuer unbezahlte Bestellungen der Website als Einstellung je Restaurant (ADR 0081 Punkt 6). Alle drei Werte sind
// Pflicht, damit ein Formular nie still einen verliert; die Obergrenzen fangen nur Tippfehler ab. Erfundene Werte.

const LARGEST = {
  max_total_cents: MAX_ORDER_TOTAL_CENTS,
  max_open_per_phone: MAX_WEBSITE_OPEN_PER_PHONE,
  max_waiting: MAX_WEBSITE_WAITING,
};

describe('the bounds of the website limits', () => {
  it('reach up to the highest order total and 100 orders', () => {
    expect(LARGEST).toEqual({
      max_total_cents: 1_000_000,
      max_open_per_phone: 100,
      max_waiting: 100,
    });
    expect(WebsiteOrderLimitsSchema.parse(LARGEST)).toEqual(LARGEST);
  });

  it.each(['max_total_cents', 'max_open_per_phone', 'max_waiting'] as const)(
    'refuse %s above its bound',
    (field) => {
      const over = { ...DEFAULT_WEBSITE_ORDER_LIMITS, [field]: LARGEST[field] + 1 };
      expect(WebsiteOrderLimitsSchema.safeParse(over).success).toBe(false);
    },
  );
});

describe('a change of the website limits', () => {
  const change = {
    ...DEFAULT_WEBSITE_ORDER_LIMITS,
    role: 'owner',
    actor: 'user:0a11ce00-0000-4000-8000-000000000701',
  };

  it('needs all three values, role and actor', () => {
    expect(SetWebsiteOrderLimitsInputSchema.safeParse(change).success).toBe(true);
    for (const field of Object.keys(change)) {
      const missing = Object.fromEntries(Object.entries(change).filter(([key]) => key !== field));
      expect(SetWebsiteOrderLimitsInputSchema.safeParse(missing).success, field).toBe(false);
    }
  });

  it('refuses an unknown field and a value beyond its bound', () => {
    expect(SetWebsiteOrderLimitsInputSchema.safeParse({ ...change, x: 1 }).success).toBe(false);
    expect(SetWebsiteOrderLimitsInputSchema.safeParse({ ...change, max_waiting: 0 }).success).toBe(
      false,
    );
  });
});

describe('the event of a change', () => {
  it('names old and new value of what changed, and nothing else', () => {
    const payload = { max_waiting: { from: 10, to: 5 } };
    expect(TenantWebsiteLimitsChangedPayloadSchema.safeParse(payload).success).toBe(true);
    expect(TenantWebsiteLimitsChangedPayloadSchema.safeParse({}).success).toBe(false);
    expect(
      TenantWebsiteLimitsChangedPayloadSchema.safeParse({ ...payload, name: 'x' }).success,
    ).toBe(false);
  });

  it('stays readable when the bounds change later', () => {
    const payload = { max_waiting: { from: 5_000, to: 5 } };
    expect(TenantWebsiteLimitsChangedPayloadSchema.safeParse(payload).success).toBe(true);
  });
});
