// Die eine Such-Normalisierung (AP-032): Eingabe und durchsuchte Felder fallen auf dieselbe Form —
// NFC, deutsche Kleinschreibung, ß→ss, Leerzeichen zusammengefasst und getrimmt. Sie steht in
// `schemas`, weil Strassensuche, Import und Artikelsuche sie teilen; weichen zwei Stellen auch nur
// minimal ab, findet die Suche gespeicherte Werte nicht mehr. Fachspezifische Erweiterungen (die
// str-Abkuerzung der Strassen) bauen darauf auf, gehoeren aber nicht hierher.
export function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFC')
    .toLocaleLowerCase('de-DE')
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();
}
