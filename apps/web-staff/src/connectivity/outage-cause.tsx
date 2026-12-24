import { createContext, useContext, type ReactNode } from 'react';
import type { ConnectionStatus } from './connectivity';

// Ursache eines Ausfalls für die Texte: `offline` heißt kein Netz zu flovu (daran lässt sich vor Ort etwas tun),
// `degraded` heißt der Server antwortet, ist aber gestört (vor Ort lässt sich nichts tun). Jeder Satz nennt genau eine
// der beiden; „ohne Verbindung“ steht nie da, wenn der Server gestört ist.

export type OutageCause = 'offline' | 'degraded';

export function outageCauseOf(connection: ConnectionStatus): OutageCause {
  return connection === 'degraded' ? 'degraded' : 'offline';
}

// Annahme: „Karte ohne Verbindung nicht verfügbar“ bzw. „Server gestört: Karte nicht verfügbar“, ohne Satzzeichen
// am Ende; was zu tun ist, hängt die Stelle an.
export function unavailableText(what: string, cause: OutageCause): string {
  return cause === 'degraded'
    ? `Server gestört: ${what} nicht verfügbar`
    : `${what} ohne Verbindung nicht verfügbar`;
}

// Wann es von selbst weitergeht, als Nebensatz.
export function returnsText(cause: OutageCause): string {
  return cause === 'degraded'
    ? 'sobald der Server wieder antwortet'
    : 'sobald die Verbindung wieder da ist';
}

// Was nicht geladen ist, mit dem, was der Satz zur Beugung braucht.
export interface LoadSubject {
  readonly name: string;
  readonly plural: boolean;
  readonly pronoun: 'Er' | 'Sie' | 'Es';
}

// Inhaber-Bereich: der eine Satz statt „Erneut versuchen“, solange das Laden wegen des Ausfalls nicht klappen kann.
export function loadOutageText(subject: LoadSubject, cause: OutageCause): string {
  const loads = subject.plural ? 'laden' : 'lädt';
  const comes = subject.plural ? 'kommen' : 'kommt';
  return cause === 'degraded'
    ? `${subject.name} ${loads} gerade nicht: Der Server ist gestört. ${subject.pronoun} ${comes}, sobald er wieder antwortet.`
    : `${subject.name} ${loads} ohne Verbindung nicht. ${subject.pronoun} ${comes}, sobald wieder Verbindung da ist.`;
}

// Die Annahme reicht an ihre Bausteine nur „offline ja/nein“ durch; welche der beiden Ursachen es ist, steht hier.
const OutageCauseContext = createContext<OutageCause>('offline');

export function OutageCauseProvider({
  connection,
  children,
}: {
  readonly connection: ConnectionStatus;
  readonly children: ReactNode;
}) {
  return (
    <OutageCauseContext.Provider value={outageCauseOf(connection)}>
      {children}
    </OutageCauseContext.Provider>
  );
}

export function useOutageCause(): OutageCause {
  return useContext(OutageCauseContext);
}
