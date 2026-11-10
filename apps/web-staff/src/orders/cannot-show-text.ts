// Wortlaut, wenn die Annahme unvollständig gespeicherte Bestellungen nicht anzeigen kann (ADR 0041, Ergänzung
// 2026-11-10): ohne Nummer, Namen oder andere Daten, mit der einen Handlung, die der Aushilfe bleibt. Öffnen und
// Beenden liegt beim Inhaber.

export function cannotShowText(count: number): string {
  return count === 1
    ? 'Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'
    : `${count} Bestellungen können nicht angezeigt werden – Inhaber verständigen.`;
}

// Suche ohne Zeile, aber mit Treffern unter den nicht anzeigbaren Bestellungen. Der Begriff steht nur auf dem
// Bildschirm, nie in einer Ansage.
export function cannotShowSearchText(query: string, count: number): string {
  return count === 1
    ? `Zu „${query}“ gibt es eine Bestellung, die nicht angezeigt werden kann – Inhaber verständigen.`
    : `Zu „${query}“ gibt es ${count} Bestellungen, die nicht angezeigt werden können – Inhaber verständigen.`;
}

// Für die Ansage der Trefferzahl, ohne den Begriff.
export function cannotShowHitsText(count: number): string {
  return count === 1
    ? 'Ein Treffer kann nicht angezeigt werden – Inhaber verständigen.'
    : `${count} Treffer können nicht angezeigt werden – Inhaber verständigen.`;
}
