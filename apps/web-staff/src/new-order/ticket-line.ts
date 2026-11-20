// Eine Position, wie der Bestellzettel sie zeigt.
export interface TicketLine {
  readonly lineId: string;
  // „23 Pizza Funghi, groß“ aus der Karte oder der Rechnung; sonst ein Platzhalter für den Stand.
  readonly label: string;
  readonly quantity: number;
  // Weggelassenes als „− Name“ vor den Extras als „+ Name“, je in der Reihenfolge der Karte.
  readonly extras: readonly string[];
  // Positionsnotiz ohne Rand-Leerraum; '' = keine.
  readonly note: string;
  // Offene Pflicht-Auswahl („Nudelsorte wählen“, ADR 0055); `null`: keine.
  readonly open: string | null;
}
