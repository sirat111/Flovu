import { describe, expect, it } from 'vitest';
import {
  OPERATOR_PERMISSIONS,
  OperatorSessionInfoSchema,
  SessionInfoSchema,
  SessionResponseSchema,
} from '../src/index.js';

// Was der Betreiber im Betrieb eines Restaurants ändern darf, sagt der Server der App in der Sitzungsabfrage (ADR 0075,
// Nachtrag 2026-12-19). Eine Befugnis, die diese App nicht kennt, öffnet nichts und lässt die Sitzung nicht scheitern.

const OPERATOR = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a093',
  role: 'owner',
  restaurant: { name: 'Pizzeria Beispiel (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
} as const;

const PERSON = {
  tenant_id: OPERATOR.tenant_id,
  user: {
    user_id: '0d0d0d0d-0000-4000-8000-0000000000c1',
    display_name: 'Testperson (erfunden)',
    role: 'owner',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  restaurant: OPERATOR.restaurant,
  timezone: OPERATOR.timezone,
  business_day: OPERATOR.business_day,
  server_time: OPERATOR.server_time,
} as const;

describe('permissions in the operator form of the session', () => {
  it('names exactly the areas the operator may change', () => {
    expect([...OPERATOR_PERMISSIONS]).toEqual([
      'orders',
      'menu',
      'delivery_zones',
      'offers',
      'opening_hours',
      'receipt',
      'tenant_profile',
    ]);
  });

  it('keeps every known permission', () => {
    const parsed = OperatorSessionInfoSchema.parse({
      ...OPERATOR,
      permissions: [...OPERATOR_PERMISSIONS],
    });
    expect(parsed.permissions).toEqual([...OPERATOR_PERMISSIONS]);
  });

  it('drops an unknown permission and keeps the session readable', () => {
    const parsed = SessionResponseSchema.parse({
      ...OPERATOR,
      permissions: ['cash_register', 'orders', 'ORDERS', 'constructor'],
    });
    expect(parsed).toMatchObject({ access: 'operator', permissions: ['orders'] });
  });

  it('names a repeated permission once, in the fixed order', () => {
    const parsed = OperatorSessionInfoSchema.parse({
      ...OPERATOR,
      permissions: ['receipt', 'orders', 'receipt'],
    });
    expect(parsed.permissions).toEqual(['orders', 'receipt']);
  });

  it('accepts an answer without permissions and an empty list', () => {
    expect(OperatorSessionInfoSchema.parse(OPERATOR).permissions).toBeUndefined();
    expect(OperatorSessionInfoSchema.parse({ ...OPERATOR, permissions: [] }).permissions).toEqual(
      [],
    );
  });

  it.each([['orders'], [{ orders: true }], [[1]], [null]])(
    'refuses a list of the wrong shape: %j',
    (permissions) => {
      expect(OperatorSessionInfoSchema.safeParse({ ...OPERATOR, permissions }).success).toBe(false);
    },
  );

  it('never accepts permissions in the form of a person', () => {
    expect(SessionInfoSchema.safeParse(PERSON).success).toBe(true);
    const claimed = { ...PERSON, permissions: ['orders'] };
    expect(SessionInfoSchema.safeParse(claimed).success).toBe(false);
    expect(SessionResponseSchema.safeParse(claimed).success).toBe(false);
  });
});
