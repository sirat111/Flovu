import {
  CancelReasonSchema,
  EndedUnpaidReasonSchema,
  type OrderStatus,
  type UserRole,
} from '@fluvo/schemas';

// Pflichtgrund-Regel fuer End- und Storno-Uebergaenge. Freitext ist nur bei `sonstiges` erlaubt; zu
// einer anderen Kategorie wird er abgelehnt statt still verworfen.
export interface EndReasonInput {
  readonly kind: 'ended_unpaid' | 'cancelled';
  readonly role: UserRole;
  readonly from: OrderStatus;
  readonly reason: string | undefined;
  readonly note: string | undefined;
}

export type EndReasonCheck = 'ok' | 'reason_required' | 'invalid_reason';

const END_STATES: readonly OrderStatus[] = ['delivered', 'handed_over'];

export function checkEndReason({ kind, role, from, reason, note }: EndReasonInput): EndReasonCheck {
  // Ein angegebener, aber ungueltiger Code (auch der leere String) ist kein fehlender Grund, sondern
  // ein ungueltiger.
  if (reason === undefined) return 'reason_required';

  const schema = kind === 'ended_unpaid' ? EndedUnpaidReasonSchema : CancelReasonSchema;
  if (!schema.safeParse(reason).success) return 'invalid_reason';

  // `reklamation` ist dem Inhaber vorbehalten und nur aus einem Endzustand gueltig.
  if (reason === 'reklamation' && (role !== 'owner' || !END_STATES.includes(from))) {
    return 'invalid_reason';
  }

  if (note !== undefined && reason !== 'sonstiges') return 'invalid_reason';

  return 'ok';
}
