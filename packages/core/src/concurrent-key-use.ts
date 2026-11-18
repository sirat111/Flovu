// Ein Idempotenz-Schluessel, der im selben Augenblick in einer zweiten Anfrage lief: Beide fanden ihn frei, die
// spaetere traf beim Schreiben des Ereignisses auf die fruehere. Nur der Wurf rollt ihre schon geschriebene Aenderung
// zurueck. Eine eigene Klasse statt eines Textvergleichs, damit die HTTP-Schicht genau diesen Fall als wiederholbaren
// Konflikt melden kann. Die Wiederholung wird gegen den dann gespeicherten Stand entschieden: dieselbe Aktion bekommt die
// Antwort der ersten, eine andere `idempotency_key_reused`.
export class ConcurrentKeyUseError extends Error {
  override readonly name = 'ConcurrentKeyUseError';
}
