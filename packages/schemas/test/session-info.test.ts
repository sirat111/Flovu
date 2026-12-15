import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  OperatorSessionInfoSchema,
  SessionInfoSchema,
  SessionResponseSchema,
  type OperatorSessionInfo,
  type SessionInfo,
  type SessionResponse,
} from '@fluvo/schemas';

// Antwort von `GET /api/session` in zwei Formen (ADR 0075 Punkt 2, Nachtrag 2026-12-14 Punkt 2):
//
// - Personen-Sitzung: `SessionInfoSchema` bleibt Feld für Feld wie bisher, ohne neues Feld. Grund: Eine Tablet-App, die
//   noch die vorige Fassung geladen hat, prüft die Antwort strikt; ein zusätzliches Feld ließe ihre Prüfung scheitern
//   und sie bis zum Neuladen ohne Sitzung dastehen.
// - Betreiber im Betrieb: `OperatorSessionInfoSchema` mit `access: 'operator'`, dem Restaurant-Kopf, den die App zum
//   Starten braucht, der festen Rolle `owner`, Beginn und spätestem Ende des Zugriffs. Keine Person, keine Konto-ID.
// - `SessionResponseSchema` nimmt beide Formen an, unterscheidbar an `access`; beide strikt, nichts gemischt.
//
// Erfundene Kennungen.

const TENANT = '7e57e57e-0000-4000-8000-0000000000b1';
const USER = '7e57e57e-0000-4000-8000-0000000000c1';
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';

const STAFF: SessionInfo = {
  tenant_id: TENANT,
  user: { user_id: USER, display_name: 'Anna Annahme (erfunden)', role: 'annahme' },
  signed_in_at: '2026-12-14T09:00:00.000Z',
  restaurant: { name: 'Test-Pizzeria A (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-12-14',
  server_time: '2026-12-14T09:05:00.000Z',
};

const OPERATOR = {
  access: 'operator',
  tenant_id: TENANT,
  role: 'owner',
  restaurant: { name: 'Test-Pizzeria A (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-12-14',
  server_time: '2026-12-14T09:05:00.000Z',
  access_started_at: '2026-12-14T09:00:00.000Z',
  access_ends_at: '2026-12-14T10:00:00.000Z',
} as const;

describe('SessionInfoSchema (staff session)', () => {
  it('keeps the current form and parses it unchanged', () => {
    expect(SessionInfoSchema.parse(STAFF)).toEqual(STAFF);
  });

  // Gegenprobe für die Rückwärtsverträglichkeit: Bekäme die Personen-Sitzung ein neues Feld, scheiterte die strikte
  // Prüfung einer älteren App genau so.
  it('stays strict, so a field added for the operator would break older apps', () => {
    expect(SessionInfoSchema.safeParse({ ...STAFF, access: 'staff' }).success).toBe(false);
  });
});

describe('OperatorSessionInfoSchema', () => {
  it('parses the operator form', () => {
    expect(OperatorSessionInfoSchema.parse(OPERATOR)).toEqual(OPERATOR);
  });

  it.each([
    ['a person', { user: STAFF.user }],
    ['a user id', { user_id: USER }],
    ['an account id', { account_id: ACCOUNT }],
    ['an operator id', { operator_id: ACCOUNT }],
    ['a sign-in time of a person', { signed_in_at: STAFF.signed_in_at }],
  ])('rejects %s', (_label, extra) => {
    expect(OperatorSessionInfoSchema.safeParse({ ...OPERATOR, ...extra }).success).toBe(false);
  });

  it.each(['annahme', 'staff', 'operator'])('accepts no role but owner (%s rejected)', (role) => {
    expect(OperatorSessionInfoSchema.safeParse({ ...OPERATOR, role }).success).toBe(false);
  });

  it.each([
    'access',
    'tenant_id',
    'role',
    'restaurant',
    'timezone',
    'business_day',
    'server_time',
    'access_started_at',
    'access_ends_at',
  ])('requires %s', (field) => {
    const without = Object.fromEntries(Object.entries(OPERATOR).filter(([key]) => key !== field));
    expect(OperatorSessionInfoSchema.safeParse(without).success).toBe(false);
  });

  it.each([
    ['access_started_at', 'gestern'],
    ['access_ends_at', '2026-12-14 10:00'],
    ['tenant_id', 'restaurant-a'],
  ])('rejects a malformed %s', (field, value) => {
    expect(OperatorSessionInfoSchema.safeParse({ ...OPERATOR, [field]: value }).success).toBe(
      false,
    );
  });

  it('rejects another access kind', () => {
    expect(OperatorSessionInfoSchema.safeParse({ ...OPERATOR, access: 'staff' }).success).toBe(
      false,
    );
  });
});

describe('SessionResponseSchema', () => {
  it('takes both forms and keeps them apart by access', () => {
    const staff = SessionResponseSchema.parse(STAFF);
    const operator = SessionResponseSchema.parse(OPERATOR);
    expect('access' in staff).toBe(false);
    expect('access' in operator && operator.access).toBe('operator');
    expect(staff).toEqual(STAFF);
    expect(operator).toEqual(OPERATOR);
  });

  it('rejects a mix of both forms', () => {
    expect(SessionResponseSchema.safeParse({ ...OPERATOR, user: STAFF.user }).success).toBe(false);
    expect(
      SessionResponseSchema.safeParse({ ...STAFF, access: 'operator', role: 'owner' }).success,
    ).toBe(false);
  });

  it('is the union of both types, with a person only on the staff form', () => {
    expectTypeOf<SessionResponse>().toEqualTypeOf<SessionInfo | OperatorSessionInfo>();
    expectTypeOf<OperatorSessionInfo>().not.toHaveProperty('user');
    expectTypeOf<OperatorSessionInfo['role']>().toEqualTypeOf<'owner'>();
    expectTypeOf<OperatorSessionInfo['access']>().toEqualTypeOf<'operator'>();
  });
});
