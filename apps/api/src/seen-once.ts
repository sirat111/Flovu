// Merkt sich, welche Schluessel schon einmal gemeldet wurden, damit z. B. ein dauerhaft kaputter Beleg
// nicht bei jedem Abruf erneut protokolliert wird. Die Menge ist gekappt, damit sie im laufenden Prozess
// nicht unbegrenzt waechst: ist sie voll, wird der aelteste Schluessel verdraengt (ein `Set` haelt die
// Einfuegereihenfolge). Ein verdraengter Schluessel gilt danach wieder als neu — ein gelegentlicher
// doppelter Logeintrag ist billiger als unbegrenzter Speicher.
export function createSeenOnce(capacity: number): (key: string) => boolean {
  const seen = new Set<string>();
  return (key) => {
    if (seen.has(key)) return false;
    if (seen.size >= capacity) {
      const oldest = seen.values().next();
      if (oldest.done !== true) seen.delete(oldest.value);
    }
    seen.add(key);
    return true;
  };
}
