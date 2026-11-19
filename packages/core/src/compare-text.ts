// Vergleich nach UTF-16-Code-Unit statt `localeCompare`: Was danach geordnet wird, landet eingefroren auf dem Beleg
// oder bestimmt einen Gleichstand der Rechnung und muss auf jedem Rechner gleich herauskommen; eine Locale-Collation
// sortiert Gross/Klein und Umlaute systemabhaengig. Angebotspflege und Kombi-Rechnung ordnen beide hiermit.
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
