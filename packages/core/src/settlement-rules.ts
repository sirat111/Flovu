import type { Cents } from '@fluvo/schemas';

// Die eine Stelle, an der „Abweichung ja/nein" im Mitarbeiter-Abschluss entschieden wird: gemeldetes
// Bargeld ungleich dem vom Server gerechneten Soll, mehr wie weniger. Daran haengen die Kommentarpflicht
// im Abschluss und die Begruendungspflicht bei der Inhaber-Bestaetigung (ADR 0023).
export function hasCashDiscrepancy(expectedCents: Cents, reportedCents: Cents): boolean {
  return expectedCents !== reportedCents;
}
