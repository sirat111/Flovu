import type { Said } from './announcements';

// Die drei Live-Regionen der Seite „Neue Bestellung“, von Anfang an im Baum (sonst sagt der Vorleser
// die erste Meldung nicht an): Handgriffe (jede Ansage ein neuer Knoten, damit auch eine Wiederholung
// angesagt wird), Stand der Karte, Stand der Summe (nie mit Betrag).
export function AnnouncementRegions({
  said,
  menuText,
  sumText,
}: {
  readonly said: Said | null;
  readonly menuText: string;
  readonly sumText: string | null;
}) {
  return (
    <>
      <span role="status" className="visually-hidden">
        {said === null ? null : <span key={said.key}>{said.text}</span>}
      </span>
      <span role="status" className="visually-hidden">
        {menuText}
      </span>
      <span role="status" className="visually-hidden">
        {sumText}
      </span>
    </>
  );
}
