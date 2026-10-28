import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  CreateOrderInputSchema,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
} from '@fluvo/schemas';

// Kundenangaben beim Anlegen (Name, Rufnummer, Notiz): Rand-Leerraum wird abgeschnitten, nur Leerraum
// ist keine Angabe und wird abgelehnt — wie bei der Positionsnotiz. Die Grenzen sind über das Paket
// erreichbar, damit Oberflächen dieselben Zahlen nutzen. Die Rufnummer wird nicht normalisiert (Q70).
// Erfundene Testdaten.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';

const valid = {
  order_type: 'pickup',
  channel: 'manual',
  actor: 'user:0a11ce00-0000-4000-8000-000000000001',
  idempotency_key: 'tablet-abholung-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

const body = {
  order_type: 'takeaway',
  idempotency_key: 'tablet-mitnehmen-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
} as const;

describe('CreateOrderInputSchema — Kundenangaben', () => {
  it('exportiert die Grenzen 100, 50 und 500', () => {
    expect(MAX_CONTACT_NAME_LENGTH).toBe(100);
    expect(MAX_CONTACT_PHONE_LENGTH).toBe(50);
    expect(MAX_NOTE_LENGTH).toBe(500);
  });

  it('schneidet Rand-Leerraum ab', () => {
    const parsed = CreateOrderInputSchema.parse({
      ...valid,
      contact_name: '  Testkunde (erfunden)  ',
      contact_phone: ' +49 30 23125 111\t',
      note: '\nKlingel defekt (erfunden)\n',
    });
    expect(parsed.contact_name).toBe('Testkunde (erfunden)');
    expect(parsed.contact_phone).toBe('+49 30 23125 111');
    expect(parsed.note).toBe('Klingel defekt (erfunden)');
  });

  for (const field of ['contact_name', 'contact_phone', 'note'] as const) {
    it(`lehnt ${field} aus reinem Leerraum ab`, () => {
      expect(CreateOrderInputSchema.safeParse({ ...valid, [field]: '   ' }).success).toBe(false);
      expect(CreateOrderBodySchema.safeParse({ ...body, [field]: ' \n ' }).success).toBe(false);
    });
  }

  it('misst die Grenze nach dem Abschneiden', () => {
    const padded = ` ${'a'.repeat(100)} `;
    expect(CreateOrderInputSchema.safeParse({ ...valid, contact_name: padded }).success).toBe(true);
  });

  it('normalisiert die Rufnummer nicht', () => {
    const parsed = CreateOrderBodySchema.parse({ ...body, contact_phone: '030 23125-112' });
    expect(parsed.contact_phone).toBe('030 23125-112');
  });
});
