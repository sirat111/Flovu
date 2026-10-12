import type { Cents } from '@fluvo/schemas';

// Reine Regel (AP-024, Plan B4; FA-16-T6/T7/T8/T9/T10, ADR 0007/0023): die Abweichungsregel des
// Mitarbeiter-Abschlusses. DB-frei, keine Uhr. Eine „Abweichung" liegt vor, wenn der GEMELDETE Bargeld-
// Betrag vom vom Server gerechneten SOLL abweicht (mehr ODER weniger). Bei Abweichung ist im Abschluss
// ein Kommentar Pflicht (`settleShift` → `comment_required`) und bei der Inhaber-Bestaetigung eine
// Begruendung Pflicht (`confirmSettlement` → `discrepancy_reason_required`). Der Soll-Betrag wird nie
// ueberschrieben ([FEST 8]); diese Funktion ist die EINE Stelle, an der „Abweichung ja/nein" entschieden
// wird.
//
// Reiner Ganzzahl-Vergleich in Cent (nie Gleitkomma): Abweichung = gemeldet ungleich Soll.
export function hasCashDiscrepancy(expectedCents: Cents, reportedCents: Cents): boolean {
  return expectedCents !== reportedCents;
}
