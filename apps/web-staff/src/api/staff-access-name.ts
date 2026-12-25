import { STAFF_ACCESS_NAME_HEADER, STAFF_ACCESS_REFUSED_STATUS } from '@fluvo/schemas';

// Welchen Betreiber-Zugriff dieses Fenster anzeigt (ADR 0075, Nachtrag 2026-12-25). Das Cookie gilt im ganzen Browser:
// Geht der Betreiber in einem zweiten Fenster in ein anderes Restaurant, handelte dieses Fenster sonst dort. Jede
// Anfrage nennt deshalb den angezeigten Zugriff, und der Server lehnt ab, wenn im Browser ein anderer läuft. Der Wert
// gehört zum Fenster, nicht zu einer Ansicht, und liegt darum hier im Modul: So kann ihn keine Anfrage vergessen.

let shown: string | null = null;
const listeners = new Set<() => void>();

// `null`: Das Fenster zeigt keinen Zugriff.
export function nameStaffAccess(name: string | null): void {
  shown = name;
}

// Der Server nimmt von diesem Fenster nichts mehr an, weil im Browser ein anderer Zugriff läuft. Liefert ein Abmelden.
export function onStaffAccessRefused(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Lehnt der Server wegen dieser Angabe ab, hat er vor jeder Verarbeitung abgelehnt: Es ist sicher nichts geschehen.
export function isStaffAccessRefusal(status: number): boolean {
  return (
    status === STAFF_ACCESS_REFUSED_STATUS.otherAccess ||
    status === STAFF_ACCESS_REFUSED_STATUS.notNamed
  );
}

export interface NamedRequest {
  readonly init: RequestInit;
  // Nach der Antwort zu rufen. Zeigt das Fenster inzwischen einen anderen Zugriff, sagt eine späte Ablehnung über
  // diesen nichts.
  readonly answered: (status: number) => void;
}

export function withStaffAccessName(init: RequestInit): NamedRequest {
  const name = shown;
  const answered = (status: number) => {
    if (!isStaffAccessRefusal(status) || name !== shown) return;
    for (const listener of [...listeners]) listener();
  };
  if (name === null) return { init, answered };
  const headers = new Headers(init.headers);
  headers.set(STAFF_ACCESS_NAME_HEADER, name);
  return { init: { ...init, headers }, answered };
}
