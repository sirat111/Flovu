import { describe, expect, it } from 'vitest';
import {
  OrderEventTypeSchema,
  SetTenantContactBodySchema,
  SetTenantContactInputSchema,
  TenantContactChangedPayloadSchema,
  TenantProfileSchema,
} from '@fluvo/schemas';

// Adresse und Telefon des Restaurants an der Grenze (Bon-Fuss, Bon-Inhalte E10). Vier einzeilige Freitexte: Strasse
// mit Hausnummer, PLZ, Ort, Telefon. Getrimmt, mit Laengengrenze und der Zeichenregel der uebrigen Freitexte, weil sie
// auf jedem Bon gedruckt werden (keine Drucker-Steuersequenzen). Leer heisst „nicht gesetzt“ (`null`). Rolle und
// Akteur stehen nur in der Kern-Eingabe, der HTTP-Body kennt sie nicht. Erfundene Testdaten.

const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000124';

const contact = {
  street_line: 'Musterweg 12 (erfunden)',
  postal_code: '99901',
  city: 'Neudorf (erfunden)',
  phone: '+49 30 23125 124',
} as const;

type Field = keyof typeof contact;
const FIELDS: readonly Field[] = ['street_line', 'postal_code', 'city', 'phone'];

const LIMITS: ReadonlyArray<readonly [Field, number, string]> = [
  ['street_line', 200, 'a'],
  ['postal_code', 20, '9'],
  ['city', 100, 'a'],
  ['phone', 50, '0'],
];

function body(overrides: Partial<Record<Field, unknown>>): Record<string, unknown> {
  return { ...contact, ...overrides };
}

// Die Felder mit Problemen, jedes einmal: Ein Wert darf mehrere Regeln zugleich verletzen.
function issuePaths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) {
  return [
    ...new Set((result.error?.issues ?? []).map((issue) => issue.path.map(String).join('.'))),
  ];
}

describe('SetTenantContactBodySchema', () => {
  it('accepts street line, postal code, city and phone', () => {
    const parsed = SetTenantContactBodySchema.safeParse(contact);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(contact);
  });

  it('trims surrounding blanks of every field', () => {
    const parsed = SetTenantContactBodySchema.safeParse({
      street_line: '  Musterweg 12 (erfunden) ',
      postal_code: ' 99901 ',
      city: '\tNeudorf (erfunden)  ',
      phone: ' +49 30 23125 124 ',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(contact);
  });

  it.each(FIELDS)('reads %s as not set for null, an empty text and blanks only', (field) => {
    for (const empty of [null, '', '   ']) {
      const parsed = SetTenantContactBodySchema.safeParse(body({ [field]: empty }));
      expect(parsed.success).toBe(true);
      expect(parsed.data?.[field]).toBeNull();
    }
  });

  it('accepts a restaurant without any contact data', () => {
    const parsed = SetTenantContactBodySchema.safeParse({
      street_line: null,
      postal_code: null,
      city: null,
      phone: null,
    });
    expect(parsed.success).toBe(true);
  });

  it.each(FIELDS)('rejects a body without %s, so a form never drops a field silently', (field) => {
    const { [field]: _dropped, ...rest } = contact;
    const parsed = SetTenantContactBodySchema.safeParse(rest);
    expect(parsed.success).toBe(false);
    expect(issuePaths(parsed)).toContain(field);
  });

  it.each(LIMITS)(
    'accepts %s with exactly %i characters and rejects one more',
    (field, max, ch) => {
      expect(SetTenantContactBodySchema.safeParse(body({ [field]: ch.repeat(max) })).success).toBe(
        true,
      );
      const tooLong = SetTenantContactBodySchema.safeParse(body({ [field]: ch.repeat(max + 1) }));
      expect(tooLong.success).toBe(false);
      expect(issuePaths(tooLong)).toEqual([field]);
    },
  );

  // ESC (U+001B) leitet Steuersequenzen des Bondruckers ein; die uebrigen sind unsichtbar oder drehen die Schrift.
  it.each([
    ['an escape sequence', '\u001b@'],
    ['a NUL byte', '\u0000'],
    ['a line break', '\n'],
    ['a right-to-left override', '‮'],
    ['a zero-width space', '​'],
  ])('rejects %s in every field', (_label, sneaky) => {
    for (const field of FIELDS) {
      const parsed = SetTenantContactBodySchema.safeParse(
        body({ [field]: `${contact[field]}${sneaky}1` }),
      );
      expect(parsed.success).toBe(false);
      expect(issuePaths(parsed)).toEqual([field]);
    }
  });

  it.each([
    ['international form', '+49 30 23125 124'],
    ['area code with slash', '030/23125124'],
    ['area code in brackets and a dash', '(030) 23125-124'],
  ])('accepts a phone number in %s', (_label, phone) => {
    expect(SetTenantContactBodySchema.safeParse(body({ phone })).success).toBe(true);
  });

  it.each([
    ['letters', '030 PIZZA'],
    ['a label before the number', 'Tel. 030 23125124'],
    ['no digit at all', '+ / -'],
  ])('rejects a phone number with %s', (_label, phone) => {
    const parsed = SetTenantContactBodySchema.safeParse(body({ phone }));
    expect(parsed.success).toBe(false);
    expect(issuePaths(parsed)).toEqual(['phone']);
  });

  // Der Aufwand der Pruefung waechst nur mit der Laenge der Eingabe. Gemessen wird Rechenzeit in Mikrosekunden, nicht die
  // Uhr: Ein ausgelasteter Rechner laesst den Test nur warten.
  it('rejects an oversized phone number without delay', () => {
    const phone = `${'1'.repeat(100_000)}x`;
    const before = process.threadCpuUsage();
    const parsed = SetTenantContactBodySchema.safeParse(body({ phone }));
    expect(process.threadCpuUsage(before).user).toBeLessThan(1_000_000);
    expect(issuePaths(parsed)).toEqual(['phone']);
  });

  it('rejects a postal code sent as a number', () => {
    expect(SetTenantContactBodySchema.safeParse(body({ postal_code: 99901 })).success).toBe(false);
  });

  it.each([
    ['role', 'owner'],
    ['actor', ACTOR],
    ['tenant_id', '11111111-1111-4111-8111-111111111111'],
    ['name', 'Andere Pizzeria (erfunden)'],
    ['timezone', 'Europe/Vienna'],
  ])('rejects the foreign field %s in the body', (key, value) => {
    expect(SetTenantContactBodySchema.safeParse({ ...contact, [key]: value }).success).toBe(false);
  });
});

describe('SetTenantContactInputSchema', () => {
  it('carries role and actor next to the four fields', () => {
    const parsed = SetTenantContactInputSchema.safeParse({
      role: 'owner',
      actor: ACTOR,
      ...contact,
    });
    expect(parsed.success).toBe(true);
  });

  it('applies the same field rules as the body', () => {
    const parsed = SetTenantContactInputSchema.safeParse({
      role: 'owner',
      actor: ACTOR,
      ...body({ phone: '030 PIZZA', city: '' }),
    });
    expect(parsed.success).toBe(false);
    expect(issuePaths(parsed)).toEqual(['phone']);
  });

  it('rejects an unknown role and a missing actor', () => {
    expect(
      SetTenantContactInputSchema.safeParse({ role: 'fahrer', actor: ACTOR, ...contact }).success,
    ).toBe(false);
    expect(SetTenantContactInputSchema.safeParse({ role: 'owner', ...contact }).success).toBe(
      false,
    );
  });
});

describe('TenantProfileSchema', () => {
  const profile = {
    name: 'Test-Pizzeria (erfunden)',
    timezone: 'Europe/Berlin',
    ...contact,
  };

  it('reads name, time zone and the four contact fields', () => {
    expect(TenantProfileSchema.parse(profile)).toEqual(profile);
  });

  it('reads fields that are not set as null', () => {
    const bare = {
      name: 'Test-Pizzeria (erfunden)',
      timezone: 'Europe/Berlin',
      street_line: null,
      postal_code: null,
      city: null,
      phone: null,
    };
    expect(TenantProfileSchema.parse(bare)).toEqual(bare);
  });

  it('is strict and needs every field', () => {
    expect(TenantProfileSchema.safeParse({ ...profile, tenant_id: 'x' }).success).toBe(false);
    const { phone: _phone, ...withoutPhone } = profile;
    expect(TenantProfileSchema.safeParse(withoutPhone).success).toBe(false);
  });
});

// Das Ereignis nennt nur, welche Felder sich geaendert haben, nie die Werte: Payloads im Event-Log tragen keine
// Adresse (order-event.ts), auch nicht die des Restaurants.
describe('tenant.contact_changed', () => {
  it('is an event type of the log', () => {
    expect(OrderEventTypeSchema.safeParse('tenant.contact_changed').success).toBe(true);
  });

  it('carries the names of the changed fields only', () => {
    expect(TenantContactChangedPayloadSchema.safeParse({ fields: ['phone'] }).success).toBe(true);
    expect(TenantContactChangedPayloadSchema.safeParse({ fields: [...FIELDS] }).success).toBe(true);
    expect(
      TenantContactChangedPayloadSchema.safeParse({ fields: ['phone'], phone: contact.phone })
        .success,
    ).toBe(false);
    expect(TenantContactChangedPayloadSchema.safeParse({ fields: ['name'] }).success).toBe(false);
    expect(TenantContactChangedPayloadSchema.safeParse({ fields: [] }).success).toBe(false);
  });
});
