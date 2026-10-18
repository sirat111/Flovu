import { describe, expect, it } from 'vitest';
// AP-032, Schritt 4: kurze Positionsnotiz `note` an einer Bestellposition (Sonderwunsch wie
// „ohne Zwiebeln"). Sie gilt fuer `createOrder` UND `amendOrder`, weil beide dieselbe Positions-Form
// (`CreateOrderItemSchema`) nutzen. Grenze: 1–140 Zeichen (Konstante MAX_POSITION_NOTE_LENGTH = 140,
// Sirat 2026-10-15). Leer wird abgelehnt (keine „leere Notiz"), 141 wird abgelehnt.
//
// Die Notiz ist Klasse a (ADR 0016): sie steht NICHT im Ereignis-Log, nur in der Tabelle
// `order_item_notes` — das prueft der DB-Test. Hier nur die Eingabeform ueber `CreateOrderInputSchema`.
import { CreateOrderInputSchema, MAX_POSITION_NOTE_LENGTH } from '@fluvo/schemas';

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';

function orderWithNote(note: unknown) {
  return {
    order_type: 'pickup',
    channel: 'manual',
    actor: USER,
    idempotency_key: 'pos-note-0001',
    items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1, note }],
  };
}

describe('CreateOrderItemSchema.note — optional position note (1–140)', () => {
  it('exposes MAX_POSITION_NOTE_LENGTH = 140', () => {
    expect(MAX_POSITION_NOTE_LENGTH).toBe(140);
  });

  it('accepts a position without a note (optional)', () => {
    expect(
      CreateOrderInputSchema.safeParse({
        order_type: 'pickup',
        channel: 'manual',
        actor: USER,
        idempotency_key: 'pos-note-none',
        items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
      }).success,
    ).toBe(true);
  });

  it('accepts a short note', () => {
    expect(
      CreateOrderInputSchema.safeParse(orderWithNote('ohne Zwiebeln (erfunden)')).success,
    ).toBe(true);
  });

  it('accepts a note of 140 chars but rejects 141', () => {
    expect(CreateOrderInputSchema.safeParse(orderWithNote('a'.repeat(140))).success).toBe(true);
    expect(CreateOrderInputSchema.safeParse(orderWithNote('a'.repeat(141))).success).toBe(false);
  });

  it('rejects an empty note (no empty note)', () => {
    expect(CreateOrderInputSchema.safeParse(orderWithNote('')).success).toBe(false);
  });

  // Nachbesserung Phase 4 (type-design-analyzer, silent-failure-hunter): eine Notiz nur aus
  // Leerzeichen waere auf dem Bon ein scheinbarer Sonderwunsch ohne Inhalt.
  it('rejects a note of only whitespace', () => {
    expect(CreateOrderInputSchema.safeParse(orderWithNote('   ')).success).toBe(false);
  });

  it('stores the note without surrounding whitespace', () => {
    const parsed = CreateOrderInputSchema.safeParse(orderWithNote('  ohne Zwiebeln (erfunden)  '));
    expect(parsed.success && parsed.data.items[0]?.note).toBe('ohne Zwiebeln (erfunden)');
  });
});
