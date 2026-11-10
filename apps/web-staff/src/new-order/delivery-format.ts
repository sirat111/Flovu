import type { Cents, OrderType } from '@fluvo/schemas';
import { failureTitle, type LoadFailureKind } from '../orders/OverviewNotes';
import { formatCents } from '../orders/format';

// Texte zu Lieferzeit, Fehlbetrag und einer Vorschau ohne Summe — für Zettel und Zonenbox gleich,
// damit beide denselben Satz sagen. Beträge nur aus der Antwort des Servers.

// Dauer wie im Prototyp (`minutesLabel`): „40 Min“, „1 Std“, „1:30“.
export function minutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} Min`;
  if (minutes % 60 === 0) return `${minutes / 60} Std`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

// Fehlbetrag des Servers zum Mindestbestellwert der Zone.
export function shortfallText(shortfallCents: Cents, minimumCents: Cents): string {
  return `noch ${formatCents(shortfallCents)} bis zum Mindestbestellwert ${formatCents(minimumCents)}`;
}

// Grund am Zettel unter dem Mindestbestellwert, neben den Beträgen: Mindestwert und Fehlbetrag in einem Satz.
export function belowMinimumText(shortfallCents: Cents, minimumCents: Cents): string {
  return `Unter dem Mindestbestellwert von ${formatCents(minimumCents)}: noch ${formatCents(shortfallCents)}.`;
}

// Lieferung ohne Ort: am Zettel neben dem Warenwert und als Ansage, ohne Betrag.
export const FEE_FOLLOWS_TEXT = 'Liefergebühr folgt mit der Zone.';

// Die Vorschau scheiterte (Netz, Zeitlimit, Server): kein Betrag.
export function previewFailedText(failure: LoadFailureKind): string {
  return `Summe gerade nicht verfügbar — ${failureTitle(failure)}`;
}

// Der Server weist die Angaben zurück (400): ein Neuversuch hilft nicht.
export const INVALID_PREVIEW_TEXT: Readonly<Record<OrderType, string>> = {
  // Eine 400 kann an Ort oder Position liegen.
  delivery:
    'Mit diesen Angaben lässt sich keine Summe rechnen — Zone und Positionen prüfen oder Inhaber fragen.',
  pickup: 'Mit diesen Angaben lässt sich keine Summe rechnen — Inhaber fragen.',
  takeaway: 'Mit diesen Angaben lässt sich keine Summe rechnen — Inhaber fragen.',
};

// Ablehnung am Ort, je Code eine Stelle für alle Texte: Zonenbox (`title`), Statussatz, Grund am
// Knopf und Meldung am Feld (`placeSentence`), Zettel (`placeSumText`), Ablehnung beim Anlegen
// (`inSentence`).
export type PlaceRejectionCode = 'outside_delivery_area' | 'delivery_unavailable';

export const PLACE_REJECTION_TEXT: Readonly<
  Record<PlaceRejectionCode, { readonly title: string; readonly inSentence: string }>
> = {
  outside_delivery_area: {
    title: 'Außerhalb des Liefergebiets',
    inSentence: 'außerhalb des Liefergebiets',
  },
  delivery_unavailable: {
    title: 'Lieferung dorthin ist nicht eingerichtet',
    inSentence: 'Lieferung dorthin ist nicht eingerichtet',
  },
};

export function placeSentence(code: PlaceRejectionCode): string {
  return `${PLACE_REJECTION_TEXT[code].title}.`;
}

// Weg zur Abholung bei abgelehntem Ort: sichtbar als Handlung am Bildschirm.
export const TO_PICKUP_TEXT = 'Oben auf Abholung umstellen.';

// Im Modus „Tastatur offen“ ist die Bestellart ausgeblendet; die Ansage nennt deshalb, wann sie wieder
// erreichbar ist. Die Seite kennt den Modus nicht: Bei geschlossener Tastatur stimmt der Satz ebenso.
export const ORDER_TYPE_LATER_SAID = 'Bestellart oben umstellbar, sobald die Tastatur zu ist.';

// Ansage zum abgelehnten Ort: Grund und Weg.
export function placeSaid(code: PlaceRejectionCode): string {
  return `${placeSentence(code)} ${ORDER_TYPE_LATER_SAID}`;
}

// Grund am Zettel, neben dem Warenwert: deshalb nicht „keine Summe“.
export function placeSumText(code: PlaceRejectionCode): string {
  return `${PLACE_REJECTION_TEXT[code].title}: keine Liefergebühr hinterlegt.`;
}
