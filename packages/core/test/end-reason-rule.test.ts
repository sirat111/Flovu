import { describe, expect, it } from 'vitest';
// AP-022, Plan B2 (reine Funktion, DB-frei): `checkEndReason(input)` prueft den Pflichtgrund eines
// End-/Storno-Uebergangs (K3/Runde 56+57). Ergebnisse:
//   'ok'              — Grund (und ggf. Freitext) zulaessig,
//   'reason_required' — kein Grund angegeben,
//   'invalid_reason'  — Grund gehoert nicht zur Art, ODER `reklamation` ausserhalb (nur Inhaber, nur
//                       aus Endzustand), ODER Freitext (`note`) ohne Kategorie `sonstiges`.
// Freitext NUR bei `sonstiges`; ein `note` zu einer anderen Kategorie wird ABGELEHNT (nichts Stilles,
// architect-Entscheidung 5). Rot aus dem richtigen Grund, solange `@fluvo/core` die Funktion nicht hat.
import { checkEndReason } from '@fluvo/core';

describe('checkEndReason — reason is mandatory', () => {
  it('reports reason_required when no reason is given (ended_unpaid)', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: undefined,
        note: undefined,
      }),
    ).toBe('reason_required');
  });

  it('reports reason_required when no reason is given (cancelled)', () => {
    expect(
      checkEndReason({
        kind: 'cancelled',
        role: 'annahme',
        from: 'received',
        reason: undefined,
        note: undefined,
      }),
    ).toBe('reason_required');
  });

  it('treats an empty-string reason as invalid_reason, not reason_required', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: '',
        note: undefined,
      }),
    ).toBe('invalid_reason');
  });
});

describe('checkEndReason — reason must belong to the kind', () => {
  it('accepts a valid ended_unpaid reason', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: 'nicht_abgeholt',
        note: undefined,
      }),
    ).toBe('ok');
  });

  it('rejects a cancel reason used for ended_unpaid', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: 'kunde_abgesagt',
        note: undefined,
      }),
    ).toBe('invalid_reason');
  });

  it('rejects free text as a reason code', () => {
    expect(
      checkEndReason({
        kind: 'cancelled',
        role: 'owner',
        from: 'received',
        reason: 'aus Versehen',
        note: undefined,
      }),
    ).toBe('invalid_reason');
  });
});

describe('checkEndReason — reklamation only owner and only out of an end state', () => {
  it('accepts reklamation by owner out of delivered', () => {
    expect(
      checkEndReason({
        kind: 'cancelled',
        role: 'owner',
        from: 'delivered',
        reason: 'reklamation',
        note: undefined,
      }),
    ).toBe('ok');
  });

  it('accepts reklamation by owner out of handed_over', () => {
    expect(
      checkEndReason({
        kind: 'cancelled',
        role: 'owner',
        from: 'handed_over',
        reason: 'reklamation',
        note: undefined,
      }),
    ).toBe('ok');
  });

  it('rejects reklamation by annahme (invalid_reason)', () => {
    expect(
      checkEndReason({
        kind: 'cancelled',
        role: 'annahme',
        from: 'delivered',
        reason: 'reklamation',
        note: undefined,
      }),
    ).toBe('invalid_reason');
  });

  it('rejects reklamation out of received (not an end state)', () => {
    expect(
      checkEndReason({
        kind: 'cancelled',
        role: 'owner',
        from: 'received',
        reason: 'reklamation',
        note: undefined,
      }),
    ).toBe('invalid_reason');
  });
});

describe('checkEndReason — free text (note) only with sonstiges', () => {
  it('accepts a note together with sonstiges', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: 'sonstiges',
        note: 'Kunde war nicht da (erfunden)',
      }),
    ).toBe('ok');
  });

  it('accepts sonstiges without a note', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: 'sonstiges',
        note: undefined,
      }),
    ).toBe('ok');
  });

  it('rejects a note attached to a non-sonstiges reason', () => {
    expect(
      checkEndReason({
        kind: 'ended_unpaid',
        role: 'annahme',
        from: 'received',
        reason: 'nicht_abgeholt',
        note: 'Zusatztext (erfunden)',
      }),
    ).toBe('invalid_reason');
  });
});
