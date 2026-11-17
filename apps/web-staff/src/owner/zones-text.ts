// Wortlaut des Hinweises, wenn die gemeinsame Straßenliste (ADR 0029) für die PLZ einer Zone noch keine Straßen hat.
// Fehlende Straßen sperren nichts, und der Inhaber kann es nicht beheben: deshalb ruhig und ohne Knopf.

export const NO_STREETS_CARD = ' · noch ohne Straßenvorschläge';

// Teilen sich mehrere Zonen die PLZ, stehen ihre Namen zusammen in einem Hinweis.
export function noStreetsTitle(zoneNames: readonly string[]): string {
  return `${zoneNames.join(', ')}: noch keine Straßenvorschläge`;
}

// Festes Leerzeichen zwischen „PLZ“ und Nummer, damit die Zeile dort nicht umbricht.
export function noStreetsDetail(postalCode: string): string {
  return `Adressen lassen sich trotzdem eintippen. Die Straßen für PLZ ${postalCode} ergänzt fluvo, du musst nichts tun.`;
}
