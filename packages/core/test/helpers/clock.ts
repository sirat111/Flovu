import { randomUUID } from 'node:crypto';
import type { Clock, IdSource } from '@fluvo/core';

// Dienstag 2026-10-06, 12:00 Europe/Berlin (weekday 2) — der gemeinsame Bestell-Zeitpunkt der
// Kern-Tests. Liegt in einem Oeffnungsfenster 11:00–22:00, wie es die Liefer-Tests anlegen. Tests,
// die bewusst einen anderen Zeitpunkt brauchen (Geschaeftstag, Schichtende, Ablauf), setzen ihren
// eigenen.
export const TUESDAY_NOON_BERLIN = new Date('2026-10-06T10:00:00.000Z');

// Abhaengigkeiten der Kern-Befehle mit fester Uhr und echten, zufaelligen IDs.
export function fixedDeps(now: Date): Clock & IdSource {
  return { now: () => now, newId: () => randomUUID() };
}
