import { describe, expect, it } from 'vitest';
import {
  CreateOrderInputSchema,
  HistoryActorKindSchema,
  mayGivePersonExceptions,
  personExceptionsOf,
} from '@fluvo/schemas';

// Die Regel zu den Personen-Ausnahmen (Gesamtpreis von Hand, Mindestbestellwert erlassen, Strasse oder Hausnummer offen)
// steht einmal: Der Kern prueft damit die Eingabe von `createOrder`, die Oberflaeche sperrt damit im Betreiber-Zugriff,
// was der Server ablehnen wuerde (ADR 0075). Erfundene IDs und Adressen.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const UUID = '0b0b0b0b-0000-4000-8000-000000000303';
const ADDRESS = { street: 'Teststraße', house_number: '7a', postal_code: '99901' } as const;
const items = [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }] as const;

const pickup = { order_type: 'pickup', items } as const;
const delivery = { order_type: 'delivery', items, delivery_address: ADDRESS } as const;

describe('personExceptionsOf', () => {
  it('finds none in an order without an exception', () => {
    expect(personExceptionsOf(pickup)).toEqual([]);
    expect(personExceptionsOf(delivery)).toEqual([]);
  });

  it('names a total set by hand, also for nothing', () => {
    expect(personExceptionsOf({ ...pickup, manual_total_cents: 1200 })).toEqual(['manual_total']);
    expect(personExceptionsOf({ ...pickup, manual_total_cents: 0 })).toEqual(['manual_total']);
  });

  it('names a waived minimum order value and each gap in the address', () => {
    expect(personExceptionsOf({ ...delivery, waive_minimum_order: true })).toEqual([
      'waived_minimum',
    ]);
    expect(personExceptionsOf({ ...delivery, delivery_address: { postal_code: '99901' } })).toEqual(
      ['open_street', 'open_house_number'],
    );
  });

  it('treats an explicit undefined as missing', () => {
    expect(
      personExceptionsOf({ ...delivery, delivery_address: { ...ADDRESS, street: undefined } }),
    ).toEqual(['open_street']);
    expect(personExceptionsOf({ ...pickup, manual_total_cents: undefined })).toEqual([]);
  });
});

describe('mayGivePersonExceptions', () => {
  const actorOf = {
    staff: `user:${UUID}`,
    device: `device:${UUID}`,
    operator: `operator:${UUID}`,
    voice: 'voice',
    system: 'system',
  } as const;

  it.each(HistoryActorKindSchema.options)('agrees with createOrder for %s', (kind) => {
    const parsed = CreateOrderInputSchema.safeParse({
      ...pickup,
      channel: 'manual',
      actor: actorOf[kind],
      idempotency_key: 'personen-ausnahme-0001',
      manual_total_cents: 1200,
    });
    expect(mayGivePersonExceptions(kind)).toBe(parsed.success);
  });

  it('is only true for a person of the restaurant', () => {
    expect(HistoryActorKindSchema.options.filter(mayGivePersonExceptions)).toEqual(['staff']);
  });
});
