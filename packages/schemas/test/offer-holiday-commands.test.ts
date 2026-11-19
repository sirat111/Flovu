import {
  AddOfferHolidayBodySchema,
  AddOfferHolidayInputSchema,
  AddOfferHolidayResponseSchema,
  CLIENT_API_ROUTES,
  latestOfferHolidayDate,
  MAX_OFFER_HOLIDAY_LABEL_LENGTH,
  OfferHolidayEventPayloadSchema,
  OfferHolidayRejectionResponseSchema,
  OwnerLogChangeSchema,
  OwnerOffersResponseSchema,
  RemoveOfferHolidayInputSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Feiertage fuer Angebote (ADR 0065, Variante B): Der Inhaber traegt ein Datum ein und entfernt es wieder. Rolle und
// Akteur setzt die aufrufende Schicht, der Koerper kennt sie nicht (`.strict()`). Die Bezeichnung ist freiwillig,
// zugeschnitten und hoechstens 60 Zeichen lang; leer heisst ohne. Ereignisse tragen nur Kennung und Datum, nie die
// Bezeichnung (ADR 0052). Erfundene Werte.

const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000182';
const SESSION = { role: 'owner', actor: ACTOR } as const;
const HOLIDAY = '77777777-7777-4777-8777-777777777901';
const BODY = {
  holiday_date: '2026-12-25',
  label: 'Weihnachten (erfunden)',
  idempotency_key: 'holiday-add-0001',
} as const;

describe('AddOfferHolidayInputSchema', () => {
  it('accepts a date with and without a label, and without a key', () => {
    expect(AddOfferHolidayInputSchema.parse({ ...SESSION, ...BODY })).toEqual({
      ...SESSION,
      ...BODY,
    });
    const { label: _label, idempotency_key: _key, ...bare } = BODY;
    expect(AddOfferHolidayInputSchema.parse({ ...SESSION, ...bare }).label).toBeUndefined();
    expect(AddOfferHolidayInputSchema.parse({ ...SESSION, ...BODY, label: null }).label).toBeNull();
  });

  it.each<[string, string, string | null]>([
    ['trims the edges', '  Ostermontag  ', 'Ostermontag'],
    ['joins spaces inside', 'Tag   der   Einheit', 'Tag der Einheit'],
    ['turns a blank label into none', '   ', null],
    ['turns an empty label into none', '', null],
  ])('%s', (_case, raw, expected) => {
    expect(AddOfferHolidayInputSchema.parse({ ...SESSION, ...BODY, label: raw }).label).toBe(
      expected,
    );
  });

  it('allows 60 characters after trimming and rejects 61', () => {
    const sixty = 'x'.repeat(MAX_OFFER_HOLIDAY_LABEL_LENGTH);
    expect(
      AddOfferHolidayInputSchema.parse({ ...SESSION, ...BODY, label: ` ${sixty} ` }).label,
    ).toBe(sixty);
    expect(
      AddOfferHolidayInputSchema.safeParse({ ...SESSION, ...BODY, label: `${sixty}x` }).success,
    ).toBe(false);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a date that is not a date', { holiday_date: '2026-02-30' }],
    ['a date with a time', { holiday_date: '2026-12-25T10:00:00Z' }],
    ['no date', { holiday_date: undefined }],
    ['a control character in the label', { label: 'Weih\u0007nachten' }],
    ['an unknown role', { role: 'driver' }],
    ['an unknown field', { tenant_id: HOLIDAY }],
  ])('rejects %s', (_case, change) => {
    expect(AddOfferHolidayInputSchema.safeParse({ ...SESSION, ...BODY, ...change }).success).toBe(
      false,
    );
  });
});

describe('AddOfferHolidayBodySchema', () => {
  it('requires the key and knows neither role nor actor', () => {
    expect(AddOfferHolidayBodySchema.safeParse(BODY).success).toBe(true);
    const { idempotency_key: _key, ...withoutKey } = BODY;
    expect(AddOfferHolidayBodySchema.safeParse(withoutKey).success).toBe(false);
    for (const [field, value] of [
      ['role', 'owner'],
      ['actor', ACTOR],
      ['tenant_id', HOLIDAY],
    ] as const) {
      expect(AddOfferHolidayBodySchema.safeParse({ ...BODY, [field]: value }).success).toBe(false);
    }
  });
});

describe('RemoveOfferHolidayInputSchema', () => {
  it('takes the holiday and nothing else', () => {
    expect(
      RemoveOfferHolidayInputSchema.safeParse({ ...SESSION, holiday_id: HOLIDAY }).success,
    ).toBe(true);
    expect(
      RemoveOfferHolidayInputSchema.safeParse({ ...SESSION, holiday_id: HOLIDAY, label: 'x' })
        .success,
    ).toBe(false);
    expect(RemoveOfferHolidayInputSchema.safeParse({ ...SESSION, holiday_id: 'x' }).success).toBe(
      false,
    );
  });
});

describe('answers and event payloads', () => {
  it('answers with the id or a code', () => {
    expect(AddOfferHolidayResponseSchema.parse({ ok: true, holidayId: HOLIDAY })).toEqual({
      ok: true,
      holidayId: HOLIDAY,
    });
    for (const error of [
      'holiday_exists',
      'date_in_past',
      'date_too_far',
      'idempotency_key_reused',
      'request_in_progress',
    ]) {
      expect(OfferHolidayRejectionResponseSchema.safeParse({ ok: false, error }).success).toBe(
        true,
      );
    }
    expect(
      OfferHolidayRejectionResponseSchema.safeParse({ ok: false, error: 'not_found' }).success,
    ).toBe(false);
  });

  it('carries the id and the date, never the label', () => {
    const payload = { holiday_id: HOLIDAY, holiday_date: '2026-12-25' };
    expect(OfferHolidayEventPayloadSchema.parse(payload)).toEqual(payload);
    expect(
      OfferHolidayEventPayloadSchema.safeParse({ ...payload, label: 'Weihnachten' }).success,
    ).toBe(false);
  });

  it('shows the date and the label of today in the owner log', () => {
    for (const type of ['offer_holiday.added', 'offer_holiday.removed']) {
      expect(
        OwnerLogChangeSchema.safeParse({ type, holiday_date: '2026-12-25', label: null }).success,
      ).toBe(true);
    }
  });
});

describe('the owner page lists the coming holidays', () => {
  it('as id, date and label, and names an offer for holidays only without a coming one', () => {
    const read = {
      offers: [],
      upcoming_holidays: [{ id: HOLIDAY, holiday_date: '2026-12-25', label: null }],
      incomplete: [{ offer_id: HOLIDAY, problem: 'no_upcoming_holiday' }],
    };
    expect(OwnerOffersResponseSchema.parse(read)).toEqual(read);
  });
});

describe('client routes', () => {
  it('know both holiday routes', () => {
    expect(CLIENT_API_ROUTES).toEqual(
      expect.arrayContaining(['/api/offer-holidays', '/api/offer-holidays/:id/archive']),
    );
  });
});

describe('latestOfferHolidayDate', () => {
  it.each([
    ['2026-11-18', '2028-11-18'],
    ['2028-02-29', '2030-02-29'],
    ['2026-12-31', '2028-12-31'],
  ])('from %s is %s, compared as text', (from, to) => {
    expect(latestOfferHolidayDate(from)).toBe(to);
    // Ein Text vom 29. Februar eines Jahres ohne ihn liegt zwischen dem 28. Februar und dem 1. Maerz.
    expect('2030-02-28' < '2030-02-29' && '2030-02-29' < '2030-03-01').toBe(true);
  });
});
