import { z } from 'zod';

// Rechnername, unter dem ein Gast den Auftritt eines Restaurants aufruft (ADR 0078 Punkt 2). Aus ihm leitet die Website
// das Restaurant ab, bevor ein Tenant gesetzt ist. Vereinheitlicht wird auf Kleinschreibung; abgewiesen wird alles, was
// kein reiner Rechnername ist (Port, Pfad, Schema, Nutzerteil, Leerzeichen, IP-Adresse, Platzhalter, Punkt am Ende).
// Namen unter `.localhost` sind erlaubt, weil die Vorschau-Adressen der Beispiel-Auftritte dort liegen. Eine Ablehnung
// nennt den Namen nie.
//
// Dieselbe Regel steht als CHECK an `site_hosts` (Migration 0077); beide aendern sich nur zusammen. Jeder Schritt ist
// linear in der Laenge der Eingabe: erst die Laenge, dann ein Muster ohne verschachtelte Wiederholung, dann die Teile.

const MAX_SITE_HOST_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;

// Nur ASCII, geprueft VOR der Kleinschreibung: Einige Zeichen ausserhalb von ASCII werden klein zu ASCII-Buchstaben
// (das Kelvin-Zeichen zu `k`) und sollen keinen fremden Namen nachbilden koennen.
const HOST_CHARACTERS = /^[A-Za-z0-9.-]+$/;
const DIGITS_ONLY = /^[0-9]+$/;

function isLabel(label: string): boolean {
  return (
    label.length >= 1 &&
    label.length <= MAX_LABEL_LENGTH &&
    !label.startsWith('-') &&
    !label.endsWith('-')
  );
}

// Mindestens zwei Teile, keiner leer, keiner zu lang, kein Bindestrich am Rand; der letzte Teil nicht nur Ziffern, damit
// keine IPv4-Adresse als Name durchgeht.
function hasHostLabels(host: string): boolean {
  const labels = host.split('.');
  const last = labels[labels.length - 1] ?? '';
  return labels.length >= 2 && labels.every(isLabel) && !DIGITS_ONLY.test(last);
}

export const SiteHostSchema = z
  .string()
  .min(1)
  .max(MAX_SITE_HOST_LENGTH)
  .regex(HOST_CHARACTERS)
  .transform((host) => host.toLowerCase())
  .refine(hasHostLabels, { message: 'host must be a host name with at least two labels' });
export type SiteHost = z.infer<typeof SiteHostSchema>;
