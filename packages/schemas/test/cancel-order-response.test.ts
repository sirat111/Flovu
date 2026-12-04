import { describe, expect, it } from 'vitest';
import { CancelOrderResponseSchema, CancelPrintOutcomeSchema } from '@fluvo/schemas';

// Antwort von `POST /orders/:id/cancel`: der Ausgang des Kern-Befehls, bei Erfolg dazu, was mit dem Bon ist (ADR 0009,
// kein Storno-Bon). `none`: es gab keinen Bon; `withdrawn`: er wartete noch und wird nicht gedruckt; `already_out`: ein
// Exemplar ist schon abgeholt oder gedruckt, die Küche muss Bescheid wissen. Ohne das Feld (älterer Server) bleibt
// die Antwort gültig; die App sagt dann den bisherigen Satz.

const OK = { ok: true, status: 'cancelled', changed: true } as const;

describe('CancelOrderResponseSchema', () => {
  it.each(['none', 'withdrawn', 'already_out'] as const)(
    'accepts a success with print_outcome %s',
    (outcome) => {
      expect(CancelOrderResponseSchema.safeParse({ ...OK, print_outcome: outcome }).success).toBe(
        true,
      );
    },
  );

  it('accepts a success without print_outcome', () => {
    expect(CancelOrderResponseSchema.safeParse(OK).success).toBe(true);
  });

  it('rejects an unknown print_outcome', () => {
    expect(CancelOrderResponseSchema.safeParse({ ...OK, print_outcome: 'printed' }).success).toBe(
      false,
    );
  });

  it('rejects any other extra field on a success', () => {
    expect(CancelOrderResponseSchema.safeParse({ ...OK, printed: true }).success).toBe(false);
  });

  it('accepts the known rejections unchanged and no print_outcome on them', () => {
    expect(CancelOrderResponseSchema.safeParse({ ok: false, error: 'not_found' }).success).toBe(
      true,
    );
    expect(
      CancelOrderResponseSchema.safeParse({ ok: false, error: 'not_found', print_outcome: 'none' })
        .success,
    ).toBe(false);
  });

  it('knows exactly three print outcomes', () => {
    expect(CancelPrintOutcomeSchema.options).toEqual(['none', 'withdrawn', 'already_out']);
  });
});
