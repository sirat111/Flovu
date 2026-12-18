import { describe, expect, it } from 'vitest';
import { OPERATOR_CUSTOMERS_PATH as SUBPATH_CUSTOMERS_PATH } from '@fluvo/schemas/operator-customers';
import {
  OPERATOR_CUSTOMERS_PATH,
  OperatorReturnUrlSchema,
  OperatorSessionInfoSchema,
  SessionInfoSchema,
} from '@fluvo/schemas';

// Rückweg aus dem Betrieb eines Restaurants zur Seite des Kunden im Betreiber-Bereich (ADR 0075 Punkt 2): Die
// Sitzungsabfrage nennt ihn dem Betreiber als ganze Adresse, gebildet am Server aus der Herkunft des Betreiber-Bereichs,
// dem festen Pfad der Kundenseite und der Kennung des eigenen Restaurants. Der Pfad ist eine Konstante, die Server und
// Betreiber-App teilen. Eine Personen-Sitzung bekommt das Feld nie.
//
// Erfundene Kennungen, Namen unter `.test`.

const TENANT = '7e57e57e-0000-4000-8000-0000000000b1';
const RETURN_URL = `https://betrieb.flovu.test/kunden/${TENANT}`;

const OPERATOR = {
  access: 'operator',
  tenant_id: TENANT,
  role: 'owner',
  restaurant: { name: 'Test-Pizzeria A (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-12-18',
  server_time: '2026-12-18T09:05:00.000Z',
  access_started_at: '2026-12-18T09:00:00.000Z',
  access_ends_at: '2026-12-18T10:00:00.000Z',
} as const;

describe('the fixed path of the customer page', () => {
  it('is /kunden, the same through the narrow entry of the operator app', () => {
    expect(OPERATOR_CUSTOMERS_PATH).toBe('/kunden');
    expect(SUBPATH_CUSTOMERS_PATH).toBe(OPERATOR_CUSTOMERS_PATH);
  });
});

describe('OperatorReturnUrlSchema', () => {
  it.each([
    ['https with a host name', RETURN_URL],
    ['http on the own machine with a port', `http://operator.localhost:3000/kunden/${TENANT}`],
  ])('accepts %s', (_label, url) => {
    expect(OperatorReturnUrlSchema.parse(url)).toBe(url);
  });

  it.each([
    ['a relative address', `/kunden/${TENANT}`],
    ['another path', `https://betrieb.flovu.test/preise/${TENANT}`],
    ['the list without an id', 'https://betrieb.flovu.test/kunden'],
    ['a name instead of an id', 'https://betrieb.flovu.test/kunden/pizzeria-erfunden'],
    ['something after the id', `${RETURN_URL}/vertrag`],
    ['a query', `${RETURN_URL}?x=1`],
    ['a fragment', `${RETURN_URL}#oben`],
    ['user info', `https://jemand@betrieb.flovu.test/kunden/${TENANT}`],
    ['another scheme', `javascript://betrieb.flovu.test/kunden/${TENANT}`],
    ['no text at all', ''],
  ])('rejects %s', (_label, url) => {
    expect(OperatorReturnUrlSchema.safeParse(url).success).toBe(false);
  });
});

describe('operator_return_url in the session answer', () => {
  it('is taken in the operator form', () => {
    const withUrl = { ...OPERATOR, operator_return_url: RETURN_URL };
    expect(OperatorSessionInfoSchema.parse(withUrl)).toEqual(withUrl);
  });

  it('rejects a malformed address in the operator form', () => {
    expect(
      OperatorSessionInfoSchema.safeParse({ ...OPERATOR, operator_return_url: '/kunden' }).success,
    ).toBe(false);
  });

  it('is never part of the staff form', () => {
    const staff = {
      tenant_id: TENANT,
      user: {
        user_id: '7e57e57e-0000-4000-8000-0000000000c1',
        display_name: 'Anna Annahme (erfunden)',
        role: 'annahme',
      },
      signed_in_at: '2026-12-18T09:00:00.000Z',
      restaurant: { name: 'Test-Pizzeria A (erfunden)' },
      timezone: 'Europe/Berlin',
      business_day: '2026-12-18',
      server_time: '2026-12-18T09:05:00.000Z',
    };
    expect(SessionInfoSchema.safeParse(staff).success).toBe(true);
    expect(SessionInfoSchema.safeParse({ ...staff, operator_return_url: RETURN_URL }).success).toBe(
      false,
    );
  });
});
