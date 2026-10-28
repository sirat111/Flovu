// Was beim Absturz verloren ginge — ohne Personendaten: `pending` (eine Anlage ist unterwegs oder
// ungeklärt), `open` (eine Eingabe mit Inhalt ist noch nicht abgeschickt) oder `none`. Der
// Entwurfsspeicher setzt es synchron mit jeder Änderung; die Fehlergrenzen lesen es beim Absturz. Ein
// Modulwert statt React-Zustand, weil die äußerste Fehlergrenze über der App sitzt und den Speicher nicht
// erreicht.
export type SubmissionSignal = 'none' | 'open' | 'pending';

let signal: SubmissionSignal = 'none';

export function setSubmissionSignal(value: SubmissionSignal): void {
  signal = value;
}

export function submissionSignal(): SubmissionSignal {
  return signal;
}
