import { describe, expect, it } from 'vitest';
import {
  ConsentRecordedPayloadSchema,
  CreateOrderBodySchema,
  CreateOrderInputSchema,
  OrderEventTypeSchema,
  REMEMBER_CUSTOMER_QUESTION_VERSION,
  RememberCustomerAnswerSchema,
} from '@fluvo/schemas';

// Die Antwort auf „Adresse merken?" (ADR 0066 Abschnitt 1): eine feste Auswahl, fehlend = nicht gefragt. Der
// Einwilligungs-Nachweis im Ereignis traegt nur Frage, Version, Antwort und die Kennung des Eintrags — nie Name,
// Rufnummer oder Adresse. Erfundene Testdaten.

const ITEM = {
  item_id: '0a11ce00-0000-4000-8000-0000000000a1',
  variant_id: '0a11ce00-0000-4000-8000-0000000000a2',
  quantity: 1,
};
const DELIVERY = {
  order_type: 'delivery',
  channel: 'manual',
  actor: 'user:0a11ce00-0000-4000-8000-000000000001',
  idempotency_key: 'remember-schema-1',
  items: [ITEM],
  contact_phone: '+49 30 23125 290',
  delivery_address: { street: 'Teststrasse', house_number: '1', postal_code: '99901' },
} as const;

describe('RememberCustomerAnswerSchema', () => {
  it('knows exactly yes, no and not asked', () => {
    expect(RememberCustomerAnswerSchema.options).toEqual(['yes', 'no', 'not_asked']);
  });
});

describe('createOrder input with the answer to "remember address?"', () => {
  it('accepts every answer, leaves it out when not given, and rejects anything else', () => {
    for (const answer of RememberCustomerAnswerSchema.options) {
      const parsed = CreateOrderInputSchema.safeParse({ ...DELIVERY, remember_customer: answer });
      expect(parsed.success, answer).toBe(true);
    }
    expect(CreateOrderInputSchema.safeParse(DELIVERY).success).toBe(true);
    for (const answer of ['ja', 'YES', true, 1, null]) {
      expect(
        CreateOrderInputSchema.safeParse({ ...DELIVERY, remember_customer: answer }).success,
      ).toBe(false);
    }
  });

  it('takes the field in the body of the order route, strictly', () => {
    const body = {
      order_type: DELIVERY.order_type,
      idempotency_key: DELIVERY.idempotency_key,
      items: DELIVERY.items,
      contact_phone: DELIVERY.contact_phone,
      delivery_address: DELIVERY.delivery_address,
    };
    expect(CreateOrderBodySchema.safeParse({ ...body, remember_customer: 'yes' }).success).toBe(
      true,
    );
    expect(CreateOrderBodySchema.safeParse({ ...body, remember_customer: 'maybe' }).success).toBe(
      false,
    );
  });
});

describe('consent events', () => {
  it('knows consent.recorded and consent.revoked', () => {
    expect(OrderEventTypeSchema.safeParse('consent.recorded').success).toBe(true);
    expect(OrderEventTypeSchema.safeParse('consent.revoked').success).toBe(true);
  });

  it('describes the proof with question, version, answer and, if stored, the entry id', () => {
    expect(REMEMBER_CUSTOMER_QUESTION_VERSION).toBe(1);
    expect(
      ConsentRecordedPayloadSchema.safeParse({
        question: 'remember_customer',
        question_version: 1,
        answer: 'yes',
        customer_id: '0a11ce00-0000-4000-8000-0000000000c1',
      }).success,
    ).toBe(true);
    expect(
      ConsentRecordedPayloadSchema.safeParse({
        question: 'remember_customer',
        question_version: 1,
        answer: 'no',
      }).success,
    ).toBe(true);
  });

  it('never carries a personal field in the proof', () => {
    for (const extra of [
      { contact_phone: '+49 30 23125 290' },
      { contact_name: 'Testkunde (erfunden)' },
      { street: 'Teststrasse' },
    ]) {
      expect(
        ConsentRecordedPayloadSchema.safeParse({
          question: 'remember_customer',
          question_version: 1,
          answer: 'yes',
          ...extra,
        }).success,
      ).toBe(false);
    }
    // „Nicht gefragt" ist keine Antwort und wird nicht als Nachweis geschrieben.
    expect(
      ConsentRecordedPayloadSchema.safeParse({
        question: 'remember_customer',
        question_version: 1,
        answer: 'not_asked',
      }).success,
    ).toBe(false);
  });
});
