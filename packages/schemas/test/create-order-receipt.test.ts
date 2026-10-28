import { describe, expect, it } from 'vitest';
import { CreateOrderReceiptSchema } from '@fluvo/schemas';

// Lesesicht der Oberfläche auf die Antwort 201 von `POST /orders`: Maßgeblich sind nur Bestell-ID und
// Bestellnummer. Ein neuer Status oder ein weiteres Feld darf eine angelegte Bestellung nie als
// „unklar“ erscheinen lassen — sonst würde sie wiederholt. Unbekannte Felder fallen weg.

const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

describe('CreateOrderReceiptSchema', () => {
  it('liest Bestell-ID und Bestellnummer', () => {
    expect(
      CreateOrderReceiptSchema.parse({
        ok: true,
        order_id: ORDER_ID,
        order_number: '0042',
        status: 'received',
      }),
    ).toEqual({ order_id: ORDER_ID, order_number: '0042' });
  });

  it('lässt einen unbekannten Status und weitere Felder durch', () => {
    expect(
      CreateOrderReceiptSchema.safeParse({
        ok: true,
        order_id: ORDER_ID,
        order_number: '0042',
        status: 'in_kitchen',
        printed: false,
      }).success,
    ).toBe(true);
  });

  it('verlangt eine ID und eine nicht leere Nummer', () => {
    expect(CreateOrderReceiptSchema.safeParse({ order_number: '0042' }).success).toBe(false);
    expect(
      CreateOrderReceiptSchema.safeParse({ order_id: 'kaputt', order_number: '0042' }).success,
    ).toBe(false);
    expect(
      CreateOrderReceiptSchema.safeParse({ order_id: ORDER_ID, order_number: '' }).success,
    ).toBe(false);
  });

  it('nimmt keine Ablehnung an', () => {
    expect(CreateOrderReceiptSchema.safeParse({ ok: false, error: 'closed' }).success).toBe(false);
  });
});
