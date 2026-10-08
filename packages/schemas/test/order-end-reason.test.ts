import { describe, expect, it } from 'vitest';
// AP-022, Plan B1 / architect-Entscheidung 5, K3/Runde 56+57: Feste Grundlisten als Zod-Literal-
// Union — eine fuer `ended_unpaid`, eine fuer `cancelled`. Zusaetzlich je ein `…ReasonCodeSchema`,
// das NEBEN der festen Liste auch die Verweisform `tenant_end_reason:<uuid>` akzeptiert (Vorsorge
// fuer eigene Gruende je Restaurant, Tabelle folgt spaeter — K3-T20). Im Ereignis steht nur ein Code,
// nie Freitext. Rot aus dem richtigen Grund, solange `@fluvo/schemas` diese Schemas nicht exportiert.
import {
  CancelReasonCodeSchema,
  CancelReasonSchema,
  EndedUnpaidReasonCodeSchema,
  EndedUnpaidReasonSchema,
} from '@fluvo/schemas';

const ENDED_UNPAID_REASONS = [
  'nicht_abgeholt',
  'nicht_zustellbar',
  'annahme_verweigert',
  'sonstiges',
] as const;

const CANCEL_REASONS = [
  'kunde_abgesagt',
  'fehleingabe',
  'artikel_nicht_lieferbar',
  'restaurant_kann_nicht_liefern',
  'reklamation',
  'sonstiges',
] as const;

// Erfundene, erkennbar unechte IDs.
const TENANT_REASON_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

describe('EndedUnpaidReasonSchema', () => {
  it.each(ENDED_UNPAID_REASONS)('accepts the fixed reason %s', (reason) => {
    expect(EndedUnpaidReasonSchema.safeParse(reason).success).toBe(true);
  });

  it('rejects a reason that only belongs to cancellation (kunde_abgesagt)', () => {
    expect(EndedUnpaidReasonSchema.safeParse('kunde_abgesagt').success).toBe(false);
  });

  it('rejects free text', () => {
    expect(EndedUnpaidReasonSchema.safeParse('Kunde war nicht da').success).toBe(false);
  });

  it('rejects the tenant reason reference form (base union has no reference)', () => {
    expect(EndedUnpaidReasonSchema.safeParse(`tenant_end_reason:${TENANT_REASON_ID}`).success).toBe(
      false,
    );
  });
});

describe('CancelReasonSchema', () => {
  it.each(CANCEL_REASONS)('accepts the fixed reason %s', (reason) => {
    expect(CancelReasonSchema.safeParse(reason).success).toBe(true);
  });

  it('rejects a reason that only belongs to ended_unpaid (nicht_abgeholt)', () => {
    expect(CancelReasonSchema.safeParse('nicht_abgeholt').success).toBe(false);
  });

  it('rejects free text', () => {
    expect(CancelReasonSchema.safeParse('aus Versehen').success).toBe(false);
  });
});

describe('EndedUnpaidReasonCodeSchema — fixed list OR tenant reference', () => {
  it('accepts a fixed base reason', () => {
    expect(EndedUnpaidReasonCodeSchema.safeParse('nicht_abgeholt').success).toBe(true);
  });

  it('accepts the tenant reason reference form tenant_end_reason:<uuid>', () => {
    expect(
      EndedUnpaidReasonCodeSchema.safeParse(`tenant_end_reason:${TENANT_REASON_ID}`).success,
    ).toBe(true);
  });

  it('rejects a reference with a non-uuid id', () => {
    expect(EndedUnpaidReasonCodeSchema.safeParse('tenant_end_reason:not-a-uuid').success).toBe(
      false,
    );
  });

  it('rejects free text', () => {
    expect(EndedUnpaidReasonCodeSchema.safeParse('Kunde war nicht da').success).toBe(false);
  });
});

describe('CancelReasonCodeSchema — fixed list OR tenant reference', () => {
  it('accepts a fixed base reason', () => {
    expect(CancelReasonCodeSchema.safeParse('reklamation').success).toBe(true);
  });

  it('accepts the tenant reason reference form tenant_end_reason:<uuid>', () => {
    expect(CancelReasonCodeSchema.safeParse(`tenant_end_reason:${TENANT_REASON_ID}`).success).toBe(
      true,
    );
  });

  it('rejects a reference with a non-uuid id', () => {
    expect(CancelReasonCodeSchema.safeParse('tenant_end_reason:12345').success).toBe(false);
  });
});
