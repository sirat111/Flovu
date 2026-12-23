import type {
  RedeemedStaffAccess,
  StaffAccessStore,
} from '../../src/staff-access/session-store.js';

// Vormerken und sofort anlegen, ohne Beginn dazwischen: fuer Tests, die eine laufende Zugriffs-Sitzung brauchen, aber
// keinen Beginn schreiben. Der Speicher selbst bietet das nicht an; der Einloese-Weg nimmt `reserveTicket` und `commit`
// mit dem geschriebenen Beginn dazwischen (ADR 0075 Punkt 2 und 4).
export function redeemTicket(
  store: Pick<StaffAccessStore, 'reserveTicket' | 'commit'>,
  ticket: string,
  now: Date,
): RedeemedStaffAccess | null {
  const pending = store.reserveTicket(ticket, now);
  if (pending !== null) store.commit(pending);
  return pending;
}
