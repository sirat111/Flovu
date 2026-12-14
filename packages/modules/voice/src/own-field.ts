// Ein eigenes Feld eines schlichten Objekts; nichts aus der Prototyp-Kette und nichts aus einem Array. Fuer alles, was
// von aussen kommt (Body des Anbieters, Argumente der KI), bevor ein Schema es prueft.
export function ownField(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
}
