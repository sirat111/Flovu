import { describe, expect, it } from 'vitest';
// AP-022, Plan B1: Typisierte Ergebnis-Schemas der beiden Kern-Befehle. Erfolg traegt `status` und
// `changed` (Idempotenz: `changed:false` bei bereits erreichtem Zielzustand); Fehler sind je ein
// eigenes, striktes Glied (discriminatedUnion auf `error`). `from`/`to` liegen NUR — und dort Pflicht
// — im `invalid_transition`-Glied. `advanceOrder` ist NICHT rollen-gated → KEIN `forbidden`;
// `cancelOrder` kennt `forbidden` und zusaetzlich `day_closed`. Rot, solange die Schemas fehlen.
import { AdvanceOrderResultSchema, CancelOrderResultSchema } from '@fluvo/schemas';

describe('AdvanceOrderResultSchema', () => {
  it('accepts a success result with status and changed', () => {
    expect(
      AdvanceOrderResultSchema.safeParse({ ok: true, status: 'delivered', changed: true }).success,
    ).toBe(true);
  });

  it.each(['not_found', 'reason_required', 'invalid_reason', 'invalid_input'])(
    'accepts the error %s (without from/to)',
    (error) => {
      expect(AdvanceOrderResultSchema.safeParse({ ok: false, error }).success).toBe(true);
    },
  );

  it('accepts invalid_transition carrying from/to', () => {
    expect(
      AdvanceOrderResultSchema.safeParse({
        ok: false,
        error: 'invalid_transition',
        from: 'delivered',
        to: 'handed_over',
      }).success,
    ).toBe(true);
  });

  it('rejects invalid_transition WITHOUT from/to (both mandatory there)', () => {
    expect(
      AdvanceOrderResultSchema.safeParse({ ok: false, error: 'invalid_transition' }).success,
    ).toBe(false);
  });

  it('rejects from/to on a non-transition error (only invalid_transition carries them)', () => {
    expect(
      AdvanceOrderResultSchema.safeParse({
        ok: false,
        error: 'not_found',
        from: 'received',
        to: 'delivered',
      }).success,
    ).toBe(false);
  });

  it('rejects forbidden (advance is not role-gated)', () => {
    expect(AdvanceOrderResultSchema.safeParse({ ok: false, error: 'forbidden' }).success).toBe(
      false,
    );
  });

  it('rejects day_closed (that error belongs to cancelOrder only)', () => {
    expect(AdvanceOrderResultSchema.safeParse({ ok: false, error: 'day_closed' }).success).toBe(
      false,
    );
  });

  it('rejects an unknown error', () => {
    expect(AdvanceOrderResultSchema.safeParse({ ok: false, error: 'kaputt' }).success).toBe(false);
  });
});

describe('CancelOrderResultSchema', () => {
  it('accepts a success result', () => {
    expect(
      CancelOrderResultSchema.safeParse({ ok: true, status: 'cancelled', changed: true }).success,
    ).toBe(true);
  });

  it('accepts the day_closed error', () => {
    expect(CancelOrderResultSchema.safeParse({ ok: false, error: 'day_closed' }).success).toBe(
      true,
    );
  });

  it.each(['not_found', 'invalid_reason', 'forbidden', 'invalid_input'])(
    'accepts the error %s (without from/to)',
    (error) => {
      expect(CancelOrderResultSchema.safeParse({ ok: false, error }).success).toBe(true);
    },
  );

  it('accepts invalid_transition carrying from/to', () => {
    expect(
      CancelOrderResultSchema.safeParse({
        ok: false,
        error: 'invalid_transition',
        from: 'ended_unpaid',
        to: 'cancelled',
      }).success,
    ).toBe(true);
  });

  it('rejects invalid_transition WITHOUT from/to (both mandatory there)', () => {
    expect(
      CancelOrderResultSchema.safeParse({ ok: false, error: 'invalid_transition' }).success,
    ).toBe(false);
  });
});
