// Merkmal eines von Hand gesetzten Gesamtpreises in einer Listenzeile, unter dem Betrag: ein Wort statt
// nur Farbe, nie ein zweiter Betrag (ADR 0048 §7). Das Komma gibt Vorlesern die Pause nach dem Betrag.
export function ManualTotalMark() {
  return (
    <>
      <span className="visually-hidden">, </span>
      <small className="manual-mark">Preis von Hand</small>
    </>
  );
}
