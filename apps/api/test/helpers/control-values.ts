// UUIDs und Zeitstempel bestehen aus Zufallsziffern (UUIDs dazu aus a–f): Ein Kontrollwert nur aus solchen
// Zeichen — eine PIN, ein Teil einer Rufnummer, eine Postleitzahl — kann darin zufaellig stehen, ohne dass etwas
// durchgerutscht ist. Fuer solche Kontrollwerte wird der Text ohne UUIDs und Zeitstempel durchsucht; jeder andere
// Kontrollwert, auch eine UUID selbst, gegen den vollen Text. Die Anforderung bleibt gleich, nur die Messung ist
// eindeutig.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
const EPOCH_FIELDS = /"(time|responseTime)":[\d.e+-]+/g;
const HEX_ONLY = /^[0-9a-f]+$/i;

export function searchableFor(text: string, control: string): string {
  if (!HEX_ONLY.test(control)) return text;
  return text.replace(UUID, '<uuid>').replace(ISO_TIME, '<time>').replace(EPOCH_FIELDS, '"$1":0');
}
