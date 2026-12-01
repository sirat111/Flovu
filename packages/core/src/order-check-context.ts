// Was der Server zu jeder Pruef-Funktion hereinreicht, nie aus den Argumenten der KI: die Uhr und die Rufnummer des
// Anrufers, wie der Kanal sie uebermittelt. `null` heisst: keine Nummer uebermittelt, ein normaler Fall (Q1).
export interface OrderCheckContext {
  readonly now: Date;
  readonly callerPhone: string | null;
}
