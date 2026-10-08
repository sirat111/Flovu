import {
  CancelReasonSchema,
  EndedUnpaidReasonSchema,
  type OrderStatus,
  type UserRole,
} from '@fluvo/schemas';

// Pflichtgrund-Regel fuer End-/Storno-Uebergaenge (AP-022, K3/Runde 56+57, architect-Entscheidung 5).
// Reine Funktion, DB-frei. Prueft, ob der angegebene Grund (feste Kategorie) in diesem Kontext
// zulaessig ist. Der Freitext (`note`) ist NUR bei `sonstiges` erlaubt — ein `note` zu einer anderen
// Kategorie wird abgelehnt (nichts Stilles).
export interface EndReasonInput {
  readonly kind: 'ended_unpaid' | 'cancelled';
  readonly role: UserRole;
  readonly from: OrderStatus;
  readonly reason: string | undefined;
  readonly note: string | undefined;
}

// 'ok' | 'reason_required' (kein Grund) | 'invalid_reason' (Grund gehoert nicht zur Art; ODER
// `reklamation` ausserhalb „nur Inhaber, nur aus Endzustand"; ODER Freitext ohne `sonstiges`).
export type EndReasonCheck = 'ok' | 'reason_required' | 'invalid_reason';

const END_STATES: readonly OrderStatus[] = ['delivered', 'handed_over'];

export function checkEndReason({ kind, role, from, reason, note }: EndReasonInput): EndReasonCheck {
  // Fehlt der Grund ganz → `reason_required`. Ein ANGEGEBENER, aber ungueltiger Code (auch der leere
  // String) ist KEIN fehlender Grund, sondern ein ungueltiger → `invalid_reason` (siehe Schema-Check).
  if (reason === undefined) return 'reason_required';

  // Der Grund muss zur Art gehoeren (feste Basisliste je Art); leer/unbekannt → invalid_reason.
  const schema = kind === 'ended_unpaid' ? EndedUnpaidReasonSchema : CancelReasonSchema;
  if (!schema.safeParse(reason).success) return 'invalid_reason';

  // `reklamation` ist dem Inhaber vorbehalten und nur aus einem Endzustand gueltig.
  if (reason === 'reklamation' && (role !== 'owner' || !END_STATES.includes(from))) {
    return 'invalid_reason';
  }

  // Freitext nur bei `sonstiges` — sonst abgelehnt (kein stilles Verwerfen des Textes).
  if (note !== undefined && reason !== 'sonstiges') return 'invalid_reason';

  return 'ok';
}
