import { describe, expect, it } from 'vitest';
// Eingabe/Ergebnis von `recordReprintDecision` (FA-11, ADR 0022 Punkt 9).
// Protokolliert die Wahl aus dem nicht wegklickbaren Hinweis nach Betragsaenderung eines gedruckten
// Liefer-Bons — `printed` | `driver_informed`, actor-ID, personenfrei.
//
// `idempotency_key` ist PFLICHT (schreibender Befehl, versprochene Idempotenz greift sonst
// nicht). `to_total_cents` steht NICHT in der Eingabe — der Server liest
// die aktuelle Summe aus dem Bestellkopf (`orders.total_cents`); nur `from_total_cents` (Stand des
// gedruckten Bons) kommt von aussen.
import {
  ReprintDecisionErrorSchema,
  ReprintDecisionInputSchema,
  ReprintDecisionResultSchema,
  ReprintDecisionSchema,
  OrderReprintDecisionPayloadSchema,
  ReprintDecisionResponseSchema,
  ReprintNoticeSchema,
  ReprintReasonSchema,
  reprintCopiesOf,
} from '@fluvo/schemas';

const ORDER_ID = '77777777-7777-4777-8777-777777777777';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000077';
const base = {
  order_id: ORDER_ID,
  actor: ACTOR,
  decision: 'printed',
  from_total_cents: 2000,
  idempotency_key: 'reprint-dev-1',
} as const;

describe('ReprintDecisionSchema — the two choices from the mandatory hint', () => {
  it('accepts printed', () => {
    expect(ReprintDecisionSchema.safeParse('printed').success).toBe(true);
  });
  it('accepts driver_informed', () => {
    expect(ReprintDecisionSchema.safeParse('driver_informed').success).toBe(true);
  });
  it('rejects an unknown decision', () => {
    expect(ReprintDecisionSchema.safeParse('ignored').success).toBe(false);
  });
});

describe('ReprintDecisionInputSchema — accepts the valid shapes', () => {
  it('accepts a printed decision with from_total and a key', () => {
    expect(ReprintDecisionInputSchema.safeParse(base).success).toBe(true);
  });

  it('accepts a driver_informed decision', () => {
    expect(
      ReprintDecisionInputSchema.safeParse({ ...base, decision: 'driver_informed' }).success,
    ).toBe(true);
  });
});

describe('ReprintDecisionInputSchema — rejects invalid shapes', () => {
  it('requires idempotency_key (writing command must be idempotent)', () => {
    const { idempotency_key, ...withoutKey } = base;
    void idempotency_key;
    expect(ReprintDecisionInputSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('rejects to_total_cents in the input (the server reads it from the order head)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, to_total_cents: 3250 }).success).toBe(
      false,
    );
  });

  it('rejects an unknown field (strict)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, surprise: true }).success).toBe(false);
  });

  it('rejects a non-integer from_total_cents (money is integer cents)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, from_total_cents: 20.5 }).success).toBe(
      false,
    );
  });

  it('rejects an invalid actor (name instead of id)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, actor: 'Mustermann' }).success).toBe(
      false,
    );
  });
});

describe('ReprintDecisionErrorSchema / ResultSchema', () => {
  it('accepts not_found and invalid_input', () => {
    expect(ReprintDecisionErrorSchema.safeParse('not_found').success).toBe(true);
    expect(ReprintDecisionErrorSchema.safeParse('invalid_input').success).toBe(true);
  });

  it('accepts an ok result with changed', () => {
    expect(ReprintDecisionResultSchema.safeParse({ ok: true, changed: true }).success).toBe(true);
  });

  it('accepts a typed error result', () => {
    expect(ReprintDecisionResultSchema.safeParse({ ok: false, error: 'not_found' }).success).toBe(
      true,
    );
  });
});

// Grund des Pflicht-Hinweises (ADR 0022 Punkt 9): nur ein Code, nie die Adresse selbst. Ältere Ereignisse tragen ihn
// nicht und bleiben lesbar.
describe('reprint reason: a person-free code in input and payload', () => {
  it.each(['amount', 'address', 'amount_and_address', 'order_type', 'order_type_and_amount'])(
    'accepts the reason %s',
    (reason) => {
      expect(ReprintReasonSchema.safeParse(reason).success).toBe(true);
      expect(ReprintDecisionInputSchema.safeParse({ ...base, reason }).success).toBe(true);
    },
  );

  it('rejects free text as reason', () => {
    expect(
      ReprintDecisionInputSchema.safeParse({ ...base, reason: 'Musterweg 1 (erfunden)' }).success,
    ).toBe(false);
  });

  it('a payload with reason is valid, and so is an older one without it', () => {
    const older = { decision: 'printed', from_total_cents: 2000, to_total_cents: 2500 };
    expect(OrderReprintDecisionPayloadSchema.safeParse(older).success).toBe(true);
    expect(
      OrderReprintDecisionPayloadSchema.safeParse({ ...older, reason: 'amount_and_address' })
        .success,
    ).toBe(true);
  });

  it('a payload never carries an address field', () => {
    expect(
      OrderReprintDecisionPayloadSchema.safeParse({
        decision: 'driver_informed',
        from_total_cents: 2000,
        to_total_cents: 2000,
        reason: 'address',
        delivery_street: 'Musterweg',
      }).success,
    ).toBe(false);
  });

  it('the notice of the server carries reason, both totals in whole cents and the position it stands for', () => {
    expect(
      ReprintNoticeSchema.safeParse({
        reason: 'amount',
        from_total_cents: 2000,
        to_total_cents: 2500,
        notice_seq: 8,
        copies: 'both',
      }).success,
    ).toBe(true);
    expect(
      ReprintNoticeSchema.safeParse({
        reason: 'amount',
        from_total_cents: 20.5,
        to_total_cents: 2500,
        notice_seq: 8,
      }).success,
    ).toBe(false);
    expect(
      ReprintNoticeSchema.safeParse({
        reason: 'amount',
        from_total_cents: 2000,
        to_total_cents: 2500,
      }).success,
    ).toBe(false);
    expect(
      ReprintNoticeSchema.safeParse({
        reason: 'amount',
        from_total_cents: 2000,
        to_total_cents: 2500,
        notice_seq: 0,
      }).success,
    ).toBe(false);
  });
});

// Welche Exemplare „Drucken“ anfordert, entscheidet der Server (Grund und Papier der Küche); Hinweis und Antwort nennen sie.
describe('the notice names the copies „Drucken“ asks for, decided by the server', () => {
  const notice = { reason: 'address', from_total_cents: 2000, to_total_cents: 2000, notice_seq: 8 };

  it('requires them: the question must say what prints', () => {
    expect(ReprintNoticeSchema.safeParse(notice).success).toBe(false);
    expect(ReprintNoticeSchema.safeParse({ ...notice, copies: 'driver_only' }).success).toBe(true);
    expect(ReprintNoticeSchema.safeParse({ ...notice, copies: 'kitchen_only' }).success).toBe(
      false,
    );
  });

  it('the answer to „Drucken“ names them; the answer to the other choice does not need to', () => {
    expect(ReprintDecisionResponseSchema.safeParse({ ok: true, copies: 'both' }).success).toBe(
      true,
    );
    expect(ReprintDecisionResponseSchema.safeParse({ ok: true }).success).toBe(true);
    expect(ReprintDecisionResponseSchema.safeParse({ ok: true, copies: 'all' }).success).toBe(
      false,
    );
  });
});

// Der Teil, der allein aus dem Grund folgt: Mit geändertem Betrag immer beide; ohne ihn prüft der Server noch die Küche.
describe('reprintCopiesOf — the copies follow the reason', () => {
  it.each([
    ['address', 'driver_only'],
    ['order_type', 'driver_only'],
    ['amount', 'both'],
    ['amount_and_address', 'both'],
    ['order_type_and_amount', 'both'],
  ] as const)('%s asks for %s', (reason, copies) => {
    expect(reprintCopiesOf(reason)).toBe(copies);
  });
});
